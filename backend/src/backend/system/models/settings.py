from __future__ import annotations

import os
from datetime import UTC, datetime
from pathlib import Path

from backend.db import get_conn

_KEY_MANAGED_MODELS_DIR = "managed_models_dir"
_KEY_MODELS_AUTO_DISCOVERED = "models_auto_discovered_v2"


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _normalize_path(raw: str | Path) -> str:
    return str(Path(raw).expanduser().resolve())


def _read_setting(key: str) -> str | None:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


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


def get_managed_models_dir() -> str | None:
    raw = (_read_setting(_KEY_MANAGED_MODELS_DIR) or "").strip()
    return raw or None


def get_effective_hf_home() -> str:
    managed = get_managed_models_dir()
    if managed:
        return managed
    env_home = (os.environ.get("HF_HOME") or "").strip()
    if env_home:
        return _normalize_path(env_home)
    return str((Path.home() / ".cache" / "huggingface").resolve())
