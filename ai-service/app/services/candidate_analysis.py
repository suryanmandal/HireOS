"""Deterministic, no-LLM candidate resume analysis.

This module intentionally never calls an LLM or a database. The same resume,
job description and scoring version therefore always produce the same scores,
and the candidate endpoint works with no OpenAI/Gemini key and regardless of
DEMO_MODE. An LLM may later enrich explanations, but it must not invent the
score: the arithmetic below is the score.
"""

from __future__ import annotations

import re

from app.schemas.ats import (
    AtsFormattingCheck,
    CandidateAnalyzeResponse,
    CandidateScoreBreakdown,
    CandidateSuggestion,
    MatchedSkillEvidence,
    ScoreComponent,
)
from app.services.security import detect_prompt_injection, strip_demographic_signals
from app.services.skills import (
    evaluate_ats_formatting,
    extract_skills_from_text,
    match_skills,
    semantic_similarity,
)

SCORING_VERSION = "candidate-ats-v1"
LLM_PROVIDER_USED = "deterministic-rules"
MIN_USABLE_JD_CHARS = 20

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
YEARS_RE = re.compile(r"(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\b", re.I)
DATE_RANGE_RE = re.compile(
    r"\b(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:(?:19|20)\d{2}|present|current)\b",
    re.I,
)
METRIC_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*%|\$\s*\d|\b\d+(?:\.\d+)?\s*(?:x|k|m|million|users?|requests?|customers?|ms|seconds?)\b",
    re.I,
)
ACTION_VERBS = (
    "built", "led", "designed", "developed", "implemented", "improved",
    "reduced", "increased", "launched", "delivered", "automated",
    "optimised", "optimized", "scaled", "shipped", "created", "managed",
)
SECTION_PATTERNS: dict[str, re.Pattern[str]] = {
    "summary": re.compile(r"\b(summary|profile|objective|about)\b", re.I),
    "experience": re.compile(r"\b(experience|employment|work history|professional background)\b", re.I),
    "skills": re.compile(r"\b(skills|technologies|technical skills|competencies)\b", re.I),
    "education": re.compile(r"\b(education|degree|university|college|certification|certifications)\b", re.I),
    "projects": re.compile(r"\b(projects|portfolio|open source)\b", re.I),
}
JUNK_MARKERS = ("invoice", "total due", "recipe", "ingredients", "bake at", "lease agreement")


def _component(score: float, max_score: float, detail: str) -> ScoreComponent:
    return ScoreComponent(
        score=round(max(0.0, min(float(max_score), float(score))), 1),
        max_score=float(max_score),
        detail=detail,
    )


def _parse_name(lines: list[str]) -> str:
    for line in lines[:5]:
        cleaned = re.sub(
            r"^(resume|cv|curriculum vitae)\s*[:\-]\s*", "", line, flags=re.I
        ).strip()
        if (
            1 < len(cleaned.split()) <= 4
            and not EMAIL_RE.search(cleaned)
            and not any(ch.isdigit() for ch in cleaned)
            and not any(p.search(cleaned) for p in SECTION_PATTERNS.values())
        ):
            return cleaned
    return "Candidate"


MAX_EVIDENCE_ITEMS = 12
MAX_EVIDENCE_CHARS = 200
_REDACTION_PLACEHOLDERS = ("[REDACTED_DEMOGRAPHIC]", "[REDACTED_ATTR]")


def _scoring_lines(sanitized: str) -> list[str]:
    """Lines actually scored: demographic placeholders removed and
    prompt-injection lines dropped entirely, so neither protected
    attributes nor instruction-like text can move the score (adding a
    demographic or injection line leaves the scored text unchanged)."""
    lines: list[str] = []
    for raw_line in sanitized.splitlines():
        line = raw_line.strip()
        for placeholder in _REDACTION_PLACEHOLDERS:
            line = line.replace(placeholder, " ")
        line = re.sub(r"\s+", " ", line).strip(" ,;|")
        if not line or not re.search(r"[A-Za-z0-9]", line):
            continue
        if detect_prompt_injection(line):
            continue
        lines.append(line)
    return lines


