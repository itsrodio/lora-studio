"""Pure ASGI middleware and DB/env helpers for Headless API Bearer token authentication."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from http.cookies import CookieError, SimpleCookie
from typing import Literal
from urllib.parse import parse_qs, urlsplit

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.config import get_data_dir

API_TOKEN_ENV_VAR = "LORA_STUDIO_API_TOKEN"
SESSION_COOKIE_NAME = "lora_studio_session"
_SESSION_COOKIE_DOMAIN_SEP = b"lora-studio-session-v1"
_KEY_HOST_API_TOKEN = "host_api_token"
_PUBLIC_API_PATHS = frozenset({"/api/health", "/api/auth/session"})
_SAFE_HTTP_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_db_token_cache: tuple[str, str | None] | None = None

ApiTokenSource = Literal["env", "settings", "none"]


def invalidate_host_api_token_cache() -> None:
    """Clear the cached DB host API token (called after generate/rotate/revoke or in tests)."""
    global _db_token_cache
    _db_token_cache = None


def _read_db_host_token() -> str | None:
    global _db_token_cache
    data_key = str(get_data_dir())
    if _db_token_cache is not None and _db_token_cache[0] == data_key:
        return _db_token_cache[1]

    from backend.db import get_conn

    token: str | None = None
    try:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT value FROM app_settings WHERE key = ?",
                (_KEY_HOST_API_TOKEN,),
            ).fetchone()
        if row and row["value"]:
            token = str(row["value"]).strip() or None
    except sqlite3.OperationalError:
        return None

    _db_token_cache = (data_key, token)
    return token


def get_api_token_with_source() -> tuple[str | None, ApiTokenSource]:
    """Return `(token, source)` checking `LORA_STUDIO_API_TOKEN` first, then `app_settings`."""
    env_raw = os.environ.get(API_TOKEN_ENV_VAR, "").strip()
    if env_raw:
        return env_raw, "env"
    db_token = _read_db_host_token()
    if db_token:
        return db_token, "settings"
    return None, "none"


def get_configured_api_token() -> str | None:
    """Return the active headless API token, or None when auth is disabled."""
    return get_api_token_with_source()[0]


def generate_host_api_token() -> str:
    """Generate and persist a new DB-backed host API access key (`lsr_...`)."""
    if os.environ.get(API_TOKEN_ENV_VAR, "").strip():
        raise RuntimeError(
            f"Host API token is pinned via {API_TOKEN_ENV_VAR}; unset it to manage keys in UI."
        )
    from backend.system.settings import _upsert_setting

    new_token = f"lsr_{secrets.token_urlsafe(24)}"
    _upsert_setting(_KEY_HOST_API_TOKEN, new_token)
    invalidate_host_api_token_cache()
    return new_token


def revoke_host_api_token() -> None:
    """Remove the DB-backed host API access key (reverts server auth to open)."""
    if os.environ.get(API_TOKEN_ENV_VAR, "").strip():
        raise RuntimeError(
            f"Host API token is pinned via {API_TOKEN_ENV_VAR}; unset it to revoke in UI."
        )
    from backend.system.settings import _delete_setting

    _delete_setting(_KEY_HOST_API_TOKEN)
    invalidate_host_api_token_cache()


def extract_bearer_token(auth_header: str | None) -> str | None:
    """Extract token from an HTTP Authorization: Bearer <token> header."""
    if not auth_header:
        return None
    parts = auth_header.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def is_api_token_valid(candidate: str | None) -> bool:
    """Timing-safe comparison against the configured API token."""
    expected = get_configured_api_token()
    if expected is None:
        return True
    if not candidate:
        return False
    return hmac.compare_digest(candidate.strip(), expected)


def compute_session_cookie_value(token: str) -> str:
    """Derive a stateless HMAC-SHA256 session cookie token bound to the active API key."""
    return hmac.new(token.encode("utf-8"), _SESSION_COOKIE_DOMAIN_SEP, hashlib.sha256).hexdigest()


def extract_session_cookie(cookie_header: str | None) -> str | None:
    """Extract the LoRA Studio session cookie value from a raw Cookie header."""
    if not cookie_header:
        return None
    try:
        jar: SimpleCookie = SimpleCookie()
        jar.load(cookie_header)
        morsel = jar.get(SESSION_COOKIE_NAME)
        if morsel is not None:
            val = morsel.value.strip()
            return val or None
    except CookieError:
        pass

    prefix = f"{SESSION_COOKIE_NAME}="
    for part in cookie_header.split(";"):
        trimmed = part.strip()
        if trimmed.startswith(prefix):
            val = trimmed[len(prefix) :].strip().strip('"')
            return val or None
    return None


def is_session_cookie_valid(candidate: str | None) -> bool:
    """Timing-safe comparison of a session cookie against the active API token's HMAC."""
    expected = get_configured_api_token()
    if expected is None:
        return True
    if not candidate:
        return False
    return hmac.compare_digest(candidate.strip(), compute_session_cookie_value(expected))


