from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime

from backend.db import get_conn
from backend.system.schemas import (
    DEFAULT_MODEL_REGISTRY_URL,
    AppSettingsResponse,
    AppSettingsUpdate,
    HfTokenRevealResponse,
    HfTokenValidationResponse,
)

_KEY_HF_TOKEN = "hf_token"
_KEY_HF_OFFLINE_FIRST = "hf_offline_first"
_KEY_HF_DISABLE_HUB_KERNELS = "hf_disable_hub_kernels"
_KEY_HIDE_UNSUPPORTED_OPTIONS = "hide_unsupported_options"
_KEY_MODEL_REGISTRY_URL = "model_registry_url"
_KEY_MODEL_REGISTRY_SYNC_ENABLED = "model_registry_sync_enabled"
_HF_TOKEN_PATTERN = re.compile(r"^hf_[A-Za-z0-9_-]{7,}$")
_HF_WHOAMI_URL = "https://huggingface.co/api/whoami-v2"


def validate_registry_url(url: str) -> str:
    """Validate a model registry URL, allowing only https:// (or localhost http:// for dev/test)."""
    cleaned = url.strip()
    if not cleaned:
        return DEFAULT_MODEL_REGISTRY_URL
    parsed = urllib.parse.urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if scheme == "https" and host:
        return cleaned
    if scheme == "http" and host in {"localhost", "127.0.0.1", "::1"}:
        return cleaned
    if scheme not in {"https", "http"}:
        raise ValueError("Registry URL must use https:// (or http://localhost for local testing).")
    if not host:
        raise ValueError("Registry URL must include a valid host.")
    raise ValueError("Registry URL must use https:// (or http://localhost for local testing).")


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _mask_token(token: str) -> str:
    trimmed = token.strip()
    if len(trimmed) <= 8:
        return "*" * len(trimmed)
    return f"{trimmed[:4]}…{trimmed[-4:]}"


def _read_raw_settings() -> dict[str, str]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    return {str(row["key"]): str(row["value"]) for row in rows}


def _upsert_setting(key: str, value: str) -> None:
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            (key, value, now),
        )


def _delete_setting(key: str) -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))


def get_app_settings() -> AppSettingsResponse:
    raw = _read_raw_settings()
    stored_token = raw.get(_KEY_HF_TOKEN, "").strip()
    env_token = (
        os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    ).strip()

    if stored_token:
        token_configured = True
        token_source = "settings"
        token_preview = _mask_token(stored_token)
    elif env_token:
        token_configured = True
        token_source = "env"
        token_preview = _mask_token(env_token)
    else:
        token_configured = False
        token_source = "none"
        token_preview = None

    stored_registry_url = raw.get(_KEY_MODEL_REGISTRY_URL, "").strip()
    return AppSettingsResponse(
        hf_token_configured=token_configured,
        hf_token_source=token_source,
        hf_token_preview=token_preview,
        hf_offline_first=_parse_bool(raw.get(_KEY_HF_OFFLINE_FIRST), default=True),
        hf_disable_hub_kernels=_parse_bool(raw.get(_KEY_HF_DISABLE_HUB_KERNELS), default=True),
        hide_unsupported_options=_parse_bool(raw.get(_KEY_HIDE_UNSUPPORTED_OPTIONS), default=True),
        model_registry_url=stored_registry_url or DEFAULT_MODEL_REGISTRY_URL,
        model_registry_sync_enabled=_parse_bool(
            raw.get(_KEY_MODEL_REGISTRY_SYNC_ENABLED), default=True
        ),
    )


def reveal_hf_token() -> HfTokenRevealResponse:
    raw = _read_raw_settings()
    stored_token = raw.get(_KEY_HF_TOKEN, "").strip()
    if stored_token:
        return HfTokenRevealResponse(hf_token=stored_token, hf_token_source="settings")

    env_token = (
        os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    ).strip()
    if env_token:
        return HfTokenRevealResponse(hf_token=env_token, hf_token_source="env")

    return HfTokenRevealResponse(hf_token=None, hf_token_source="none")


def validate_hf_token_format(token: str) -> str | None:
    """Return a human-readable validation error if the token format is invalid, else None."""
    trimmed = token.strip()
    if not trimmed:
        return "Token cannot be empty."
    if any(ch.isspace() for ch in trimmed):
        return "Token cannot contain spaces."
    if not trimmed.startswith("hf_"):
        return 'Hugging Face tokens must start with "hf_".'
    if len(trimmed) < 10:
        return "Token is too short."
    if not _HF_TOKEN_PATTERN.match(trimmed):
        return "Token contains invalid characters."
    return None


