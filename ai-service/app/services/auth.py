"""HS256 JWT verification for tokens issued by the Node backend.

The Node service signs tokens with jsonwebtoken (HS256, shared JWT_SECRET)
and payload claims {sub, email, fullName, role, isGuest?, iat, exp} where
role is one of recruiter / employee / candidate (guest tokens carry the
same role claim). Verification here uses only the standard library
(hmac/hashlib/base64/json) so no new dependency is needed.

Auth is enforced only when AI_AUTH_REQUIRED=true. It defaults to False for
local development and tests; production must enable it (the /health
endpoint reports auth_required so the setting is visible at runtime).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import time
from dataclasses import dataclass
from typing import Any

from fastapi import Request

from app.config import get_settings
from app.errors import ApiError

logger = logging.getLogger(__name__)

VALID_ROLES = frozenset({"recruiter", "employee", "candidate"})
ALL_ROLES = ("candidate", "recruiter", "employee")


@dataclass(frozen=True)
class AuthPrincipal:
    subject: str
    email: str | None
    full_name: str | None
    role: str
    is_guest: bool = False


def _unauthorized(message: str, code: str = "UNAUTHORIZED") -> ApiError:
    return ApiError(401, message, code=code, retryable=False)


def _b64url_decode(segment: str) -> bytes:
    # Reject characters outside the base64url alphabet instead of letting
    # the decoder silently ignore them.
    if not segment or any(c not in _B64URL_ALPHABET for c in segment):
        raise ValueError("invalid base64url segment")
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


_B64URL_ALPHABET = frozenset(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
)


def verify_hs256_token(token: str, secret: str, *, now: float | None = None) -> dict[str, Any]:
    """Verify an HS256 JWT and return its payload. Raises ApiError(401)."""
    parts = token.split(".")
    if len(parts) != 3:
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    header_segment, payload_segment, signature_segment = parts
    try:
        header = json.loads(_b64url_decode(header_segment))
        payload = json.loads(_b64url_decode(payload_segment))
        signature = _b64url_decode(signature_segment)
    except (ValueError, UnicodeDecodeError):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN") from None
    if not isinstance(header, dict) or not isinstance(payload, dict):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    # Pin the algorithm: never honour alg=none or asymmetric confusion.
    if header.get("alg") != "HS256":
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")

    signing_input = f"{header_segment}.{payload_segment}".encode("ascii")
    expected = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    if not hmac.compare_digest(expected, signature):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")

    current = time.time() if now is None else now
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or isinstance(exp, bool):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    if current >= float(exp):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    nbf = payload.get("nbf")
    if isinstance(nbf, (int, float)) and not isinstance(nbf, bool) and current < float(nbf):
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    return payload


def authenticate_request(request: Request) -> AuthPrincipal:
    """Verify the Bearer token on a request. Raises ApiError 401/503."""
    settings = get_settings()
    secret = (settings.jwt_secret or "").strip()
    if not secret:
        # Auth was explicitly required but no shared secret is configured:
        # fail closed and say so, rather than accepting every token.
        logger.error("AI_AUTH_REQUIRED=true but JWT_SECRET is not configured")
        raise ApiError(
            503,
            "AI service authentication is not configured (JWT_SECRET missing).",
            code="AUTH_NOT_CONFIGURED",
            retryable=False,
        )
    auth_header = request.headers.get("authorization") or ""
    scheme, _, token = auth_header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise _unauthorized("Authentication token missing or malformed")
    payload = verify_hs256_token(token.strip(), secret)
    role = payload.get("role")
    subject = payload.get("sub")
    if role not in VALID_ROLES or not isinstance(subject, str) or not subject:
        raise _unauthorized("Invalid or expired authentication token", "INVALID_TOKEN")
    email = payload.get("email")
    full_name = payload.get("fullName")
    return AuthPrincipal(
        subject=subject,
        email=email if isinstance(email, str) else None,
        full_name=full_name if isinstance(full_name, str) else None,
        role=role,
        is_guest=bool(payload.get("isGuest")),
    )


def require_roles(*allowed_roles: str):
    """FastAPI dependency factory enforcing role membership.

    No-op (returns None) when AI_AUTH_REQUIRED is false, so local/test/demo
    flows keep working without a token.
    """
    allowed = frozenset(allowed_roles)

    def dependency(request: Request) -> AuthPrincipal | None:
        if not get_settings().ai_auth_required:
            return None
        principal = authenticate_request(request)
        if principal.role not in allowed:
            raise ApiError(
                403,
                f"Access restricted to: {', '.join(sorted(allowed))}",
                code="FORBIDDEN_ROLE",
                retryable=False,
            )
        return principal

    return dependency
