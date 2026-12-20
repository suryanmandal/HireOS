from __future__ import annotations

import json
import logging
from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.errors import ApiError
from app.graphs.ats_graph import run_ats_screening
from app.schemas.ats import (
    AtsFormattingCheck,
    AtsScreenResponse,
    CandidateAnalyzeResponse,
    InterviewQuestion,
)
from app.services.auth import ALL_ROLES, require_roles
from app.services.candidate_analysis import SCORING_VERSION, analyze_candidate_resume
from app.services.rate_limit import check_rate_limit
from app.services.document_parser import parse_document_bytes

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/ats", tags=["ats"])


def _persist_screened_candidate(
    *,
    job_id: str | None,
    resume_filename: str,
    resume_text: str,
    response: AtsScreenResponse,
) -> str | None:
    try:
        engine = get_engine()
        with engine.begin() as conn:
            row = conn.execute(
                text(
                    """
                    INSERT INTO candidates (
                        job_id, full_name, email, role_title, resume_filename, resume_text,
                        fit_score, status, matched_skills, partial_skills, missing_skills,
                        ats_formatting_checks, interview_questions, strengths, gaps, summary,
                        bias_audit_passed, llm_provider_used, draft_invite_subject, draft_invite_body
                    )
                    VALUES (
                        CAST(:job_id AS UUID), :full_name, :email, :role_title, :resume_filename, :resume_text,
                        :fit_score, :status, CAST(:matched_skills AS JSONB), CAST(:partial_skills AS JSONB),
                        CAST(:missing_skills AS JSONB), CAST(:ats_formatting_checks AS JSONB),
                        CAST(:interview_questions AS JSONB), CAST(:strengths AS JSONB),
                        CAST(:gaps AS JSONB), :summary, :bias_audit_passed, :llm_provider_used,
                        :draft_invite_subject, :draft_invite_body
                    )
                    RETURNING id::text
                    """
                ),
                {
                    "job_id": job_id if job_id else None,
                    "full_name": response.candidate_name,
                    "email": response.candidate_email,
                    "role_title": response.role_title,
                    "resume_filename": resume_filename,
                    "resume_text": resume_text[:20_000],
                    "fit_score": response.fit_score,
                    "status": response.status,
                    "matched_skills": json.dumps(response.matched_skills),
                    "partial_skills": json.dumps(response.partial_skills),
                    "missing_skills": json.dumps(response.missing_skills),
                    "ats_formatting_checks": json.dumps([c.model_dump() for c in response.ats_formatting_checks]),
                    "interview_questions": json.dumps([q.model_dump() for q in response.interview_questions]),
                    "strengths": json.dumps(response.strengths),
                    "gaps": json.dumps(response.gaps),
                    "summary": response.summary,
                    "bias_audit_passed": response.bias_audit_passed,
                    "llm_provider_used": response.llm_provider_used,
                    "draft_invite_subject": response.draft_invite_subject,
                    "draft_invite_body": response.draft_invite_body,
                },
            ).fetchone()
            return str(row[0]) if row else None
    except Exception as exc:
        logger.warning("Candidate persistence skipped (PostgreSQL unavailable): %s", exc)
        return None


