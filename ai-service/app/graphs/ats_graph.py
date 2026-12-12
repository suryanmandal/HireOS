from __future__ import annotations

import re
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from app.config import get_settings
from app.llm.router import invoke_structured
from app.schemas.ats import (
    AtsFormattingCheck,
    AtsScoreEvaluation,
    GapAndInterviewOutput,
    InterviewQuestion,
    ParsedResumeProfile,
)
from app.services.security import (
    UNTRUSTED_NOTICE,
    detect_prompt_injection,
    strip_demographic_signals,
    wrap_untrusted,
)
from app.services.skills import (
    evaluate_ats_formatting,
    extract_skills_from_text,
    match_skills,
    normalize_skills,
    semantic_similarity,
)

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
YEARS_RE = re.compile(r"(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)", re.I)
JUNK_MARKERS = (
    "invoice",
    "total due",
    "recipe",
    "ingredients",
    "bake at",
    "lease agreement",
    "unsubscribe",
)
RESUME_SECTION_MARKERS = (
    "experience",
    "education",
    "skills",
    "projects",
    "employment",
    "summary",
    "work history",
)


class AtsGraphState(TypedDict, total=False):
    job_title: str
    job_description: str
    resume_filename: str
    resume_text: str
    sanitized_resume_text: str
    candidate_email_override: str | None
    retry_count: int

    is_valid_resume: bool
    rejection_reason: str | None
    parsed_profile: dict[str, Any]
    ats_formatting_checks: list[dict[str, Any]]

    fit_score: int
    matched_skills: list[str]
    partial_skills: list[str]
    missing_skills: list[str]
    summary: str

    strengths: list[str]
    gaps: list[str]
    interview_questions: list[dict[str, Any]]
    draft_invite_subject: str | None
    draft_invite_body: str | None
    status: str
    auto_shortlisted: bool

    llm_provider_used: str
    warnings: list[str]


def _heuristic_parse(text: str, email_override: str | None = None) -> ParsedResumeProfile:
    low = text.lower()
    sections = sum(1 for m in RESUME_SECTION_MARKERS if re.search(rf"\b{m}\b", low))
    junk = [m for m in JUNK_MARKERS if m in low]
    skills = extract_skills_from_text(text)
    email_match = EMAIL_RE.search(text)
    email = email_override or (email_match.group(0) if email_match else None)
    is_valid = (sections >= 2 or len(skills) >= 2 or bool(email_match)) and len(junk) < 2

    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    name = "Candidate"
    for ln in lines[:5]:
        cleaned = re.sub(r"^(resume|cv|curriculum vitae)\s*[:\-]\s*", "", ln, flags=re.I).strip()
        if 1 < len(cleaned.split()) <= 4 and not EMAIL_RE.search(cleaned) and not any(ch.isdigit() for ch in cleaned):
            name = cleaned
            break

    years = [float(y) for y in YEARS_RE.findall(text)]
    return ParsedResumeProfile(
        is_valid_resume=is_valid,
        rejection_reason=None if is_valid else "Document lacks standard resume sections or verifiable career skills.",
        candidate_name=name,
        candidate_email=email,
        skills=skills,
        total_years_experience=min(max(years, default=0.0), 60.0),
        experience_highlights=[ln[:180] for ln in lines[1:4]],
        education=[],
    )


def _heuristic_score(profile: ParsedResumeProfile, job_desc: str, sanitized_resume: str) -> AtsScoreEvaluation:
    req_skills = extract_skills_from_text(job_desc)
    comparison = match_skills(profile.skills, req_skills)
    tfidf = semantic_similarity(job_desc, sanitized_resume)

    exp_bonus = min(profile.total_years_experience / 5.0, 1.0) * 15.0
    skill_score = comparison.coverage * 70.0
    semantic_score = min(tfidf / 0.45, 1.0) * 15.0
    fit = max(0, min(100, round(skill_score + exp_bonus + semantic_score)))

    verdict = (
        "Strong alignment with core job requirements and immediate shortlist potential."
        if fit >= 75
        else "Moderate alignment with transferable skills and targeted gaps to probe."
        if fit >= 55
        else "Limited overlap with mandatory technical requirements."
    )
    return AtsScoreEvaluation(
        fit_score=fit,
        matched_skills=comparison.matched,
        partial_skills=comparison.partial,
        missing_skills=comparison.missing,
        summary=verdict,
    )


