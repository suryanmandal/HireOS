from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any

from langchain_text_splitters import RecursiveCharacterTextSplitter
from sqlalchemy import text
from sqlalchemy.engine import Engine

from app.config import get_settings
from app.db import get_engine
from app.errors import ApiError
from app.rag.embeddings import embed_texts
from app.services.document_parser import ParsedDocument, parse_document_bytes


@dataclass
class PreparedChunk:
    filename: str
    page_number: int
    chunk_index: int
    content: str
    metadata: dict[str, Any]


def chunk_parsed_document(
    doc: ParsedDocument,
    chunk_size: int = 900,
    chunk_overlap: int = 150,
) -> list[PreparedChunk]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    chunks: list[PreparedChunk] = []
    chunk_counter = 0

    for page in doc.pages:
        page_text = page.text.strip()
        if not page_text:
            continue
        splits = splitter.split_text(page_text)
        for piece in splits:
            cleaned = piece.strip()
            if not cleaned:
                continue
            chunks.append(
                PreparedChunk(
                    filename=doc.filename,
                    page_number=page.page_number,
                    chunk_index=chunk_counter,
                    content=cleaned,
                    metadata={
                        "filename": doc.filename,
                        "page_number": page.page_number,
                        "chunk_index": chunk_counter,
                    },
                )
            )
            chunk_counter += 1

    if not chunks:
        raise ApiError(
            422,
            f"No indexable text chunks could be generated from '{doc.filename}'.",
            code="EMPTY_CHUNKS",
            retryable=False,
        )
    return chunks


def _format_pgvector_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{v:.6f}" for v in vec) + "]"


def ingest_policy_document(
    *,
    filename: str | None,
    file_bytes: bytes,
    uploaded_by: str | None = None,
    engine: Engine | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    parsed = parse_document_bytes(
        filename,
        file_bytes,
        max_upload_mb=settings.max_upload_mb,
    )
    chunks = chunk_parsed_document(parsed)
    vectors, embedding_model = embed_texts([c.content for c in chunks])

    db_engine = engine or get_engine()
    document_id = str(uuid.uuid4())
    page_count = max(p.page_number for p in parsed.pages)

    try:
        with db_engine.begin() as conn:
            doc_row = conn.execute(
                text(
                    """
                    INSERT INTO policy_documents (
                        id, filename, file_size_bytes, page_count, chunk_count,
                        embedding_model, uploaded_by
                    )
                    VALUES (
                        CAST(:id AS UUID), :filename, :file_size_bytes, :page_count,
                        :chunk_count, :embedding_model, :uploaded_by
                    )
                    RETURNING id::text, filename, file_size_bytes, page_count, chunk_count,
                              embedding_model, uploaded_by, uploaded_at::text
                    """
                ),
                {
                    "id": document_id,
                    "filename": parsed.filename,
                    "file_size_bytes": parsed.file_size_bytes,
                    "page_count": page_count,
                    "chunk_count": len(chunks),
                    "embedding_model": embedding_model,
                    "uploaded_by": uploaded_by,
                },
            ).mappings().one()

            for idx, chunk in enumerate(chunks):
                conn.execute(
                    text(
                        """
                        INSERT INTO policy_chunks (
                            id, document_id, filename, page_number, chunk_index,
                            content, embedding, metadata
                        )
                        VALUES (
                            CAST(:id AS UUID), CAST(:document_id AS UUID), :filename,
                            :page_number, :chunk_index, :content,
                            CAST(:embedding AS vector), CAST(:metadata AS JSONB)
                        )
                        """
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "document_id": document_id,
                        "filename": chunk.filename,
                        "page_number": chunk.page_number,
                        "chunk_index": chunk.chunk_index,
                        "content": chunk.content,
                        "embedding": _format_pgvector_literal(vectors[idx]),
                        "metadata": json.dumps(chunk.metadata),
                    },
                )
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            502,
            f"Failed to persist policy embeddings in PostgreSQL pgvector: {exc}",
            code="PGVECTOR_PERSIST_ERROR",
            retryable=True,
        ) from exc

    return {
        "document": dict(doc_row),
        "chunks_indexed": len(chunks),
    }


def list_policy_documents(engine: Engine | None = None) -> list[dict[str, Any]]:
    db_engine = engine or get_engine()
    try:
        with db_engine.connect() as conn:
            rows = conn.execute(
                text(
                    """
                    SELECT id::text, filename, file_size_bytes, page_count, chunk_count,
                           embedding_model, uploaded_by, uploaded_at::text
                    FROM policy_documents
                    ORDER BY uploaded_at DESC
                    """
                )
            ).mappings().all()
            return [dict(r) for r in rows]
    except Exception as exc:
        raise ApiError(
            502,
            f"Unable to read policy documents from PostgreSQL: {exc}",
            code="DATABASE_READ_ERROR",
            retryable=True,
        ) from exc


def delete_policy_document(document_id: str, engine: Engine | None = None) -> bool:
    db_engine = engine or get_engine()
    try:
        with db_engine.begin() as conn:
            deleted = conn.execute(
                text("DELETE FROM policy_documents WHERE id = CAST(:id AS UUID) RETURNING id::text"),
                {"id": document_id},
            ).fetchone()
            return deleted is not None
    except Exception as exc:
        raise ApiError(
            502,
            f"Unable to delete policy document: {exc}",
            code="DATABASE_DELETE_ERROR",
            retryable=True,
        ) from exc
