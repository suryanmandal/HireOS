from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", ROOT_DIR.parent / ".env"),
        extra="ignore",
    )

    database_url: str = "postgresql://hireos:hireos_dev_password@localhost:5432/hireos"

    openai_api_key: str | None = None
    openai_model: str = "gpt-4o-mini"
    openai_embedding_model: str = "text-embedding-3-small"

    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    gemini_embedding_model: str = "models/gemini-embedding-001"

    llm_timeout_seconds: int = 45
    max_retries: int = 2
    recursion_limit: int = 10
    demo_mode: bool = False

    # Shared HS256 secret with the Node backend (JWT_SECRET). Required when
    # ai_auth_required is on; never give it a baked-in default.
    jwt_secret: str | None = None
    # Default False so local dev / tests / guest demo work without tokens.
    # Production deployments must set AI_AUTH_REQUIRED=true (see /health,
    # which reports auth_required so a misconfigured deploy is visible).
    ai_auth_required: bool = False
    # Per client IP + route, sliding 60s window. <= 0 disables limiting.
    ai_rate_limit_per_minute: int = 120

    max_upload_mb: int = 10
    max_resume_chars: int = 18_000
    embedding_dim: int = 1536

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    @property
    def sqlalchemy_database_url(self) -> str:
        url = self.database_url
        if url.startswith("postgresql://"):
            return url.replace("postgresql://", "postgresql+psycopg://", 1)
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg://", 1)
        return url

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
