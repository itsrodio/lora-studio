"""Pure ASGI middleware and helpers for optional Headless API Bearer token authentication."""

from __future__ import annotations

import hmac
import json
import os
from urllib.parse import parse_qs

from starlette.types import ASGIApp, Message, Receive, Scope, Send

API_TOKEN_ENV_VAR = "LORA_STUDIO_API_TOKEN"
_PUBLIC_API_PATHS = frozenset({"/api/health"})


def get_configured_api_token() -> str | None:
    """Return the configured headless API token, or None when auth is disabled."""
    raw = os.environ.get(API_TOKEN_ENV_VAR, "").strip()
    return raw or None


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
    """Protect /api/* HTTP and WebSocket routes when LORA_STUDIO_API_TOKEN is set.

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
    "extract_bearer_token",
    "get_configured_api_token",
    "is_api_token_valid",
]
