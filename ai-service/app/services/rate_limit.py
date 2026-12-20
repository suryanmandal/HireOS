"""In-memory sliding-window rate limiting for AI endpoints.

Keyed by client IP + route template (so RAG queries cannot starve ATS
screening and vice versa). The limit comes from AI_RATE_LIMIT_PER_MINUTE
(default 120); values <= 0 disable limiting, which tests can also use.

Limitations: state is per-process (each replica limits independently and
counters reset on restart), and the client IP trusts the first
X-Forwarded-For entry when present, which is only safe behind a proxy
that sets/overwrites that header.
"""

from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import Request

from app.config import get_settings
from app.errors import ApiError

WINDOW_SECONDS = 60.0

_lock = threading.Lock()
_hits: dict[tuple[str, str], deque[float]] = {}


def reset_rate_limits() -> None:
    """Clear all counters (test fixture / operational reset)."""
    with _lock:
        _hits.clear()


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for") or ""
    first = forwarded.split(",", 1)[0].strip()
    if first:
        return first
    return request.client.host if request.client else "unknown"


def _route_key(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    return f"{request.method} {path}"


def check_rate_limit(request: Request) -> None:
    """FastAPI dependency: raise 429 once the per-minute budget is spent."""
    limit = get_settings().ai_rate_limit_per_minute
    if limit <= 0:
        return
    key = (_client_ip(request), _route_key(request))
    now = time.monotonic()
    cutoff = now - WINDOW_SECONDS
    with _lock:
        bucket = _hits.setdefault(key, deque())
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            raise ApiError(
                429,
                "Too many requests to the AI service. Please retry shortly.",
                code="RATE_LIMITED",
                retryable=True,
            )
        bucket.append(now)
        # Opportunistically drop stale keys so the dict cannot grow forever
        # under IP churn.
        if len(_hits) > 4096:
            stale = [k for k, v in _hits.items() if not v or v[-1] <= cutoff]
            for stale_key in stale:
                del _hits[stale_key]