@router.post(
    "/screen",
    response_model=AtsScreenResponse,
    dependencies=[Depends(check_rate_limit), Depends(require_roles("recruiter"))],
)
async def screen_resume(
    job_description: str = Form(..., description="Target role description and requirements"),
    job_title: str = Form("Target Role", description="Role title"),
    job_id: str | None = Form(None, description="Optional PostgreSQL job UUID"),
    candidate_email: str | None = Form(None, description="Optional email override"),
    persist: bool = Form(True, description="Persist candidate record to PostgreSQL"),
    resume_text: str | None = Form(None, description="Optional plain resume text if file omitted"),
    file: UploadFile | None = File(None, description="Candidate resume (.pdf or .docx, <= 10 MB)"),
) -> AtsScreenResponse:
    settings = get_settings()
    cleaned_jd = job_description.strip()
    if len(cleaned_jd) < 20:
        raise ApiError(
            422,
            "Job description must contain at least 20 characters to perform ATS alignment.",
            code="INVALID_JOB_DESCRIPTION",
            retryable=False,
        )

    extracted_text = (resume_text or "").strip()
    filename = "pasted_resume.txt"

    if file is not None:
        raw_bytes = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
        parsed_doc = parse_document_bytes(
            file.filename,
            raw_bytes,
            max_upload_mb=settings.max_upload_mb,
        )
        extracted_text = parsed_doc.full_text
        filename = parsed_doc.filename
    elif not extracted_text:
        raise ApiError(
            400,
            "Please upload a .pdf or .docx resume file (or provide resume_text).",
            code="MISSING_RESUME",
            retryable=False,
        )

    final_state = run_ats_screening(
        job_description=cleaned_jd,
        resume_text=extracted_text,
        resume_filename=filename,
        job_title=job_title,
        candidate_email=candidate_email,
    )

    profile = final_state.get("parsed_profile") or {}
    candidate_analysis = analyze_candidate_resume(
        resume_text=extracted_text,
        target_role=job_title,
        job_description=cleaned_jd,
    )
    response = AtsScreenResponse(
        candidate_id=None,
        candidate_name=profile.get("candidate_name") or "Candidate",
        candidate_email=profile.get("candidate_email"),
        role_title=final_state.get("job_title", job_title),
        fit_score=int(final_state.get("fit_score", 0)),
        resume_health_score=candidate_analysis.resume_health_score,
        job_fit_score=int(final_state.get("fit_score", 0)),
        scoring_version=SCORING_VERSION,
        status=final_state.get("status", "Review"),  # type: ignore[arg-type]
        auto_shortlisted=bool(final_state.get("auto_shortlisted", False)),
        matched_skills=list(final_state.get("matched_skills", [])),
        partial_skills=list(final_state.get("partial_skills", [])),
        missing_skills=list(final_state.get("missing_skills", [])),
        ats_formatting_checks=[
            AtsFormattingCheck(**c) for c in final_state.get("ats_formatting_checks", [])
        ],
        strengths=list(final_state.get("strengths", [])),
        gaps=list(final_state.get("gaps", [])),
        summary=str(final_state.get("summary", "")),
        interview_questions=[
            InterviewQuestion(**q) for q in final_state.get("interview_questions", [])
        ],
        draft_invite_subject=final_state.get("draft_invite_subject"),
        draft_invite_body=final_state.get("draft_invite_body"),
        bias_audit_passed=True,
        llm_provider_used=str(final_state.get("llm_provider_used", "unknown")),
        warnings=list(final_state.get("warnings", [])),
    )

    if persist:
        response.candidate_id = _persist_screened_candidate(
            job_id=job_id,
            resume_filename=filename,
            resume_text=extracted_text,
            response=response,
        )

    return response


@router.post(
    "/candidate-analyze",
    response_model=CandidateAnalyzeResponse,
    dependencies=[Depends(check_rate_limit), Depends(require_roles(*ALL_ROLES))],
)
async def analyze_candidate(
    job_title: str | None = Form(None, description="Optional target role title"),
    target_role: str | None = Form(None, description="Alias for job_title"),
    job_description: str | None = Form(
        None, description="Optional job description; enables the Job Fit score"
    ),
    resume_text: str | None = Form(None, description="Optional plain resume text if file omitted"),
    file: UploadFile | None = File(None, description="Candidate resume (.pdf or .docx, <= 10 MB)"),
) -> CandidateAnalyzeResponse:
    """Candidate-facing ATS check.

    Deterministic and key-free: never calls an LLM and never persists the
    resume. Resume Health is always returned; Job Fit only when a usable
    job description is supplied.
    """
    settings = get_settings()
    extracted_text = (resume_text or "").strip()

    if file is not None:
        raw_bytes = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
        parsed_doc = parse_document_bytes(
            file.filename,
            raw_bytes,
            max_upload_mb=settings.max_upload_mb,
        )
        extracted_text = parsed_doc.full_text
    elif len(extracted_text) < 40:
        raise ApiError(
            400,
            "Please upload a .pdf or .docx resume file (or paste at least 40 characters of resume text).",
            code="MISSING_RESUME",
            retryable=False,
        )

    return analyze_candidate_resume(
        resume_text=extracted_text,
        target_role=target_role or job_title,
        job_description=job_description,
        max_resume_chars=settings.max_resume_chars,
    )
