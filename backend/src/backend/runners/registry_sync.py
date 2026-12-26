from __future__ import annotations

import contextlib
import json
import logging
import os
import urllib.error
import urllib.request
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from backend.config import get_catalog_dir, get_custom_catalog_dir
from backend.runners.registry import (
    REMOTE_INDEX_FILENAME,
    REMOTE_META_FILENAME,
    SUPPORTED_CATALOG_SCHEMA_VERSION,
    _check_schema_version,
    _parse_models_payload,
    get_base_models,
    invalidate_base_models_cache,
    load_layered_catalog_stats,
)
from backend.runners.schemas import CatalogStatusResponse, CatalogSyncResponse
from backend.system.settings import get_app_settings, validate_registry_url

logger = logging.getLogger(__name__)

_MAX_REMOTE_INDEX_BYTES = 5 * 1024 * 1024


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.parent / f".{path.name}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        tmp_path.write_text(content, encoding="utf-8")
        os.replace(tmp_path, path)
    except OSError:
        with contextlib.suppress(OSError):
            tmp_path.unlink(missing_ok=True)
        raise


def _read_remote_meta() -> dict[str, Any]:
    meta_path = get_catalog_dir() / REMOTE_META_FILENAME
    if not meta_path.is_file():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except OSError, json.JSONDecodeError:
        return {}


def _write_remote_meta(meta: dict[str, Any]) -> None:
    meta_path = get_catalog_dir() / REMOTE_META_FILENAME
    _atomic_write_text(meta_path, json.dumps(meta, indent=2, ensure_ascii=False) + "\n")


def get_catalog_status() -> CatalogStatusResponse:
    """Return status and layer counts for the declarative model catalog."""
    settings = get_app_settings()
    stats = load_layered_catalog_stats()
    meta = _read_remote_meta()
    etag = meta.get("etag")
    last_synced_at = meta.get("last_synced_at")
    return CatalogStatusResponse(
        schema_version=SUPPORTED_CATALOG_SCHEMA_VERSION,
        registry_url=settings.model_registry_url,
        sync_enabled=settings.model_registry_sync_enabled,
        bundled_count=stats.bundled_count,
        remote_count=stats.remote_count,
        custom_count=stats.custom_count,
        total_count=stats.total_count,
        custom_dir=str(get_custom_catalog_dir()),
        etag=etag if isinstance(etag, str) and etag else None,
        last_synced_at=last_synced_at
        if isinstance(last_synced_at, str) and last_synced_at
        else None,
    )


def sync_remote_catalog(
    url_override: str | None = None,
    *,
    timeout: float = 10.0,
) -> CatalogSyncResponse:
    """Fetch and cache the remote model registry index with ETag and offline fallback."""
    settings = get_app_settings()
    if not settings.model_registry_sync_enabled and url_override is None:
        stats = load_layered_catalog_stats()
        meta = _read_remote_meta()
        return CatalogSyncResponse(
            status="disabled",
            message="Remote model catalog sync is disabled in settings.",
            registry_url=settings.model_registry_url,
            etag=meta.get("etag") if isinstance(meta.get("etag"), str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )

    target_url = validate_registry_url(
        url_override if url_override is not None else settings.model_registry_url
    )
    catalog_dir = get_catalog_dir()
    remote_index_path = catalog_dir / REMOTE_INDEX_FILENAME
    meta = _read_remote_meta()

    headers = {
        "Accept": "application/json",
        "User-Agent": "LoRA-Studio",
    }
    cached_etag = meta.get("etag")
    if (
        remote_index_path.is_file()
        and isinstance(cached_etag, str)
        and cached_etag
        and meta.get("url") == target_url
    ):
        headers["If-None-Match"] = cached_etag

    req = urllib.request.Request(target_url, headers=headers, method="GET")
    now = _now_iso()

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_bytes = resp.read(_MAX_REMOTE_INDEX_BYTES + 1)
            new_etag = resp.headers.get("ETag")
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            meta["last_synced_at"] = now
            meta["url"] = target_url
            with contextlib.suppress(OSError):
                _write_remote_meta(meta)
            stats = load_layered_catalog_stats()
            return CatalogSyncResponse(
                status="not_modified",
                message="Model catalog is already up to date.",
                registry_url=target_url,
                etag=cached_etag if isinstance(cached_etag, str) else None,
                synced_models=stats.remote_count,
                total_models=stats.total_count,
                last_synced_at=now,
            )
        logger.warning("Remote catalog sync failed (HTTP %d) for %s.", exc.code, target_url)
        stats = load_layered_catalog_stats()
        return CatalogSyncResponse(
            status="offline_fallback",
            message=(
                f"Could not sync remote catalog (HTTP {exc.code}); using cached/bundled models."
            ),
            registry_url=target_url,
            etag=cached_etag if isinstance(cached_etag, str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.warning("Remote catalog sync failed for %s: %s", target_url, exc)
        stats = load_layered_catalog_stats()
        return CatalogSyncResponse(
            status="offline_fallback",
            message="Remote catalog is unreachable; using cached/bundled models.",
            registry_url=target_url,
            etag=cached_etag if isinstance(cached_etag, str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )

    if len(raw_bytes) > _MAX_REMOTE_INDEX_BYTES:
        logger.warning("Remote catalog at %s exceeded max size of 5 MiB.", target_url)
        stats = load_layered_catalog_stats()
        return CatalogSyncResponse(
            status="offline_fallback",
            message="Remote catalog exceeded maximum allowed size; using cached/bundled models.",
            registry_url=target_url,
            etag=cached_etag if isinstance(cached_etag, str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )

    try:
        payload = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        logger.warning("Remote catalog at %s returned invalid JSON: %s", target_url, exc)
        stats = load_layered_catalog_stats()
        return CatalogSyncResponse(
            status="offline_fallback",
            message="Remote catalog returned invalid JSON; using cached/bundled models.",
            registry_url=target_url,
            etag=cached_etag if isinstance(cached_etag, str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )

    if isinstance(payload, dict) and not _check_schema_version(
        payload.get("schema_version"), target_url
    ):
        stats = load_layered_catalog_stats()
        return CatalogSyncResponse(
            status="offline_fallback",
            message=(
                "Remote catalog uses a newer schema version than this app supports; "
                "using cached/bundled models."
            ),
            registry_url=target_url,
            etag=cached_etag if isinstance(cached_etag, str) else None,
            total_models=stats.total_count,
            last_synced_at=(
                meta.get("last_synced_at") if isinstance(meta.get("last_synced_at"), str) else None
            ),
        )

    valid_models, skipped = _parse_models_payload(payload, target_url)
    _atomic_write_text(remote_index_path, json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    _write_remote_meta(
        {
            "url": target_url,
            "etag": new_etag.strip() if isinstance(new_etag, str) and new_etag.strip() else None,
            "last_synced_at": now,
            "synced_models": len(valid_models),
            "skipped_models": skipped,
        }
    )
    invalidate_base_models_cache()
    merged = get_base_models(force_reload=True)
    return CatalogSyncResponse(
        status="updated",
        message=(
            f"Synced {len(valid_models)} models from remote catalog"
            + (f" ({skipped} skipped)." if skipped else ".")
        ),
        registry_url=target_url,
        etag=new_etag.strip() if isinstance(new_etag, str) and new_etag.strip() else None,
        synced_models=len(valid_models),
        skipped_models=skipped,
        total_models=len(merged),
        last_synced_at=now,
    )
