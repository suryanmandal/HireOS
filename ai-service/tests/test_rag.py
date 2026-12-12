from __future__ import annotations

import io
from contextlib import contextmanager
from typing import Any

import docx
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from app.llm import router as llm_router
from app.main import app
from app.rag import embeddings as rag_embeddings
from app.rag import ingest as rag_ingest
from app.rag import retriever as rag_retriever
from app.rag.retriever import NO_INFO_RESPONSE, RetrievedChunk


def _build_docx_bytes(text: str) -> bytes:
    doc = docx.Document()
    for line in text.splitlines():
        doc.add_paragraph(line)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


class _FakeResult:
    def __init__(self, row: dict[str, Any] | None = None, rows: list[dict[str, Any]] | None = None):
        self._row = row
        self._rows = rows or []

    def mappings(self):
        return self

    def one(self):
        return self._row

    def all(self):
        return self._rows

    def fetchone(self):
        return (self._row["id"],) if self._row else None


class _FakeConn:
    def __init__(self, store: dict[str, list[dict[str, Any]]]):
        self.store = store

    def execute(self, stmt, params: dict[str, Any] | None = None):
        sql = str(stmt).lower()
        params = params or {}
        if "insert into policy_documents" in sql:
            doc = {
                "id": params["id"],
                "filename": params["filename"],
                "file_size_bytes": params["file_size_bytes"],
                "page_count": params["page_count"],
                "chunk_count": params["chunk_count"],
                "embedding_model": params["embedding_model"],
                "uploaded_by": params.get("uploaded_by"),
                "uploaded_at": "2026-12-12T08:00:00Z",
            }
            self.store["documents"].append(doc)
            return _FakeResult(row=doc)
        if "insert into policy_chunks" in sql:
            self.store["chunks"].append(
                {
                    "id": params["id"],
                    "document_id": params["document_id"],
                    "filename": params["filename"],
                    "page_number": params["page_number"],
                    "chunk_index": params["chunk_index"],
                    "content": params["content"],
                }
            )
            return _FakeResult()
        if "from policy_documents" in sql:
            return _FakeResult(rows=list(self.store["documents"]))
        return _FakeResult()


class _FakeEngine:
    def __init__(self):
        self.store: dict[str, list[dict[str, Any]]] = {"documents": [], "chunks": []}

    @contextmanager
    def begin(self):
        yield _FakeConn(self.store)

    @contextmanager
    def connect(self):
        yield _FakeConn(self.store)


def test_rag_ingest_rejects_invalid_and_oversized_files() -> None:
    client = TestClient(app)

    res_bad = client.post(
        "/api/v1/rag/ingest",
        files={"file": ("notes.txt", b"Plain text not allowed", "text/plain")},
    )
    assert res_bad.status_code == 400
    assert res_bad.json()["code"] == "UNSUPPORTED_FILE_TYPE"

    oversized = b"%PDF-" + (b"x" * (10 * 1024 * 1024 + 32))
    res_big = client.post(
        "/api/v1/rag/ingest",
        files={"file": ("big_handbook.pdf", oversized, "application/pdf")},
    )
    assert res_big.status_code == 400
    assert res_big.json()["code"] == "FILE_TOO_LARGE"


def test_rag_ingest_chunks_and_embeds_into_pgvector(monkeypatch) -> None:
    fake_engine = _FakeEngine()
    monkeypatch.setattr(rag_ingest, "get_engine", lambda: fake_engine)
    monkeypatch.setattr(
        rag_ingest,
        "embed_texts",
        lambda texts: ([[0.01] * 1536 for _ in texts], "text-embedding-3-small"),
    )

    docx_bytes = _build_docx_bytes(
        "Annual Paid Time Off Policy\nFull-time employees accrue 20 days of PTO per calendar year.\n"
        "Parental Leave Policy\nPrimary caregivers receive 16 weeks of fully paid parental leave."
    )

    client = TestClient(app)
    res = client.post(
        "/api/v1/rag/ingest",
        data={"uploaded_by": "recruiter@hireos.io"},
        files={
            "file": (
                "Employee_Handbook.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["chunks_indexed"] >= 1
    assert body["document"]["filename"] == "Employee_Handbook.docx"
    assert len(fake_engine.store["chunks"]) == body["chunks_indexed"]

    list_res = client.get("/api/v1/rag/documents")
    assert list_res.status_code == 200
    assert len(list_res.json()["documents"]) == 1


def test_rag_query_grounded_citations_and_zero_hallucination(monkeypatch) -> None:
    def fake_retrieve(*, question: str, top_k: int = 5, document_id: str | None = None, engine=None):
        if "pto" in question.lower() or "leave" in question.lower():
            return [
                RetrievedChunk(
                    filename="Employee_Handbook.pdf",
                    page_number=4,
                    chunk_index=2,
                    content="Full-time employees accrue 20 days of PTO per calendar year and receive 16 weeks paid parental leave.",
                    similarity=0.89,
                )
            ]
        return []

    monkeypatch.setattr(rag_retriever, "retrieve_policy_chunks", fake_retrieve)
    monkeypatch.setattr(
        llm_router,
        "build_openai_chat_model",
        lambda: RunnableLambda(
            lambda _inputs: AIMessage(
                content="Full-time employees receive 20 days of PTO annually [Employee_Handbook.pdf, Page 4]."
            )
        ),
    )
    monkeypatch.setattr(llm_router, "build_gemini_chat_model", lambda: None)

    client = TestClient(app)

    # Grounded answer with citation
    res_ok = client.post(
        "/api/v1/rag/query",
        json={"question": "How many days of PTO do full-time employees get?"},
    )
    assert res_ok.status_code == 200
    data_ok = res_ok.json()
    assert data_ok["grounded"] is True
    assert "[Employee_Handbook.pdf, Page 4]" in data_ok["answer"]
    assert data_ok["citations"][0]["filename"] == "Employee_Handbook.pdf"
    assert data_ok["citations"][0]["page_number"] == 4

    # Out-of-scope question -> zero-hallucination refusal
    res_missing = client.post(
        "/api/v1/rag/query",
        json={"question": "What is the office Wi-Fi password in Tokyo?"},
    )
    assert res_missing.status_code == 200
    data_missing = res_missing.json()
    assert data_missing["grounded"] is False
    assert data_missing["answer"] == NO_INFO_RESPONSE
    assert data_missing["citations"] == []
