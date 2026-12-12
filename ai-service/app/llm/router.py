from __future__ import annotations

import logging
from typing import Any, TypeVar

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel

from app.config import get_settings
from app.errors import ApiError

logger = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)

_PLACEHOLDER_PREFIXES = ("sk-your-", "your-", "replace-")


def _is_configured_key(key: str | None) -> bool:
    if not key:
        return False
    cleaned = key.strip()
    if not cleaned:
        return False
    return not cleaned.lower().startswith(_PLACEHOLDER_PREFIXES)


def _is_timeout_error(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return "timeout" in name or "timed out" in msg or "504" in msg


def build_openai_chat_model() -> Any | None:
    settings = get_settings()
    if not _is_configured_key(settings.openai_api_key):
        return None
    from langchain_openai import ChatOpenAI

    return ChatOpenAI(
        model=settings.openai_model,
        api_key=settings.openai_api_key,
        temperature=0,
        timeout=settings.llm_timeout_seconds,
        max_retries=settings.max_retries,
    )


def build_gemini_chat_model() -> Any | None:
    settings = get_settings()
    if not _is_configured_key(settings.gemini_api_key):
        return None
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(
        model=settings.gemini_model,
        google_api_key=settings.gemini_api_key,
        temperature=0,
        timeout=settings.llm_timeout_seconds,
        max_retries=settings.max_retries,
    )


def invoke_structured(
    schema: type[T],
    system_prompt: str,
    user_prompt: str,
) -> tuple[T | None, str]:
    """Invoke primary OpenAI LLM with Pydantic v2 structured output, silently falling back to Gemini.

    Returns (parsed_model, provider_label).
    If no keys are configured and DEMO_MODE=true, returns (None, "heuristic-demo").
    Raises ApiError(502/504) if configured providers fail.
    """
    settings = get_settings()
    prompt = ChatPromptTemplate.from_messages([("system", "{system_msg}"), ("human", "{user_msg}")])
    inputs = {"system_msg": system_prompt, "user_msg": user_prompt}

    primary = build_openai_chat_model()
    fallback = build_gemini_chat_model()

    if primary is None and fallback is None:
        if settings.demo_mode:
            return None, "heuristic-demo"
        raise ApiError(
            502,
            "No LLM API keys configured. Set OPENAI_API_KEY or GEMINI_API_KEY (or enable DEMO_MODE=true for offline testing).",
            code="LLM_NOT_CONFIGURED",
            retryable=False,
        )

    last_exc: Exception | None = None

    if primary is not None:
        try:
            chain = prompt | primary.with_structured_output(schema)
            result = chain.invoke(inputs)
            if result is not None:
                return result, f"openai:{settings.openai_model}"
            last_exc = ValueError("Primary OpenAI LLM returned empty structured output")
        except Exception as exc:
            last_exc = exc
            logger.warning(
                "Primary OpenAI call failed (%s: %s). Checking Gemini fallback.",
                type(exc).__name__,
                exc,
            )

    if fallback is not None:
        try:
            chain = prompt | fallback.with_structured_output(schema)
            result = chain.invoke(inputs)
            if result is not None:
                provider_tag = (
                    f"gemini-fallback:{settings.gemini_model}"
                    if primary is not None
                    else f"gemini:{settings.gemini_model}"
                )
                return result, provider_tag
            last_exc = ValueError("Fallback Gemini LLM returned empty structured output")
        except Exception as exc:
            last_exc = exc
            logger.error("Fallback Gemini call failed (%s: %s).", type(exc).__name__, exc)

    if settings.demo_mode:
        return None, "heuristic-demo"

    assert last_exc is not None
    if _is_timeout_error(last_exc):
        raise ApiError(
            504,
            f"Upstream LLM timed out after retries: {last_exc}",
            code="LLM_TIMEOUT",
            retryable=True,
        ) from last_exc
    raise ApiError(
        502,
        f"Upstream LLM provider error: {type(last_exc).__name__}: {last_exc}",
        code="LLM_UPSTREAM_ERROR",
        retryable=True,
    ) from last_exc


def invoke_chat_text(system_prompt: str, user_prompt: str) -> tuple[str | None, str]:
    """Modern LCEL text generation (prompt | llm | StrOutputParser) with OpenAI -> Gemini silent fallback."""
    settings = get_settings()
    prompt = ChatPromptTemplate.from_messages([("system", "{system_msg}"), ("human", "{user_msg}")])
    inputs = {"system_msg": system_prompt, "user_msg": user_prompt}
    parser = StrOutputParser()

    primary = build_openai_chat_model()
    fallback = build_gemini_chat_model()

    if primary is None and fallback is None:
        if settings.demo_mode:
            return None, "heuristic-demo"
        raise ApiError(
            502,
            "No LLM API keys configured for RAG response synthesis. Set OPENAI_API_KEY or GEMINI_API_KEY.",
            code="LLM_NOT_CONFIGURED",
            retryable=False,
        )

    last_exc: Exception | None = None

    if primary is not None:
        try:
            text = (prompt | primary | parser).invoke(inputs)
            if text and text.strip():
                return text.strip(), f"openai:{settings.openai_model}"
            last_exc = ValueError("Primary OpenAI LLM returned empty response")
        except Exception as exc:
            last_exc = exc
            logger.warning(
                "Primary OpenAI chat call failed (%s: %s). Falling back to Gemini.",
                type(exc).__name__,
                exc,
            )

    if fallback is not None:
        try:
            text = (prompt | fallback | parser).invoke(inputs)
            if text and text.strip():
                provider_tag = (
                    f"gemini-fallback:{settings.gemini_model}"
                    if primary is not None
                    else f"gemini:{settings.gemini_model}"
                )
                return text.strip(), provider_tag
            last_exc = ValueError("Fallback Gemini LLM returned empty response")
        except Exception as exc:
            last_exc = exc
            logger.error("Fallback Gemini chat call failed (%s: %s).", type(exc).__name__, exc)

    if settings.demo_mode:
        return None, "heuristic-demo"

    assert last_exc is not None
    if _is_timeout_error(last_exc):
        raise ApiError(
            504,
            f"Upstream LLM timed out after retries: {last_exc}",
            code="LLM_TIMEOUT",
            retryable=True,
        ) from last_exc
    raise ApiError(
        502,
        f"Upstream LLM provider error: {type(last_exc).__name__}: {last_exc}",
        code="LLM_UPSTREAM_ERROR",
        retryable=True,
    ) from last_exc
