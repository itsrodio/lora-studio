from __future__ import annotations

import json
import sys
import threading
import uuid
from pathlib import Path

from backend.db import get_conn
from backend.path_safety import resolve_local_user_path
from backend.system.models.discovery import discover_candidate_paths
from backend.system.models.scanner import _scan_single_path
from backend.system.models.settings import (
    _KEY_MANAGED_MODELS_DIR,
    _KEY_MODELS_AUTO_DISCOVERED,
    _delete_setting,
    _now_iso,
    _read_setting,
    _upsert_setting,
    get_effective_hf_home,
    get_managed_models_dir,
)
from backend.system.schemas import (
    IndexedModelInfo,
    ModelDiscoveryResponse,
    ModelPathSource,
    ModelSearchPath,
    ModelStorageResponse,
)

_DIFFUSERS_WEIGHT_COMPONENTS: tuple[str, ...] = (
    "unet",
    "transformer",
    "vae",
    "text_encoder",
    "text_encoder_2",
    "text_encoder_3",
)


def get_model_storage() -> ModelStorageResponse:
    with get_conn() as conn:
        path_rows = conn.execute(
            """
            SELECT p.id, p.path, p.label, p.source, p.enabled, p.created_at,
                   COUNT(m.id) AS model_count
            FROM model_paths p
            LEFT JOIN indexed_models m ON m.source_path_id = p.id
            GROUP BY p.id
            ORDER BY p.created_at ASC
            """
        ).fetchall()

        model_rows = conn.execute(
            """
            SELECT m.id, m.path, m.filename, m.source_path_id, m.format,
                   m.architecture, m.component, m.precision, m.size_bytes,
                   m.hf_repo, m.indexed_at
            FROM indexed_models m
            INNER JOIN model_paths p ON p.id = m.source_path_id
            WHERE p.enabled = 1
            ORDER BY m.size_bytes DESC, m.filename ASC
            """
        ).fetchall()

    paths = [
        ModelSearchPath(
            id=str(row["id"]),
            path=str(row["path"]),
            label=str(row["label"]) or Path(str(row["path"])).name,
            source=row["source"],
            enabled=bool(row["enabled"]),
            exists=Path(str(row["path"])).is_dir(),
            model_count=int(row["model_count"]),
            created_at=str(row["created_at"]),
        )
        for row in path_rows
    ]

    models = [
        IndexedModelInfo(
            id=str(row["id"]),
            path=str(row["path"]),
            filename=str(row["filename"]),
            source_path_id=str(row["source_path_id"]),
            format=row["format"],
            architecture=row["architecture"],
            component=row["component"],
            precision=row["precision"],
            size_bytes=int(row["size_bytes"]),
            hf_repo=str(row["hf_repo"]) if row["hf_repo"] else None,
            indexed_at=str(row["indexed_at"]),
        )
        for row in model_rows
    ]

    return ModelStorageResponse(
        managed_models_dir=get_managed_models_dir(),
        effective_hf_home=get_effective_hf_home(),
        paths=paths,
        models=models,
        total_models=len(models),
        total_size_bytes=sum(m.size_bytes for m in models),
    )


def set_managed_models_dir(raw_path: str | None) -> ModelStorageResponse:
    cleaned = (raw_path or "").strip()
    if not cleaned:
        _delete_setting(_KEY_MANAGED_MODELS_DIR)
        return get_model_storage()

    resolved = resolve_local_user_path(cleaned)
    if resolved.exists() and not resolved.is_dir():
        raise ValueError("Managed models path must be a directory, not a file.")
    resolved.mkdir(parents=True, exist_ok=True)
    _upsert_setting(_KEY_MANAGED_MODELS_DIR, str(resolved))
    return get_model_storage()


