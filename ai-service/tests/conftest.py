from __future__ import annotations

import pytest

from app.config import get_settings
from app.services.rate_limit import reset_rate_limits


@pytest.fixture(autouse=True)
def _hermetic_ai_settings(monkeypatch):
    """Keep the suite independent of a developer's .env / shell env.

    Auth defaults off and the rate limit is effectively disabled unless a
    test explicitly enables them (and clears the settings cache).
    """
    monkeypatch.setenv("AI_AUTH_REQUIRED", "false")
    monkeypatch.setenv("AI_RATE_LIMIT_PER_MINUTE", "100000")
    get_settings.cache_clear()
    reset_rate_limits()
    yield
    get_settings.cache_clear()
    reset_rate_limits()