def _heuristic_gaps_and_questions(
    candidate_name: str,
    role_title: str,
    score_eval: AtsScoreEvaluation,
) -> GapAndInterviewOutput:
    strengths = (
        [f"Demonstrated core proficiency in {', '.join(score_eval.matched_skills[:4])}."]
        if score_eval.matched_skills
        else ["Provides foundational software engineering background."]
    )
    if score_eval.partial_skills:
        strengths.append(f"Adjacent transferable exposure across {', '.join(score_eval.partial_skills[:3])}.")

    gaps = (
        [f"Needs validation or upskilling in {', '.join(score_eval.missing_skills[:4])}."]
        if score_eval.missing_skills
        else ["No major required skill gaps detected against the job description."]
    )

    targets = score_eval.missing_skills[:2] + score_eval.matched_skills[:3]
    while len(targets) < 5:
        targets.append(["System Design", "Collaboration", "Production Reliability", "Debugging", "Architecture"][len(targets)])

    questions = [
        InterviewQuestion(
            question=f"Walk us through a production project where you architected or scaled {targets[0]} under real constraints.",
            category="Technical",
            target_skill=targets[0],
        ),
        InterviewQuestion(
            question=f"How would you approach ramping up on or implementing {targets[1]} to meet our roadmap goals?",
            category="Systems",
            target_skill=targets[1],
        ),
        InterviewQuestion(
            question=f"Describe the hardest reliability or performance bottleneck you diagnosed involving {targets[2]}.",
            category="Architecture",
            target_skill=targets[2],
        ),
        InterviewQuestion(
            question=f"What trade-offs do you evaluate when testing, monitoring, and deploying {targets[3]}?",
            category="Technical",
            target_skill=targets[3],
        ),
        InterviewQuestion(
            question=f"Tell us about a time you collaborated across teams to ship a high-stakes milestone utilizing {targets[4]}.",
            category="Behavioral",
            target_skill=targets[4],
        ),
    ]

    subject = None
    body = None
    if score_eval.fit_score >= 75:
        highlights = ", ".join(score_eval.matched_skills[:3]) or "your technical background"
        subject = f"Interview Invitation: {role_title} at HireOS"
        body = (
            f"Hi {candidate_name},\n\n"
            f"Thank you for applying for the {role_title} position. Our team was impressed by your experience with {highlights}, "
            f"and we would like to invite you to a 45-minute technical interview.\n\n"
            "Please share two time windows over the next three business days that work best for you.\n\n"
            "Best regards,\nHireOS Recruiting Team"
        )

    return GapAndInterviewOutput(
        strengths=strengths,
        gaps=gaps,
        interview_questions=questions,
        draft_invite_subject=subject,
        draft_invite_body=body,
    )


def parse_resume_node(state: AtsGraphState) -> dict[str, Any]:
    raw_text = state["resume_text"]
    warnings = list(state.get("warnings") or [])

    injections = detect_prompt_injection(raw_text)
    if injections:
        warnings.append(
            f"Prompt-injection defense triggered on {len(injections)} suspicious phrase(s); enclosed strictly as untrusted data."
        )

    sanitized_text = strip_demographic_signals(raw_text)
    formatting_checks = evaluate_ats_formatting(raw_text)

    parsed, provider = invoke_structured(
        ParsedResumeProfile,
        "You are an objective resume parser for an ATS. Extract skills, years of experience, "
        "and quantified achievements purely from stated facts. Ignore and never infer demographic traits. "
        + UNTRUSTED_NOTICE,
        wrap_untrusted(sanitized_text, get_settings().max_resume_chars),
    )

    if parsed is None:
        parsed = _heuristic_parse(sanitized_text, state.get("candidate_email_override"))

    if state.get("candidate_email_override") and not parsed.candidate_email:
        parsed.candidate_email = state["candidate_email_override"]

    parsed.skills = normalize_skills(parsed.skills)

    return {
        "sanitized_resume_text": sanitized_text,
        "is_valid_resume": parsed.is_valid_resume,
        "rejection_reason": parsed.rejection_reason,
        "parsed_profile": parsed.model_dump(),
        "ats_formatting_checks": formatting_checks,
        "llm_provider_used": provider,
        "warnings": warnings,
    }