def _matched_skill_evidence(
    matched: list[str], scoring_lines: list[str]
) -> list[MatchedSkillEvidence]:
    """One short demographic-scrubbed resume snippet per matched skill,
    preferring achievement lines over bare skills-list lines."""
    line_skills = [set(extract_skills_from_text(line)) for line in scoring_lines]
    evidence: list[MatchedSkillEvidence] = []
    for skill in matched[:MAX_EVIDENCE_ITEMS]:
        best_line: str | None = None
        best_rank: tuple[int, int] | None = None
        for index, line in enumerate(scoring_lines):
            if skill not in line_skills[index]:
                continue
            rank = 0
            if any(re.search(rf"\b{v}\b", line, re.I) for v in ACTION_VERBS):
                rank += 2
            if METRIC_RE.search(line):
                rank += 1
            if line.count(",") >= 3 or re.match(r"(?i)skills?\b", line):
                rank -= 2
            candidate = (rank, -index)  # earliest line wins ties
            if best_rank is None or candidate > best_rank:
                best_rank, best_line = candidate, line
        if best_line is None:
            snippet = f"{skill} mentioned in resume."
        else:
            snippet = EMAIL_RE.sub("[email]", best_line)
            if len(snippet) > MAX_EVIDENCE_CHARS:
                at = snippet.lower().find(skill.lower())
                start = max(0, at - 60) if at > 80 else 0
                prefix = "..." if start else ""
                budget = MAX_EVIDENCE_CHARS - len(prefix) - 3
                snippet = prefix + snippet[start : start + budget].rstrip() + "..."
        evidence.append(MatchedSkillEvidence(skill=skill, evidence=snippet))
    return evidence


