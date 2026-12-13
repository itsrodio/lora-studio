from __future__ import annotations

import os
from datetime import UTC, datetime

from backend.db import get_conn
from backend.system.schemas import AppSettingsResponse, AppSettingsUpdate

_KEY_HF_TOKEN = "hf_token"
_KEY_HF_OFFLINE_FIRST = "hf_offline_first"
_KEY_HF_DISABLE_HUB_KERNELS = "hf_disable_hub_kernels"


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

    return AppSettingsResponse(
        hf_token_configured=token_configured,
        hf_token_source=token_source,
        hf_token_preview=token_preview,
        hf_offline_first=_parse_bool(raw.get(_KEY_HF_OFFLINE_FIRST), default=True),
        hf_disable_hub_kernels=_parse_bool(raw.get(_KEY_HF_DISABLE_HUB_KERNELS), default=True),
    )


def update_app_settings(patch: AppSettingsUpdate) -> AppSettingsResponse:
    if patch.clear_hf_token:
        _delete_setting(_KEY_HF_TOKEN)
    elif patch.hf_token is not None:
        cleaned = patch.hf_token.strip()
        if cleaned:
            _upsert_setting(_KEY_HF_TOKEN, cleaned)
        else:
            _delete_setting(_KEY_HF_TOKEN)

    if patch.hf_offline_first is not None:
        _upsert_setting(_KEY_HF_OFFLINE_FIRST, "1" if patch.hf_offline_first else "0")

    if patch.hf_disable_hub_kernels is not None:
        _upsert_setting(_KEY_HF_DISABLE_HUB_KERNELS, "1" if patch.hf_disable_hub_kernels else "0")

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

    return env