def is_request_secure(scheme: str, x_forwarded_proto: str | None) -> bool:
    """Return True when the request arrived over HTTPS directly or via reverse proxy."""
    if scheme.strip().lower() == "https":
        return True
    if x_forwarded_proto:
        first_proto = x_forwarded_proto.split(",", 1)[0].strip().lower()
        return first_proto == "https"
    return False


def _strip_default_port(netloc: str, scheme: str) -> str:
    lower = netloc.strip().lower()
    if scheme == "https" and lower.endswith(":443"):
        return lower[:-4]
    if scheme == "http" and lower.endswith(":80"):
        return lower[:-3]
    return lower


def _is_same_origin_cookie_request(scope: Scope) -> bool:
    """Block cross-origin state-changing cookie requests (CSRF protection)."""
    origin = _header_value(scope, b"origin")
    if origin:
        parsed = urlsplit(origin.strip())
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https"} or not parsed.netloc:
            return False
        origin_host = _strip_default_port(parsed.netloc, scheme)
        candidates: list[str] = []
        raw_host = _header_value(scope, b"host")
        if raw_host and raw_host.strip():
            candidates.append(raw_host.strip())
        raw_xfh = _header_value(scope, b"x-forwarded-host")
        if raw_xfh:
            first_xfh = raw_xfh.split(",", 1)[0].strip()
            if first_xfh:
                candidates.append(first_xfh)
        return any(_strip_default_port(h, scheme) == origin_host for h in candidates)

    sec_fetch_site = (_header_value(scope, b"sec-fetch-site") or "").strip().lower()
    return not sec_fetch_site or sec_fetch_site in {"same-origin", "none"}


def _header_value(scope: Scope, name: bytes) -> str | None:
    target = name.lower()
    for key, value in scope.get("headers") or ():
        if key.lower() == target:
            return value.decode("latin-1")
    return None


async def _reject_unauthenticated(scope_type: str, send: Send) -> None:
    if scope_type == "websocket":
        await send({"type": "websocket.close", "code": 4401})
        return
    body = json.dumps({"detail": "Invalid or missing API token."}).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": 401,
            "headers": [
                (b"content-type", b"application/json"),
                (b"www-authenticate", b"Bearer"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


class ApiTokenAuthMiddleware:
    """Protect /api/* HTTP and WebSocket routes when an API token is active.

    Implemented as a pure ASGI middleware so SSE streams are never buffered.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        scope_type = scope.get("type")
        if scope_type not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return

        if get_configured_api_token() is None:
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path") or "")
        if not path.startswith("/api/") or path in _PUBLIC_API_PATHS:
            await self.app(scope, receive, send)
            return

        if scope_type == "http" and str(scope.get("method") or "").upper() == "OPTIONS":
            await self.app(scope, receive, send)
            return

        auth_header = _header_value(scope, b"authorization")
        if auth_header is not None:
            candidate = extract_bearer_token(auth_header)
            if is_api_token_valid(candidate):
                await self.app(scope, receive, send)
                return
            await _reject_unauthenticated(scope_type, send)
            return

        cookie_val = extract_session_cookie(_header_value(scope, b"cookie"))
        if cookie_val and is_session_cookie_valid(cookie_val):
            if scope_type == "websocket":
                await self.app(scope, receive, send)
                return
            method = str(scope.get("method") or "").upper()
            if method in _SAFE_HTTP_METHODS or _is_same_origin_cookie_request(scope):
                await self.app(scope, receive, send)
                return

        if scope_type == "websocket":
            raw_qs = bytes(scope.get("query_string") or b"").decode("utf-8", errors="ignore")
            params = parse_qs(raw_qs, keep_blank_values=False)
            tokens = params.get("token")
            ws_candidate = tokens[0] if tokens else None
            if is_api_token_valid(ws_candidate):
                await self.app(scope, receive, send)
                return

        await _reject_unauthenticated(scope_type, send)


async def _noop_receive() -> Message:  # pragma: no cover - typing anchor if needed
    return {"type": "http.request", "body": b"", "more_body": False}


__all__ = [
    "API_TOKEN_ENV_VAR",
    "SESSION_COOKIE_NAME",
    "ApiTokenAuthMiddleware",
    "ApiTokenSource",
    "compute_session_cookie_value",
    "extract_bearer_token",
    "extract_session_cookie",
    "generate_host_api_token",
    "get_api_token_with_source",
    "get_configured_api_token",
    "invalidate_host_api_token_cache",
    "is_api_token_valid",
    "is_request_secure",
    "is_session_cookie_valid",
    "revoke_host_api_token",
]
