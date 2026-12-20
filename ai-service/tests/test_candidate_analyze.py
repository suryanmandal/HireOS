from __future__ import annotations

import io

import docx
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app

RESUME = """Priya Sharma
priya.sharma@example.com
Summary
Backend engineer with 5 years of experience building APIs.
Experience
Senior Engineer 2021 - Present
Built Python FastAPI services with PostgreSQL, reducing p95 latency by 40% for 200k users.
Implemented Docker CI/CD pipelines and REST APIs with pytest testing.
Skills
Python, FastAPI, PostgreSQL, Docker, SQL, REST APIs, Testing
Projects
Built a RAG search service with LangChain serving 50k requests.
Education
B.Tech, Computer Science, Example University
"""

JD = (
    "We are hiring a Backend Engineer with 4 years of experience in Python, "
    "FastAPI, PostgreSQL, Docker, Kubernetes and AWS to build REST APIs."
)


def _client_without_llm_keys(monkeypatch) -> TestClient:
    # Candidate analysis must work with no provider key and DEMO_MODE off.
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("DEMO_MODE", "false")
    get_settings.cache_clear()
    return TestClient(app)


def test_candidate_analyze_without_jd_returns_health_only(monkeypatch) -> None:
    client = _client_without_llm_keys(monkeypatch)
    res = client.post(
        "/api/v1/ats/candidate-analyze",
        data={"resume_text": RESUME, "job_title": "Backend Engineer"},
    )
    assert res.status_code == 200
    body = res.json()
    assert isinstance(body["resume_health_score"], int)
    assert 0 <= body["resume_health_score"] <= 100
    assert body["job_fit_score"] is None
    assert body["score_breakdown"]["job_fit"] is None
    assert body["score_breakdown"]["resume_health"]
    assert "Python" in body["parsed_skills"]
    assert body["total_years_experience"] == 5.0
    assert body["matched_skills"] == []
    assert body["missing_skills"] == []
    assert body["suggestions"]
    assert body["scoring_version"] == "candidate-ats-v1"
    assert body["llm_provider_used"] == "deterministic-rules"
    # Candidate resumes are not persisted by this endpoint.
    assert "candidate_id" not in body
    get_settings.cache_clear()


def test_candidate_analyze_with_jd_returns_job_fit_and_is_deterministic(monkeypatch) -> None:
    client = _client_without_llm_keys(monkeypatch)
    payload = {"resume_text": RESUME, "target_role": "Backend Engineer", "job_description": JD}
    first = client.post("/api/v1/ats/candidate-analyze", data=payload)
    second = client.post("/api/v1/ats/candidate-analyze", data=payload)
    assert first.status_code == 200
    body = first.json()
    assert isinstance(body["job_fit_score"], int)
    assert body["job_fit_score"] == second.json()["job_fit_score"]
    assert body["resume_health_score"] == second.json()["resume_health_score"]
    assert "Python" in body["matched_skills"]
    assert "Kubernetes" in body["partial_skills"]  # Docker is adjacent experience
    assert "AWS" in body["missing_skills"]
    breakdown = body["score_breakdown"]["job_fit"]
    assert breakdown is not None
    assert abs(sum(c["score"] for c in breakdown.values()) - body["job_fit_score"]) <= 1
    assert any(s["priority"] == "high" for s in body["suggestions"])
    get_settings.cache_clear()


def test_candidate_analyze_short_jd_is_not_scored(monkeypatch) -> None:
    client = _client_without_llm_keys(monkeypatch)
    res = client.post(
        "/api/v1/ats/candidate-analyze",
        data={"resume_text": RESUME, "job_description": "Python dev"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["job_fit_score"] is None
    assert any("too short" in warning for warning in body["warnings"])
    get_settings.cache_clear()


def test_candidate_analyze_docx_upload_without_jd(monkeypatch) -> None:
    client = _client_without_llm_keys(monkeypatch)
    document = docx.Document()
    for line in RESUME.splitlines():
        document.add_paragraph(line)
    buf = io.BytesIO()
    document.save(buf)
    res = client.post(
        "/api/v1/ats/candidate-analyze",
        data={"job_title": "Backend Engineer"},
        files={
            "file": (
                "priya_resume.docx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["resume_health_score"] > 0
    assert body["job_fit_score"] is None
    get_settings.cache_clear()


def test_candidate_analyze_requires_resume(monkeypatch) -> None:
    client = _client_without_llm_keys(monkeypatch)
    res = client.post("/api/v1/ats/candidate-analyze", data={"job_title": "Backend Engineer"})
    assert res.status_code == 400
    assert res.json()["code"] == "MISSING_RESUME"
    get_settings.cache_clear()
