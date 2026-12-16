from __future__ import annotations

import os
import threading
import uuid
from pathlib import Path
from typing import Any

from backend.db import get_conn
from backend.system.models.inspectors import (
    _classify_diffusers_dir,
    _classify_transformers_dir,
    _infer_hf_repo,
    inspect_safetensors_file,
)
from backend.system.models.settings import _now_iso

_MAX_SCAN_DEPTH = 4
_SKIP_DIR_NAMES = {
    ".git",
    "__pycache__",
    "node_modules",
    ".venv",
    "venv",
    "blobs",
    "refs",
    ".locks",
}


def _scan_single_path(
    path_id: str,
    root_dir: Path,
    cancel_event: threading.Event | None = None,
) -> int:
    """Incrementally index .safetensors files and Diffusers folders under root_dir."""
    if cancel_event is not None and cancel_event.is_set():
        return 0
    if not root_dir.is_dir():
        with get_conn() as conn:
            conn.execute("DELETE FROM indexed_models WHERE source_path_id = ?", (path_id,))
        return 0

    with get_conn() as conn:
        existing_rows = conn.execute(
            "SELECT path, mtime, size_bytes FROM indexed_models WHERE source_path_id = ?",
            (path_id,),
        ).fetchall()
    existing_cache = {
        str(r["path"]): (float(r["mtime"]), int(r["size_bytes"])) for r in existing_rows
    }

    seen_paths: set[str] = set()
    now = _now_iso()
    upserts: list[tuple[Any, ...]] = []

    root_depth = len(root_dir.parts)
    for current_root, dirnames, filenames in os.walk(root_dir):
        if cancel_event is not None and cancel_event.is_set():
            return 0
        cur_path = Path(current_root)
        depth = len(cur_path.parts) - root_depth

        # Prune ignored directories & enforce max depth
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIR_NAMES and not d.startswith(".")]

        # If this folder is a Diffusers pipeline root, index it as one unit and don't descend
        if "model_index.json" in filenames:
            try:
                norm = str(cur_path.resolve())
            except OSError:
                dirnames.clear()
                continue
            seen_paths.add(norm)
            try:
                mtime = (cur_path / "model_index.json").stat().st_mtime
            except OSError:
                mtime = 0.0
            cached = existing_cache.get(norm)
            if cached is None or abs(cached[0] - mtime) > 1e-3:
                arch, precision, hf_repo, size_bytes = _classify_diffusers_dir(cur_path)
                display_name = hf_repo or cur_path.name
                upserts.append(
                    (
                        str(uuid.uuid4()),
                        norm,
                        display_name,
                        path_id,
                        "diffusers",
                        arch,
                        "diffusers_pipeline",
                        precision,
                        size_bytes,
                        mtime,
                        hf_repo,
                        now,
                    )
                )
            dirnames.clear()
            continue

        # If this folder is a Transformers / VLM model snapshot (config.json + weight files/index),
        # group all shards (e.g. model-00001-of-00005.safetensors) into ONE logical model entry.
        has_weight_files = any(
            f == "model.safetensors.index.json" or f.lower().endswith((".safetensors", ".bin"))
            for f in filenames
        )
        if "config.json" in filenames and has_weight_files:
            try:
                norm = str(cur_path.resolve())
            except OSError:
                dirnames.clear()
                continue
            seen_paths.add(norm)
            try:
                mtime = (cur_path / "config.json").stat().st_mtime
            except OSError:
                mtime = 0.0
            cached = existing_cache.get(norm)
            if cached is None or abs(cached[0] - mtime) > 1e-3:
                arch, component, precision, hf_repo, size_bytes = _classify_transformers_dir(
                    cur_path, filenames
                )
                if size_bytes >= 1024 * 1024:
                    display_name = hf_repo or cur_path.name
                    upserts.append(
                        (
                            str(uuid.uuid4()),
                            norm,
                            display_name,
                            path_id,
                            "transformers",
                            arch,
                            component,
                            precision,
                            size_bytes,
                            mtime,
                            hf_repo,
                            now,
                        )
                    )
            dirnames.clear()
            continue

        if depth >= _MAX_SCAN_DEPTH:
            dirnames.clear()

        for fname in filenames:
            if not fname.lower().endswith(".safetensors"):
                continue
            fpath = cur_path / fname
            try:
                st = fpath.stat()
                norm = str(fpath.resolve())
            except OSError:
                continue
            # Skip tiny non-weight files (< 1 MB)
            if st.st_size < 1024 * 1024:
                continue

            seen_paths.add(norm)
            cached = existing_cache.get(norm)
            if (
                cached is not None
                and abs(cached[0] - st.st_mtime) < 1e-3
                and cached[1] == st.st_size
            ):
                continue

            arch, component, precision = inspect_safetensors_file(fpath)
            hf_repo = _infer_hf_repo(fpath)
            upserts.append(
                (
                    str(uuid.uuid4()),
                    norm,
                    fname,
                    path_id,
                    "single_file",
                    arch,
                    component,
                    precision,
                    st.st_size,
                    st.st_mtime,
                    hf_repo,
                    now,
                )
            )

    if cancel_event is not None and cancel_event.is_set():
        return 0

    stale_paths = set(existing_cache.keys()) - seen_paths
    with get_conn() as conn:
        if stale_paths:
            conn.executemany(
                "DELETE FROM indexed_models WHERE source_path_id = ? AND path = ?",
                [(path_id, p) for p in stale_paths],
            )
        if upserts:
            conn.executemany(
                """
                INSERT INTO indexed_models (
                    id, path, filename, source_path_id, format, architecture,
                    component, precision, size_bytes, mtime, hf_repo, indexed_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    filename = excluded.filename,
                    source_path_id = excluded.source_path_id,
                    format = excluded.format,
                    architecture = excluded.architecture,
                    component = excluded.component,
                    precision = excluded.precision,
                    size_bytes = excluded.size_bytes,
                    mtime = excluded.mtime,
                    hf_repo = excluded.hf_repo,
                    indexed_at = excluded.indexed_at
                """,
                upserts,
            )

    return len(seen_paths)
