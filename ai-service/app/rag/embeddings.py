from __future__ import annotations

import hashlib
import logging
import math
import re
from typing import Sequence

from app.config import get_settings
from app.errors import ApiError
from app.llm.router import _is_configured_key, _is_timeout_error

logger = logging.getLogger(__name__)


def _deterministic_demo_embedding(text: str, dim: int = 1536) -> list[float]:
    """Deterministic unit-normalized feature hashing vector used ONLY when DEMO_MODE=true."""
    vec = [0.0] * dim
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    if not tokens:
        vec[0] = 1.0
        return vec
    for tok in tokens:
        digest = hashlib.sha256(tok.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def _embed_with_openai(texts: list[str]) -> tuple[list[list[float]], str] | None:
    settings = get_settings()
    if not _is_configured_key(settings.openai_api_key):
        return None
    from langchain_openai import OpenAIEmbeddings

    client = OpenAIEmbeddings(
        model=settings.openai_embedding_model,
        api_key=settings.openai_api_key,
        timeout=settings.llm_timeout_seconds,
        max_retries=settings.max_retries,
    )
    vectors = client.embed_documents(texts)
    return vectors, settings.openai_embedding_model


def _embed_with_gemini(texts: list[str]) -> tuple[list[list[float]], str] | None:
    settings = get_settings()
    if not _is_configured_key(settings.gemini_api_key):
        return None
    from google import genai
    from google.genai import types as genai_types

    client = genai.Client(api_key=settings.gemini_api_key)
    result = client.models.embed_content(
        model=settings.gemini_embedding_model,
        contents=texts,
        config=genai_types.EmbedContentConfig(output_dimensionality=settings.embedding_dim),
    )
    vectors = [list(emb.values) for emb in result.embeddings]
    return vectors, settings.gemini_embedding_model


def embed_texts(texts: Sequence[str]) -> tuple[list[list[float]], str]:
    """Generate 1536-dim embeddings via OpenAI primary with silent fallback to Gemini."""
    settings = get_settings()
    items = [t if t.strip() else " " for t in texts]
    last_exc: Exception | None = None

    has_openai = _is_configured_key(settings.openai_api_key)
    has_gemini = _is_configured_key(settings.gemini_api_key)

    if not has_openai and not has_gemini:
        if settings.demo_mode:
            return [_deterministic_demo_embedding(t, settings.embedding_dim) for t in items], "demo-hash-1536"
        raise ApiError(
            502,
            "No embedding API keys configured. Set OPENAI_API_KEY or GEMINI_API_KEY (or DEMO_MODE=true for offline previews).",
            code="EMBEDDING_NOT_CONFIGURED",
            retryable=False,
        )

    if has_openai:
        try:
            res = _embed_with_openai(items)
            if res is not None:
                return res
        except Exception as exc:
            last_exc = exc
            logger.warning("Primary OpenAI embedding failed (%s: %s). Falling back to Gemini.", type(exc).__name__, exc)

    if has_gemini:
        try:
            res = _embed_with_gemini(items)
            if res is not None:
                return res
        except Exception as exc:
            last_exc = exc
            logger.error("Fallback Gemini embedding failed (%s: %s).", type(exc).__name__, exc)

    if settings.demo_mode:
        return [_deterministic_demo_embedding(t, settings.embedding_dim) for t in items], "demo-hash-1536"

    assert last_exc is not None
    if _is_timeout_error(last_exc):
        raise ApiError(
            504,
            f"Embedding generation timed out: {last_exc}",
            code="EMBEDDING_TIMEOUT",
            retryable=True,
        ) from last_exc
    raise ApiError(
        502,
        f"Embedding provider failed: {type(last_exc).__name__}: {last_exc}",
        code="EMBEDDING_UPSTREAM_ERROR",
        retryable=True,
    ) from last_exc


def embed_query(question: str) -> tuple[list[float], str]:
    vectors, model_name = embed_texts([question])
    return vectors[0], model_name