def add_model_path(
    raw_path: str,
    label: str | None = None,
    source: ModelPathSource = "manual",
) -> ModelStorageResponse:
    cleaned = raw_path.strip()
    if not cleaned:
        raise ValueError("Path cannot be empty.")

    resolved = resolve_local_user_path(cleaned)
    if not resolved.is_dir():
        raise ValueError(f"Directory does not exist: {resolved}")

    norm = str(resolved)
    display_label = (label or "").strip() or resolved.name or norm
    now = _now_iso()

    with get_conn() as conn:
        if sys.platform == "win32":
            existing = conn.execute(
                "SELECT id FROM model_paths WHERE LOWER(path) = LOWER(?)",
                (norm,),
            ).fetchone()
        else:
            existing = conn.execute(
                "SELECT id FROM model_paths WHERE path = ?",
                (norm,),
            ).fetchone()
        if existing:
            path_id = str(existing["id"])
            conn.execute("UPDATE model_paths SET enabled = 1 WHERE id = ?", (path_id,))
        else:
            path_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT OR IGNORE INTO model_paths (id, path, label, source, enabled, created_at)
                VALUES (?, ?, ?, ?, 1, ?)
                """,
                (path_id, norm, display_label, source, now),
            )

    _scan_single_path(path_id, resolved)
    return get_model_storage()


def toggle_model_path(path_id: str, enabled: bool) -> ModelStorageResponse:
    with get_conn() as conn:
        row = conn.execute("SELECT path FROM model_paths WHERE id = ?", (path_id,)).fetchone()
        if not row:
            raise ValueError("Model search path not found.")
        conn.execute(
            "UPDATE model_paths SET enabled = ? WHERE id = ?",
            (1 if enabled else 0, path_id),
        )
        target = Path(str(row["path"]))
    if enabled and target.is_dir():
        _scan_single_path(path_id, target)
    return get_model_storage()


def remove_model_path(path_id: str) -> ModelStorageResponse:
    with get_conn() as conn:
        conn.execute("DELETE FROM model_paths WHERE id = ?", (path_id,))
    return get_model_storage()


def scan_all_model_paths(
    cancel_event: threading.Event | None = None,
) -> ModelStorageResponse:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, path FROM model_paths WHERE enabled = 1 ORDER BY created_at ASC"
        ).fetchall()

    for row in rows:
        if cancel_event is not None and cancel_event.is_set():
            break
        _scan_single_path(str(row["id"]), Path(str(row["path"])), cancel_event=cancel_event)
    return get_model_storage()


def discover_and_scan_model_paths(
    cancel_event: threading.Event | None = None,
) -> ModelDiscoveryResponse:
    candidates = discover_candidate_paths()
    added = 0
    now = _now_iso()

    def _path_key(p: str) -> str:
        return p.lower() if sys.platform == "win32" else p

    with get_conn() as conn:
        existing_rows = conn.execute("SELECT path FROM model_paths").fetchall()
        existing_keys = {_path_key(str(r["path"])) for r in existing_rows}

        for norm_path, label, source in candidates:
            key = _path_key(norm_path)
            if key in existing_keys:
                continue
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO model_paths (id, path, label, source, enabled, created_at)
                VALUES (?, ?, ?, ?, 1, ?)
                """,
                (str(uuid.uuid4()), norm_path, label, source, now),
            )
            existing_keys.add(key)
            if cursor.rowcount > 0:
                added += 1

    storage = scan_all_model_paths(cancel_event=cancel_event)
    return ModelDiscoveryResponse(
        added_paths=added,
        scanned_models=storage.total_models,
        storage=storage,
    )


def ensure_initial_model_discovery(cancel_event: threading.Event | None = None) -> None:
    """Run one-time automatic discovery & scan on first launch or after indexer upgrade."""
    if cancel_event is not None and cancel_event.is_set():
        return
    if _read_setting(_KEY_MODELS_AUTO_DISCOVERED) == "1":
        return
    try:
        discover_and_scan_model_paths(cancel_event=cancel_event)
        if cancel_event is None or not cancel_event.is_set():
            _upsert_setting(_KEY_MODELS_AUTO_DISCOVERED, "1")
    except Exception:
        # Never block backend startup if filesystem discovery encounters an issue
        return


def _is_complete_diffusers_dir(model_dir: Path) -> bool:
    """Verify a local Diffusers folder has weight files for all declared neural components."""
    index_file = model_dir / "model_index.json"
    if not index_file.is_file():
        return False
    try:
        payload = json.loads(index_file.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return False
    if not isinstance(payload, dict):
        return False

    checked_any = False
    for comp in _DIFFUSERS_WEIGHT_COMPONENTS:
        spec = payload.get(comp)
        if not isinstance(spec, list) or len(spec) < 2 or not spec[0] or not spec[1]:
            continue
        checked_any = True
        comp_dir = model_dir / comp
        if not comp_dir.is_dir():
            return False
        has_weights = any(
            p.is_file() and p.suffix.lower() in {".safetensors", ".bin", ".pt"}
            for p in comp_dir.iterdir()
        )
        if not has_weights:
            return False

    return checked_any


def resolve_local_model_path(hf_repo: str) -> str | None:
    """Resolve a complete external local Diffusers directory matching a Hugging Face repo ID.

    Snapshots living inside the active ``HF_HOME`` cache are intentionally skipped so callers
    pass the canonical ``hf_repo`` ID to Diffusers / Hugging Face Hub — allowing it to reuse
    cached blobs *and* automatically resume/download any missing shards from interrupted downloads.
    """
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT m.path
            FROM indexed_models m
            INNER JOIN model_paths p ON p.id = m.source_path_id
            WHERE p.enabled = 1
              AND m.format = 'diffusers'
              AND LOWER(m.hf_repo) = LOWER(?)
            ORDER BY m.indexed_at DESC
            """,
            (hf_repo,),
        ).fetchall()

    hf_home_root = Path(get_effective_hf_home()).resolve()
    for row in rows:
        candidate = Path(str(row["path"]))
        if not candidate.is_dir():
            continue
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        # Let huggingface_hub handle its own active cache (supports self-healing partial downloads)
        if resolved.is_relative_to(hf_home_root):
            continue
        if _is_complete_diffusers_dir(resolved):
            return str(resolved)
    return None
