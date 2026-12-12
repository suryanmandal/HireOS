from __future__ import annotations

import io
import pypdf
from fastapi.testclient import TestClient

from app.config import get_settings
from app.llm import router as llm_router
from app.main import app


def test_corrupt_and_empty_jd_edge_cases() -> None:
    client = TestClient(app)

    # Empty / too-short JD
    res_jd = client.post(
        "/api/v1/ats/screen",
        data={
            "job_title": "Engineer",
            "job_description": "Too short",
            "resume_text": "Jane Doe\njane@example.com\nExperience: 4 years Python FastAPI.",
            "persist": "false",
        },
    )
    assert res_jd.status_code == 422
    assert res_jd.json()["code"] == "INVALID_JOB_DESCRIPTION"

    # Missing file and resume_text
    res_missing = client.post(
        "/api/v1/ats/screen",
        data={
            "job_title": "Engineer",
            "job_description": "Seeking an engineer with Python, FastAPI, PostgreSQL experience.",
            "persist": "false",
        },
    )
    assert res_missing.status_code == 400
    assert res_missing.json()["code"] == "MISSING_RESUME"

    # Blank/scanned PDF (valid header, zero extractable text)
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    blank_pdf = buf.getvalue()

    res_blank = client.post(
        "/api/v1/ats/screen",
        data={
            "job_title": "Engineer",
            "job_description": "Seeking an engineer with Python, FastAPI, PostgreSQL experience.",
            "persist": "false",
        },
        files={"file": ("scanned_blank.pdf", blank_pdf, "application/pdf")},
    )
    assert res_blank.status_code == 422
    assert res_blank.json()["code"] == "NO_EXTRACTABLE_TEXT"


def test_demo_mode_end_to_end_ats_screening(monkeypatch) -> None:
    monkeypatch.setenv("DEMO_MODE", "true")
    get_settings.cache_clear()
    monkeypatch.setattr(llm_router, "build_openai_chat_model", lambda: None)
    monkeypatch.setattr(llm_router, "build_gemini_chat_model", lambda: None)

    client = TestClient(app)
    res = client.post(
        "/api/v1/ats/screen",
        data={
            "job_title": "Senior AI Systems Engineer",
            "job_description": (
                "Hiring Senior AI Systems Engineer with 4+ years in Python, FastAPI, "
                "LangGraph, PostgreSQL, RAG, TypeScript, and Docker."
            ),
            "resume_text": (
                "Samira Rao\nsamira.rao@example.com\n"
                "Summary\nSenior AI Engineer with 6 years building production AI systems.\n"
                "Experience\nLed Python, FastAPI, LangGraph, PostgreSQL pgvector, RAG, and Docker services; improved latency by 42%.\n"
                "Skills\nPython, FastAPI, LangGraph, PostgreSQL, RAG, TypeScript, Docker\n"
                "Education\nB.S. Computer Science"
            ),
            "persist": "false",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["candidate_name"] == "Samira Rao"
    assert body["fit_score"] >= 75
    assert body["status"] == "Shortlisted"
    assert body["auto_shortlisted"] is True
    assert len(body["interview_questions"]) == 5
    assert body["llm_provider_used"] == "heuristic-demo"
    assert body["draft_invite_subject"] is not None
    assert body["draft_invite_body"] is not None

    get_settings.cache_clear()


def test_rag_query_validation_error() -> None:
    client = TestClient(app)
    res = client.post("/api/v1/rag/query", json={"question": ""})
    assert res.status_code == 422
    assert res.json()["code"] == "VALIDATION_ERROR"