def validate_hf_token(token: str | None = None) -> HfTokenValidationResponse:
    """Validate token syntax and verify it against the Hugging Face whoami-v2 API."""
    if token is None:
        revealed = reveal_hf_token()
        candidate = (revealed.hf_token or "").strip()
        if not candidate:
            return HfTokenValidationResponse(
                valid=False,
                status="missing",
                message="No Hugging Face token is configured.",
            )
    else:
        candidate = token.strip()

    format_error = validate_hf_token_format(candidate)
    if format_error is not None:
        return HfTokenValidationResponse(
            valid=False,
            status="invalid_format",
            message=format_error,
        )

    req = urllib.request.Request(
        _HF_WHOAMI_URL,
        headers={
            "Authorization": f"Bearer {candidate}",
            "Accept": "application/json",
            "User-Agent": "LoRA-Studio",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=6.0) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            return HfTokenValidationResponse(
                valid=False,
                status="unauthorized",
                message="Hugging Face rejected this token (invalid or revoked).",
            )
        if exc.code == 403:
            return HfTokenValidationResponse(
                valid=False,
                status="forbidden",
                message="Token lacks permission to authenticate with Hugging Face.",
            )
        return HfTokenValidationResponse(
            valid=False,
            status="network_error",
            message=f"Hugging Face returned HTTP {exc.code} while verifying the token.",
        )
    except urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError:
        return HfTokenValidationResponse(
            valid=False,
            status="network_error",
            message="Could not reach Hugging Face to verify the token.",
        )

    username = payload.get("name") if isinstance(payload, dict) else None
    auth_info = payload.get("auth") if isinstance(payload, dict) else None
    token_type = auth_info.get("type") if isinstance(auth_info, dict) else None
    return HfTokenValidationResponse(
        valid=True,
        status="valid",
        message=f"Verified as {username}."
        if isinstance(username, str) and username
        else "Valid token.",
        username=username if isinstance(username, str) else None,
        token_type=token_type if isinstance(token_type, str) else None,
    )


def update_app_settings(patch: AppSettingsUpdate) -> AppSettingsResponse:
    if patch.clear_hf_token:
        _delete_setting(_KEY_HF_TOKEN)
    elif patch.hf_token is not None:
        cleaned = patch.hf_token.strip()
        if cleaned:
            format_error = validate_hf_token_format(cleaned)
            if format_error is not None:
                raise ValueError(format_error)
            _upsert_setting(_KEY_HF_TOKEN, cleaned)
        else:
            _delete_setting(_KEY_HF_TOKEN)

    if patch.hf_offline_first is not None:
        _upsert_setting(_KEY_HF_OFFLINE_FIRST, "1" if patch.hf_offline_first else "0")

    if patch.hf_disable_hub_kernels is not None:
        _upsert_setting(_KEY_HF_DISABLE_HUB_KERNELS, "1" if patch.hf_disable_hub_kernels else "0")

    if patch.hide_unsupported_options is not None:
        _upsert_setting(
            _KEY_HIDE_UNSUPPORTED_OPTIONS, "1" if patch.hide_unsupported_options else "0"
        )

    if patch.model_registry_url is not None:
        cleaned_url = validate_registry_url(patch.model_registry_url)
        if cleaned_url == DEFAULT_MODEL_REGISTRY_URL:
            _delete_setting(_KEY_MODEL_REGISTRY_URL)
        else:
            _upsert_setting(_KEY_MODEL_REGISTRY_URL, cleaned_url)

    if patch.model_registry_sync_enabled is not None:
        _upsert_setting(
            _KEY_MODEL_REGISTRY_SYNC_ENABLED,
            "1" if patch.model_registry_sync_enabled else "0",
        )

    return get_app_settings()


def build_hf_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    """Build subprocess environment with Hugging Face token and network-hygiene flags."""
    env = dict(os.environ if base_env is None else base_env)
    raw = _read_raw_settings()

    env.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

    disable_hub_kernels = _parse_bool(raw.get(_KEY_HF_DISABLE_HUB_KERNELS), default=True)
    if disable_hub_kernels:
        env["USE_HUB_KERNELS"] = "0"
    else:
        env.pop("USE_HUB_KERNELS", None)

    stored_token = raw.get(_KEY_HF_TOKEN, "").strip()
    if stored_token:
        env["HF_TOKEN"] = stored_token
        env["HUGGING_FACE_HUB_TOKEN"] = stored_token

    managed_models_dir = raw.get("managed_models_dir", "").strip()
    if managed_models_dir:
        env["HF_HOME"] = managed_models_dir
        # Ensure an inherited HUGGINGFACE_HUB_CACHE does not override managed HF_HOME
        env.pop("HUGGINGFACE_HUB_CACHE", None)

    return env