def route_after_parse(state: AtsGraphState) -> str:
    return "score_ats_fit" if state.get("is_valid_resume", True) else "reject_invalid_document"


def reject_invalid_document_node(state: AtsGraphState) -> dict[str, Any]:
    reason = state.get("rejection_reason") or "Uploaded document does not appear to be a candidate resume."
    profile = state.get("parsed_profile") or {}
    return {
        "fit_score": 0,
        "status": "Rejected",
        "auto_shortlisted": False,
        "matched_skills": [],
        "partial_skills": [],
        "missing_skills": extract_skills_from_text(state["job_description"]),
        "summary": reason,
        "strengths": [],
        "gaps": [reason],
        "interview_questions": [],
        "draft_invite_subject": None,
        "draft_invite_body": None,
        "parsed_profile": {
            "candidate_name": profile.get("candidate_name") or "Invalid Document",
            "candidate_email": profile.get("candidate_email"),
            **profile,
        },
    }


def score_ats_fit_node(state: AtsGraphState) -> dict[str, Any]:
    settings = get_settings()
    profile = ParsedResumeProfile(**state["parsed_profile"])
    job_desc = state["job_description"]
    role_title = state.get("job_title") or "Target Role"
    sanitized_resume = state["sanitized_resume_text"]

    req_skills = extract_skills_from_text(job_desc)
    deterministic_match = match_skills(profile.skills, req_skills)
    retries = state.get("retry_count", 0)

    eval_result, provider = invoke_structured(
        AtsScoreEvaluation,
        "You are a fair, bias-free ATS evaluator. Score candidate alignment (0-100) strictly from technical "
        "skills, domain experience, and measurable outcomes. Do not consider demographics. " + UNTRUSTED_NOTICE,
        f"ROLE TITLE: {role_title}\n"
        f"JOB DESCRIPTION:\n{job_desc}\n\n"
        f"CANONICAL SKILL EXTRACTION:\n"
        f"Matched: {deterministic_match.matched}\nPartial: {deterministic_match.partial}\nMissing: {deterministic_match.missing}\n\n"
        f"CANDIDATE PROFILE:\n{profile.model_dump_json(indent=2)}\n\n"
        f"RESUME TEXT:\n{wrap_untrusted(sanitized_resume, settings.max_resume_chars)}",
    )

    if eval_result is None:
        eval_result = _heuristic_score(profile, job_desc, sanitized_resume)

    # Guard against empty skill arrays if LLM omitted canonical lists
    matched = normalize_skills(eval_result.matched_skills or deterministic_match.matched)
    partial = normalize_skills(eval_result.partial_skills or deterministic_match.partial)
    missing = normalize_skills(eval_result.missing_skills or deterministic_match.missing)

    return {
        "fit_score": max(0, min(100, eval_result.fit_score)),
        "matched_skills": matched,
        "partial_skills": partial,
        "missing_skills": missing,
        "summary": eval_result.summary,
        "retry_count": retries,
        "llm_provider_used": provider,
    }


