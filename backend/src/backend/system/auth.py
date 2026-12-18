"""Pure ASGI middleware and DB/env helpers for Headless API Bearer token authentication."""

from __future__ import annotations

import hmac
import json
import os
import secrets
import sqlite3
from typing import Literal
from urllib.parse import parse_qs

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.config import get_data_dir

API_TOKEN_ENV_VAR = "LORA_STUDIO_API_TOKEN"
_KEY_HOST_API_TOKEN = "host_api_token"
_PUBLIC_API_PATHS = frozenset({"/api/health"})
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


def _header_value(scope: Scope, name: bytes) -> str | None:
    target = name.lower()
    for key, value in scope.get("headers") or ():
        if key.lower() == target:
            return value.decode("latin-1")
    return None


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
        candidate = extract_bearer_token(auth_header)

        if scope_type == "websocket":
            if not candidate:
                raw_qs = bytes(scope.get("query_string") or b"").decode("utf-8", errors="ignore")
                params = parse_qs(raw_qs, keep_blank_values=False)
                tokens = params.get("token")
                if tokens:
                    candidate = tokens[0]
            if not is_api_token_valid(candidate):
                await send({"type": "websocket.close", "code": 4401})
                return
            await self.app(scope, receive, send)
            return

        if not is_api_token_valid(candidate):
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
            return

        await self.app(scope, receive, send)


async def _noop_receive() -> Message:  # pragma: no cover - typing anchor if needed
    return {"type": "http.request", "body": b"", "more_body": False}


__all__ = [
    "API_TOKEN_ENV_VAR",
    "ApiTokenAuthMiddleware",
    "ApiTokenSource",
    "extract_bearer_token",
    "generate_host_api_token",
    "get_api_token_with_source",
    "get_configured_api_token",
    "invalidate_host_api_token_cache",
    "is_api_token_valid",
    "revoke_host_api_token",
]