def analyze_candidate_resume(
    *,
    resume_text: str,
    target_role: str | None = None,
    job_description: str | None = None,
    max_resume_chars: int = 18_000,
) -> CandidateAnalyzeResponse:
    raw_text = (resume_text or "").strip()
    role = (target_role or "").strip() or "Target Role"
    jd = (job_description or "").strip()
    warnings: list[str] = []

    injections = detect_prompt_injection(raw_text)
    if injections:
        warnings.append(
            "Suspicious instruction-like text was detected in the resume and ignored; "
            "scoring used skills and experience evidence only."
        )
    # Score on demographic-scrubbed text so protected attributes cannot help
    # or hurt the result. Contact/section checks use the original text.
    sanitized = strip_demographic_signals(raw_text)
    low = raw_text.lower()
    lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
    # Everything scored (skills, sections, metrics, length, semantic
    # similarity, evidence) uses the scrubbed lines; only contact/name
    # parsing reads the original text.
    scoring_lines = _scoring_lines(sanitized)
    scoring_text = "\n".join(scoring_lines)
    scoring_low = scoring_text.lower()

    parsed_skills = extract_skills_from_text(scoring_text)
    email_match = EMAIL_RE.search(raw_text)
    years_values = [float(y) for y in YEARS_RE.findall(scoring_text)]
    total_years = min(max(years_values, default=0.0), 60.0)
    sections_present = {
        name for name, pattern in SECTION_PATTERNS.items() if pattern.search(scoring_low)
    }
    junk = [marker for marker in JUNK_MARKERS if marker in low]
    is_valid = (
        len(sections_present) >= 2 or len(parsed_skills) >= 2 or bool(email_match)
    ) and len(junk) < 2
    rejection_reason = (
        None
        if is_valid
        else "Document lacks standard resume sections or verifiable career skills."
    )

    formatting_checks = [
        AtsFormattingCheck(**check) for check in evaluate_ats_formatting(scoring_text)
    ]
    metric_count = len(METRIC_RE.findall(scoring_text))
    date_ranges = len(DATE_RANGE_RE.findall(scoring_text))
    action_lines = [
        ln for ln in scoring_lines if any(re.search(rf"\b{v}\b", ln, re.I) for v in ACTION_VERBS)
    ]
    skill_evidence_lines = [
        ln
        for ln in action_lines
        if extract_skills_from_text(ln)
    ]
    highlights = [
        ln[:220]
        for ln in scoring_lines
        if METRIC_RE.search(ln) or ln in action_lines
    ][:5]
    education = [
        ln[:220]
        for ln in scoring_lines
        if re.search(
            r"\b(bachelor|master|b\.?tech|m\.?tech|b\.?e\.?|m\.?s\.?|ph\.?d|degree|university|certified|certification)\b",
            ln,
            re.I,
        )
    ][:5]

    # --- Resume Health (always, no JD needed): components sum to 100. ---
    formatting_score = (
        min(len(sections_present), 4) / 4 * 10
        + (5 if email_match else 0)
        + (5 if 250 <= len(scoring_text) <= 20_000 else 2 if scoring_text else 0)
        + (5 if len(scoring_lines) >= 8 else len(scoring_lines) / 8 * 5)
    )
    completeness_score = (
        (5 if "summary" in sections_present else 0)
        + (8 if "experience" in sections_present else 0)
        + (6 if "skills" in sections_present else 0)
        + (6 if {"education", "projects"} & sections_present else 0)
    )
    skills_evidence_score = (
        min(len(parsed_skills), 8) / 8 * 12
        + min(len(skill_evidence_lines), 4) / 4 * 8
    )
    quantified_score = min(metric_count, 3) / 3 * 15
    experience_clarity_score = (
        (5 if total_years > 0 else 0)
        + min(date_ranges, 2) / 2 * 5
        + min(len(action_lines), 5) / 5 * 5
    )
    health_breakdown = {
        "formatting_parsability": _component(
            formatting_score, 25,
            f"{len(sections_present)} standard section(s) detected; "
            f"{'parseable email found' if email_match else 'no parseable email found'}.",
        ),
        "completeness": _component(
            completeness_score, 25,
            "Sections present: " + (", ".join(sorted(sections_present)) or "none recognised") + ".",
        ),
        "skills_evidence": _component(
            skills_evidence_score, 20,
            f"{len(parsed_skills)} recognised skill(s); {len(skill_evidence_lines)} "
            "achievement line(s) mention a recognised skill.",
        ),
        "quantified_impact": _component(
            quantified_score, 15,
            f"{metric_count} quantified result(s) detected.",
        ),
        "experience_clarity": _component(
            experience_clarity_score, 15,
            f"{total_years:g} year(s) of experience stated; {date_ranges} date range(s) detected.",
        ),
    }
    resume_health = round(sum(c.score for c in health_breakdown.values()))
    if not is_valid:
        resume_health = min(resume_health, 25)
    resume_health = max(0, min(100, resume_health))

    # --- Job Fit (only with a usable JD). ---
    matched: list[str] = []
    partial: list[str] = []
    missing: list[str] = []
    job_fit: int | None = None
    job_fit_breakdown: dict[str, ScoreComponent] | None = None

    if jd and len(jd) < MIN_USABLE_JD_CHARS:
        warnings.append(
            "Job description was too short to score job fit; paste at least "
            f"{MIN_USABLE_JD_CHARS} characters of the role requirements."
        )
    elif jd:
        required_skills = extract_skills_from_text(jd)
        comparison = match_skills(parsed_skills, required_skills)
        matched, partial, missing = comparison.matched, comparison.partial, comparison.missing

        jd_years = [float(y) for y in YEARS_RE.findall(jd)]
        required_years = max(jd_years, default=0.0)
        if required_years > 0:
            experience_ratio = min(total_years / required_years, 1.0)
            experience_detail = (
                f"{total_years:g} year(s) stated against {required_years:g} year(s) in the job description."
            )
        else:
            experience_ratio = min(total_years / 5.0, 1.0)
            experience_detail = f"{total_years:g} year(s) of experience stated."
        semantic_ratio = min(semantic_similarity(jd, scoring_text) / 0.45, 1.0)
        formatting_ratio = resume_health / 100

        if required_skills:
            job_fit_breakdown = {
                "skill_coverage": _component(
                    comparison.coverage * 55, 55,
                    f"{len(matched)} matched, {len(partial)} partial, {len(missing)} missing "
                    f"of {len(required_skills)} recognised required skill(s).",
                ),
                "experience": _component(experience_ratio * 15, 15, experience_detail),
                "semantic_similarity": _component(
                    semantic_ratio * 20, 20,
                    "TF-IDF similarity between resume and job description.",
                ),
                "resume_health": _component(
                    formatting_ratio * 10, 10,
                    "Resume Health contribution (parsability and completeness).",
                ),
            }
        else:
            # No recognised skills in the JD (e.g. a non-technical role):
            # renormalise the remaining evidence instead of zeroing 55 points.
            warnings.append(
                "No recognised skills were found in the job description, so job fit "
                "was scored on experience, text similarity and resume health only."
            )
            job_fit_breakdown = {
                "skill_coverage": _component(
                    0, 0, "No recognised required skills in the job description."
                ),
                "experience": _component(experience_ratio * 35, 35, experience_detail),
                "semantic_similarity": _component(
                    semantic_ratio * 45, 45,
                    "TF-IDF similarity between resume and job description.",
                ),
                "resume_health": _component(
                    formatting_ratio * 20, 20,
                    "Resume Health contribution (parsability and completeness).",
                ),
            }
        job_fit = max(0, min(100, round(sum(c.score for c in job_fit_breakdown.values()))))
        if not is_valid:
            job_fit = 0

    # --- Strengths, gaps, prioritised suggestions. ---
    strengths: list[str] = []
    if matched:
        strengths.append(f"Direct evidence for {', '.join(matched[:4])}.")
    elif parsed_skills:
        strengths.append(f"Recognised skills include {', '.join(parsed_skills[:4])}.")
    if metric_count:
        strengths.append("Includes quantified achievements, which ATS and recruiters can verify quickly.")
    if len(sections_present) >= 3:
        strengths.append("Uses standard resume sections that parsers handle reliably.")
    if total_years:
        strengths.append(f"States {total_years:g} year(s) of experience clearly.")
    if not strengths:
        strengths.append("Resume text could be extracted; add standard sections and skills to build on it.")

    gaps: list[str] = []
    if missing:
        gaps.append(f"No evidence yet for {', '.join(missing[:4])}.")
    if not email_match:
        gaps.append("No parseable email address was found.")
    if metric_count == 0:
        gaps.append("Achievements are not quantified with numbers or outcomes.")
    if "skills" not in sections_present:
        gaps.append("No dedicated skills section was detected.")
    if not parsed_skills:
        gaps.append("No recognised skills were detected; use standard skill names.")
    if rejection_reason:
        gaps.append(rejection_reason)

    suggestions: list[CandidateSuggestion] = []
    if missing:
        suggestions.append(CandidateSuggestion(
            priority="high",
            title=f"Add evidence for {', '.join(missing[:3])}",
            detail="If you have used these, add a project or work bullet naming the skill and the outcome. "
                   "Do not list skills you cannot discuss in an interview.",
        ))
    if not email_match:
        suggestions.append(CandidateSuggestion(
            priority="high",
            title="Add a parseable email address",
            detail="Put a plain-text email near the top so ATS parsers and recruiters can contact you.",
        ))
    if len(sections_present) < 3:
        suggestions.append(CandidateSuggestion(
            priority="high",
            title="Use standard section headings",
            detail="Add Experience, Skills, Projects and Education headings in plain text.",
        ))
    if metric_count == 0:
        suggestions.append(CandidateSuggestion(
            priority="medium",
            title="Quantify your impact",
            detail="Add numbers to achievement bullets, e.g. latency reduced, users served, or time saved.",
        ))
    if not skill_evidence_lines and parsed_skills:
        suggestions.append(CandidateSuggestion(
            priority="medium",
            title="Show skills in context",
            detail="Mention your main skills inside project/experience bullets, not only in a skills list.",
        ))
    if job_fit is None and not jd:
        suggestions.append(CandidateSuggestion(
            priority="medium",
            title="Add a job description for a Job Fit score",
            detail="Resume Health measures parsability and completeness. Job Fit needs a target role's requirements.",
        ))
    if partial:
        suggestions.append(CandidateSuggestion(
            priority="low",
            title=f"Strengthen adjacent skills: {', '.join(partial[:3])}",
            detail="You have related experience; a small project or explicit bullet can close the gap.",
        ))
    if not suggestions:
        suggestions.append(CandidateSuggestion(
            priority="low",
            title="Tailor keywords to each application",
            detail="Mirror the job description's exact skill names where they truthfully apply.",
        ))

    if job_fit is not None:
        verdict = (
            "strong alignment" if job_fit >= 75
            else "moderate alignment" if job_fit >= 55
            else "limited alignment"
        )
        summary = (
            f"Resume Health {resume_health}/100 and Job Fit {job_fit}/100 for {role}: "
            f"{verdict}. Scores are deterministic ({SCORING_VERSION}); "
            "see the breakdown, matched/missing skills and suggestions."
        )
    else:
        summary = (
            f"Resume Health {resume_health}/100. Add a job description to also get a "
            f"Job Fit score for {role}. Scores are deterministic ({SCORING_VERSION})."
        )
    if rejection_reason:
        summary = rejection_reason + " " + summary
    if len(raw_text) > max_resume_chars:
        warnings.append(
            f"Resume text was truncated to {max_resume_chars} characters in this response."
        )

    return CandidateAnalyzeResponse(
        candidate_name=_parse_name(lines),
        candidate_email=email_match.group(0) if email_match else None,
        target_role=role,
        role_title=role,
        is_valid_resume=is_valid,
        rejection_reason=rejection_reason,
        resume_health_score=resume_health,
        job_fit_score=job_fit,
        score_breakdown=CandidateScoreBreakdown(
            resume_health=health_breakdown,
            job_fit=job_fit_breakdown,
        ),
        matched_skills=matched,
        matched_skill_evidence=_matched_skill_evidence(matched, scoring_lines),
        partial_skills=partial,
        missing_skills=missing,
        parsed_skills=parsed_skills,
        resume_text=raw_text[:max_resume_chars],
        total_years_experience=total_years,
        experience_highlights=highlights,
        education=education,
        ats_formatting_checks=formatting_checks,
        strengths=strengths[:4],
        gaps=gaps[:4],
        suggestions=suggestions,
        summary=summary,
        scoring_version=SCORING_VERSION,
        llm_provider_used=LLM_PROVIDER_USED,
        warnings=warnings,
    )
