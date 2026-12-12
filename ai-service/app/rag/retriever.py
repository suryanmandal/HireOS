from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.engine import Engine

from app.db import get_engine
from app.errors import ApiError
from app.llm.router import invoke_chat_text
from app.rag.embeddings import embed_query
from app.rag.ingest import _format_pgvector_literal

NO_INFO_RESPONSE = "I could not find this information in the uploaded HR policy documents."

HR_COPILOT_SYSTEM_PROMPT = f"""You are HireOS HR Policy Copilot.
Answer the employee's or recruiter's question STRICTLY and EXCLUSIVELY using the retrieved HR policy excerpts provided below.
Rules:
1. Cite every factual claim inline using the exact bracket format [Filename, Page X] (for example: [Employee_Handbook.pdf, Page 4]).
2. Do NOT speculate, extrapolate, or use outside general knowledge.
3. If the answer is NOT explicitly supported by the retrieved context excerpts, reply ONLY with this exact sentence:
"{NO_INFO_RESPONSE}"
"""


class RagQueryRequest(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=12)
    document_id: str | None = Field(default=None)


class RagCitation(BaseModel):
    filename: str
    page_number: int
    chunk_index: int
    excerpt: str
    similarity: float


class RagQueryResponse(BaseModel):
    answer: str
    grounded: bool
    citations: list[RagCitation]
    llm_provider_used: str


@dataclass
class RetrievedChunk:
    filename: str
    page_number: int
    chunk_index: int
    content: str
    similarity: float


def _lexical_overlap_boost(question: str, content: str) -> float:
    q_terms = {t for t in re.findall(r"[a-z0-9]{3,}", question.lower())}
    if not q_terms:
        return 0.0
    c_terms = set(re.findall(r"[a-z0-9]{3,}", content.lower()))
    overlap = len(q_terms & c_terms) / len(q_terms)
    return min(0.25, overlap * 0.25)


def retrieve_policy_chunks(
    *,
    question: str,
    top_k: int = 5,
    document_id: str | None = None,
    engine: Engine | None = None,
) -> list[RetrievedChunk]:
    query_vec, _ = embed_query(question)
    vec_literal = _format_pgvector_literal(query_vec)
    db_engine = engine or get_engine()

    where_sql = "WHERE document_id = CAST(:doc_id AS UUID)" if document_id else ""
    params: dict[str, Any] = {
        "qvec": vec_literal,
        "limit": max(top_k * 2, 8),
    }
    if document_id:
        params["doc_id"] = document_id

    try:
        with db_engine.connect() as conn:
            rows = conn.execute(
                text(
                    f"""
                    SELECT filename, page_number, chunk_index, content,
                           (1 - (embedding <=> CAST(:qvec AS vector))) AS cosine_sim
                    FROM policy_chunks
                    {where_sql}
                    ORDER BY embedding <=> CAST(:qvec AS vector)
                    LIMIT :limit
                    """
                ),
                params,
            ).mappings().all()
    except Exception as exc:
        raise ApiError(
            502,
            f"Vector similarity search failed in PostgreSQL pgvector: {exc}",
            code="PGVECTOR_QUERY_ERROR",
            retryable=True,
        ) from exc

    scored: list[RetrievedChunk] = []
    for row in rows:
        base_sim = float(row["cosine_sim"] or 0.0)
        hybrid_score = max(0.0, min(1.0, base_sim + _lexical_overlap_boost(question, str(row["content"]))))
        scored.append(
            RetrievedChunk(
                filename=str(row["filename"]),
                page_number=int(row["page_number"]),
                chunk_index=int(row["chunk_index"]),
                content=str(row["content"]),
                similarity=round(hybrid_score, 4),
            )
        )

    scored.sort(key=lambda item: item.similarity, reverse=True)
    return scored[:top_k]


def _heuristic_rag_answer(question: str, chunks: list[RetrievedChunk]) -> str:
    q_terms = {t for t in re.findall(r"[a-z0-9]{3,}", question.lower())}
    relevant = [
        c
        for c in chunks
        if len(q_terms & set(re.findall(r"[a-z0-9]{3,}", c.content.lower()))) > 0 or c.similarity >= 0.35
    ]
    if not relevant:
        return NO_INFO_RESPONSE
    top = relevant[:2]
    snippets = " ".join(f"{c.content.strip()} [{c.filename}, Page {c.page_number}]" for c in top)
    return snippets


def query_policy_copilot(
    *,
    question: str,
    top_k: int = 5,
    document_id: str | None = None,
    engine: Engine | None = None,
) -> RagQueryResponse:
    cleaned_q = question.strip()
    if len(cleaned_q) < 2:
        raise ApiError(422, "Question cannot be empty.", code="EMPTY_QUESTION", retryable=False)

    chunks = retrieve_policy_chunks(
        question=cleaned_q,
        top_k=top_k,
        document_id=document_id,
        engine=engine,
    )

    if not chunks:
        return RagQueryResponse(
            answer=NO_INFO_RESPONSE,
            grounded=False,
            citations=[],
            llm_provider_used="none",
        )

    # Filter out clearly unrelated chunks if neither cosine nor lexical terms match
    q_terms = {t for t in re.findall(r"[a-z0-9]{3,}", cleaned_q.lower())}
    relevant_chunks = [
        c
        for c in chunks
        if c.similarity >= 0.22
        or len(q_terms & set(re.findall(r"[a-z0-9]{3,}", c.content.lower()))) >= 1
    ]

    if not relevant_chunks:
        return RagQueryResponse(
            answer=NO_INFO_RESPONSE,
            grounded=False,
            citations=[],
            llm_provider_used="pgvector-threshold",
        )

    context_block = "\n\n".join(
        f"[{c.filename}, Page {c.page_number}] (similarity={c.similarity:.2f}):\n{c.content}"
        for c in relevant_chunks
    )

    user_prompt = (
        f"RETRIEVED HR POLICY CONTEXT:\n{context_block}\n\n"
        f"QUESTION:\n{cleaned_q}\n\n"
        "Respond with exact inline citations [Filename, Page X]."
    )

    answer_text, provider = invoke_chat_text(HR_COPILOT_SYSTEM_PROMPT, user_prompt)
    if answer_text is None:
        answer_text = _heuristic_rag_answer(cleaned_q, relevant_chunks)

    is_missing = NO_INFO_RESPONSE.lower() in answer_text.lower()
    if is_missing:
        return RagQueryResponse(
            answer=NO_INFO_RESPONSE,
            grounded=False,
            citations=[],
            llm_provider_used=provider,
        )

    citations = [
        RagCitation(
            filename=c.filename,
            page_number=c.page_number,
            chunk_index=c.chunk_index,
            excerpt=c.content[:320] + ("..." if len(c.content) > 320 else ""),
            similarity=c.similarity,
        )
        for c in relevant_chunks
    ]

    return RagQueryResponse(
        answer=answer_text,
        grounded=True,
        citations=citations,
        llm_provider_used=provider,
    )
