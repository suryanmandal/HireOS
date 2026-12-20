from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class AtsFormattingCheck(BaseModel):
    check: str = Field(description="Name of the ATS parsability check")
    passed: bool = Field(description="Whether the resume satisfied this formatting check")
    detail: str = Field(description="Short factual observation")


class ParsedResumeProfile(BaseModel):
    is_valid_resume: bool = Field(
        description="True only if the document is a candidate resume or CV; False for invoices, recipes, or unrelated documents."
    )
    rejection_reason: str | None = Field(
        default=None,
        description="One-sentence reason when is_valid_resume is False.",
    )
    candidate_name: str = Field(
        default="Candidate",
        description="Candidate's full name if stated, else 'Candidate'.",
    )
    candidate_email: str | None = Field(
        default=None,
        description="Candidate's email address if present, else null.",
    )
    skills: list[str] = Field(
        default_factory=list,
        description="Canonical technical and domain skills explicitly evidenced in the resume.",
    )
    total_years_experience: float = Field(
        default=0.0,
        ge=0.0,
        le=60.0,
        description="Total professional experience in years.",
    )
    experience_highlights: list[str] = Field(
        default_factory=list,
        description="Up to 5 concise, quantified project or work impact statements.",
    )
    education: list[str] = Field(
        default_factory=list,
        description="Degrees or certifications listed.",
    )


class AtsScoreEvaluation(BaseModel):
    fit_score: int = Field(
        ge=0,
        le=100,
        description="Objective 0-100 job alignment score based purely on skills, years of experience, and project impact.",
    )
    matched_skills: list[str] = Field(
        default_factory=list,
        description="Required job skills clearly demonstrated by the candidate.",
    )
    partial_skills: list[str] = Field(
        default_factory=list,
        description="Required skills partially covered by adjacent/related experience.",
    )
    missing_skills: list[str] = Field(
        default_factory=list,
        description="Required job skills missing from the resume.",
    )
    summary: str = Field(
        description="Concise 2-sentence evidence-based hiring recommendation."
    )


class InterviewQuestion(BaseModel):
    question: str = Field(description="Specific technical or behavioral interview question grounded in the candidate's resume and job gaps.")
    category: Literal["Technical", "Behavioral", "Architecture", "Systems"] = Field(
        default="Technical",
        description="Interview question category.",
    )
    target_skill: str = Field(description="Primary skill or gap probed by this question.")


class GapAndInterviewOutput(BaseModel):
    strengths: list[str] = Field(
        default_factory=list,
        description="Top 2-4 concrete candidate strengths aligned with the job description.",
    )
    gaps: list[str] = Field(
        default_factory=list,
        description="Top 1-4 concrete experience or skill gaps relative to the job description.",
    )
    interview_questions: list[InterviewQuestion] = Field(
        min_length=1,
        max_length=5,
        description="Exactly 5 tailored interview questions probing the candidate's projects and missing skills.",
    )
    draft_invite_subject: str | None = Field(
        default=None,
        description="Structured interview invite email subject line if candidate qualifies (fit_score >= 75).",
    )
    draft_invite_body: str | None = Field(
        default=None,
        description="Structured interview invite email body mentioning candidate name, role, and top skill highlights.",
    )


class ScoreComponent(BaseModel):
    score: float = Field(ge=0)
    max_score: float = Field(ge=0)
    detail: str


class CandidateScoreBreakdown(BaseModel):
    resume_health: dict[str, ScoreComponent] = Field(default_factory=dict)
    job_fit: dict[str, ScoreComponent] | None = None


class CandidateSuggestion(BaseModel):
    priority: Literal["high", "medium", "low"]
    title: str
    detail: str


class MatchedSkillEvidence(BaseModel):
    skill: str
    evidence: str = Field(
        description="Short demographic-scrubbed resume snippet evidencing the skill"
    )


class CandidateAnalyzeResponse(BaseModel):
    candidate_name: str
    candidate_email: str | None = None
    target_role: str
    role_title: str
    is_valid_resume: bool
    rejection_reason: str | None = None
    resume_health_score: int = Field(ge=0, le=100)
    job_fit_score: int | None = Field(default=None, ge=0, le=100)
    score_breakdown: CandidateScoreBreakdown
    matched_skills: list[str] = Field(default_factory=list)
    matched_skill_evidence: list[MatchedSkillEvidence] = Field(default_factory=list)
    partial_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    parsed_skills: list[str] = Field(default_factory=list)
    resume_text: str = Field(
        default="",
        description=(
            "Extracted/pasted resume text (truncated to the configured max) so the "
            "frontend can save/apply only after explicit candidate consent. "
            "This endpoint itself never persists it."
        ),
    )
    total_years_experience: float = 0.0
    experience_highlights: list[str] = Field(default_factory=list)
    education: list[str] = Field(default_factory=list)
    ats_formatting_checks: list[AtsFormattingCheck] = Field(default_factory=list)
    strengths: list[str] = Field(default_factory=list)
    gaps: list[str] = Field(default_factory=list)
    suggestions: list[CandidateSuggestion] = Field(default_factory=list)
    summary: str
    scoring_version: str
    llm_provider_used: str
    warnings: list[str] = Field(default_factory=list)


class AtsScreenResponse(BaseModel):
    candidate_id: str | None = None
    candidate_name: str
    candidate_email: str | None = None
    role_title: str
    fit_score: int = Field(ge=0, le=100)
    resume_health_score: int | None = Field(default=None, ge=0, le=100)
    job_fit_score: int | None = Field(default=None, ge=0, le=100)
    scoring_version: str | None = None
    status: Literal["Screened", "Shortlisted", "Review", "Rejected"]
    auto_shortlisted: bool
    matched_skills: list[str] = Field(default_factory=list)
    partial_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    ats_formatting_checks: list[AtsFormattingCheck] = Field(default_factory=list)
    strengths: list[str] = Field(default_factory=list)
    gaps: list[str] = Field(default_factory=list)
    summary: str
    interview_questions: list[InterviewQuestion] = Field(default_factory=list)
    draft_invite_subject: str | None = None
    draft_invite_body: str | None = None
    bias_audit_passed: bool = True
    llm_provider_used: str
    warnings: list[str] = Field(default_factory=list)
