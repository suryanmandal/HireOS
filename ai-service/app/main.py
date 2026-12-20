from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.db import check_db_health, ensure_pgvector_schema
from app.errors import (
    ApiError,
    api_error_handler,
    unhandled_error_handler,
    validation_error_handler,
)
from app.routers import ats, rag

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("hireos.ai")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    if settings.ai_auth_required and not (settings.jwt_secret or "").strip():
        logger.error(
            "AI_AUTH_REQUIRED=true but JWT_SECRET is not configured; "
            "AI endpoints will fail closed with AUTH_NOT_CONFIGURED."
        )
    logger.info(
        "AI service auth_required=%s rate_limit_per_minute=%s",
        settings.ai_auth_required,
        settings.ai_rate_limit_per_minute,
    )
    try:
        ensure_pgvector_schema()
        logger.info("PostgreSQL pgvector schema verified.")
    except Exception as exc:
        logger.warning("Database initialization skipped/deferred: %s", exc)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="HireOS AI Service",
        version="1.0.0",
        description="LangGraph ATS Screening Engine & pgvector HR Policy RAG Copilot",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.add_exception_handler(ApiError, api_error_handler)  # type: ignore[arg-type]
    app.add_exception_handler(RequestValidationError, validation_error_handler)  # type: ignore[arg-type]
    app.add_exception_handler(Exception, unhandled_error_handler)

    app.include_router(ats.router)
    app.include_router(rag.router)

    @app.get("/health", tags=["meta"])
    def health() -> dict[str, object]:
        # Read settings fresh so the reported auth posture always matches
        # what the auth dependency will enforce.
        current = get_settings()
        return {
            "status": "ok",
            "service": "hireos-ai-service",
            "database": check_db_health(),
            "primary_llm": current.openai_model,
            "fallback_llm": current.gemini_model,
            "demo_mode": current.demo_mode,
            "auth_required": current.ai_auth_required,
            "rate_limit_per_minute": current.ai_rate_limit_per_minute,
        }

    return app


app = create_app()