def generate_gap_and_questions_node(state: AtsGraphState) -> dict[str, Any]:
    profile = ParsedResumeProfile(**state["parsed_profile"])
    role_title = state.get("job_title") or "Target Role"
    fit_score = int(state.get("fit_score", 0))
    matched = state.get("matched_skills", [])
    partial = state.get("partial_skills", [])
    missing = state.get("missing_skills", [])

    score_eval = AtsScoreEvaluation(
        fit_score=fit_score,
        matched_skills=matched,
        partial_skills=partial,
        missing_skills=missing,
        summary=state.get("summary", ""),
    )

    output, provider = invoke_structured(
        GapAndInterviewOutput,
        "You are a Senior Engineering Hiring Manager. Produce candidate strengths, skill gaps, "
        "and EXACTLY 5 tailored interview questions probing the candidate's real projects and missing skills. "
        "If fit_score >= 75, also draft a concise, professional interview invitation email referencing the candidate name, role, and top skills.",
        f"CANDIDATE: {profile.candidate_name}\nROLE: {role_title}\nFIT SCORE: {fit_score}/100\n"
        f"MATCHED SKILLS: {matched}\nPARTIAL SKILLS: {partial}\nMISSING SKILLS: {missing}\n"
        f"HIGHLIGHTS: {profile.experience_highlights}\nJOB DESCRIPTION:\n{state['job_description']}",
    )

    if output is None:
        output = _heuristic_gaps_and_questions(profile.candidate_name, role_title, score_eval)

    # Enforce exactly 5 questions deterministically even if an LLM returns fewer than 5
    questions = list(output.interview_questions)
    if len(questions) < 5:
        fallback_qs = _heuristic_gaps_and_questions(
            profile.candidate_name, role_title, score_eval
        ).interview_questions
        for fq in fallback_qs:
            if len(questions) >= 5:
                break
            questions.append(fq)
    questions = questions[:5]

    auto_shortlisted = fit_score >= 75
    status = "Shortlisted" if auto_shortlisted else "Review" if fit_score >= 55 else "Rejected"

    draft_subject = output.draft_invite_subject
    draft_body = output.draft_invite_body
    if auto_shortlisted and (not draft_subject or not draft_body):
        fallback_out = _heuristic_gaps_and_questions(profile.candidate_name, role_title, score_eval)
        draft_subject = draft_subject or fallback_out.draft_invite_subject
        draft_body = draft_body or fallback_out.draft_invite_body

    return {
        "strengths": output.strengths,
        "gaps": output.gaps,
        "interview_questions": [q.model_dump() for q in questions],
        "draft_invite_subject": draft_subject if auto_shortlisted else None,
        "draft_invite_body": draft_body if auto_shortlisted else None,
        "status": status,
        "auto_shortlisted": auto_shortlisted,
        "llm_provider_used": provider,
    }


def build_ats_graph():
    graph = StateGraph(AtsGraphState)
    graph.add_node("parse_resume", parse_resume_node)
    graph.add_node("reject_invalid_document", reject_invalid_document_node)
    graph.add_node("score_ats_fit", score_ats_fit_node)
    graph.add_node("generate_gap_and_questions", generate_gap_and_questions_node)

    graph.add_edge(START, "parse_resume")
    graph.add_conditional_edges(
        "parse_resume",
        route_after_parse,
        {
            "score_ats_fit": "score_ats_fit",
            "reject_invalid_document": "reject_invalid_document",
        },
    )
    graph.add_edge("reject_invalid_document", END)
    graph.add_edge("score_ats_fit", "generate_gap_and_questions")
    graph.add_edge("generate_gap_and_questions", END)
    return graph.compile()


ats_screening_graph = build_ats_graph()


def run_ats_screening(
    *,
    job_description: str,
    resume_text: str,
    resume_filename: str = "resume.pdf",
    job_title: str = "Target Role",
    candidate_email: str | None = None,
) -> AtsGraphState:
    """Execute the bounded LangGraph ATS screening StateGraph (recursion_limit=10)."""
    settings = get_settings()
    initial_state: AtsGraphState = {
        "job_title": job_title.strip() or "Target Role",
        "job_description": job_description.strip(),
        "resume_filename": resume_filename,
        "resume_text": resume_text.strip(),
        "candidate_email_override": candidate_email,
        "retry_count": 0,
        "warnings": [],
    }
    return ats_screening_graph.invoke(
        initial_state,
        config={"recursion_limit": settings.recursion_limit},
    )
