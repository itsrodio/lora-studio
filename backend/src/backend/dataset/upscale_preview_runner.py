"""Subprocess execution helper for single-photo upscale preview generation."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import subprocess
import sys
import threading
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from backend.config import get_backend_src_dir, get_ml_python
from backend.dataset.worker_progress import _PROGRESS_KEYWORDS, format_tqdm_status
from backend.path_safety import safe_subpath
from backend.process_utils import apply_no_color_env, clean_subprocess_line, terminate_process_tree
from backend.system.gpu_amd import apply_rocm_runtime_env
from backend.system.ml_runtime import format_exception, inspect_ml_venv
from backend.system.settings import build_hf_env

if TYPE_CHECKING:
    from backend.dataset.upscale_preview_manager import _PreviewSession

_WORKER_SCRIPT = get_backend_src_dir() / "backend" / "workers" / "upscale_worker.py"
_OFFLINE_MODELS = frozenset({"lanczos"})


def select_preview_worker_python(model_name: str) -> tuple[str, dict[str, str]]:
    """Resolve the Python executable and clean environment for a preview upscaler model."""
    env = apply_no_color_env(build_hf_env(os.environ.copy()))
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    if model_name not in _OFFLINE_MODELS:
        ml_py = get_ml_python()
        if ml_py is not None:
            env.pop("PYTHONPATH", None)
            env.pop("PYTHONHOME", None)
            env.pop("VIRTUAL_ENV", None)
            is_rocm = bool(inspect_ml_venv().get("torch_rocm_available"))
            apply_rocm_runtime_env(env, is_amd_rocm=is_rocm)
            return str(ml_py), env
    return sys.executable, env


def run_preview_model_subprocess(
    loop: asyncio.AbstractEventLoop,
    session: _PreviewSession,
    candidate_idx: int,
    model_name: str,
    target_path: Path,
    broadcast_fn: Callable[[asyncio.AbstractEventLoop, _PreviewSession, dict[str, Any]], None],
) -> tuple[bool, str | None]:
    """Run upscale_worker.py in an isolated subprocess for one preview candidate."""
    manifest_file = safe_subpath(session.session_dir, f"manifest_{model_name}.json")
    manifest = {
        "job_id": f"{session.status.session_id}-{model_name}",
        "dataset_id": session.status.dataset_id,
        "model": model_name,
        "scale": session.status.scale,
        "offline_first": session.offline_first,
        "items": [
            {
                "id": session.status.item_id,
                "source_path": str(session.source_path),
                "target_path": str(target_path),
            }
        ],
    }
    manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

    proc: subprocess.Popen[str] | None = None
    err_thread: threading.Thread | None = None
    stderr_lines: list[str] = []
    worker_error: str | None = None
    try:
        worker_py, env = select_preview_worker_python(model_name)
        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc = subprocess.Popen(
            [worker_py, str(_WORKER_SCRIPT), "--manifest", str(manifest_file)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            creationflags=creationflags,
        )

        with session.lock:
            if session.cancelled:
                session.process = None
                should_abort = True
            else:
                session.process = proc
                should_abort = False

        if should_abort:
            terminate_process_tree(proc)
            return False, "Cancelled"

        def _drain_stderr() -> None:
            if proc.stderr is None:
                return
            with contextlib.suppress(Exception):
                for raw_err in proc.stderr:
                    cleaned = clean_subprocess_line(raw_err)
                    for part in cleaned.splitlines():
                        stripped = part.strip()
                        if not stripped:
                            continue
                        stderr_lines.append(stripped)
                        if len(stderr_lines) > 60:
                            del stderr_lines[:-60]
                        if any(kw in stripped for kw in _PROGRESS_KEYWORDS):
                            msg = format_tqdm_status(stripped)
                            with session.lock:
                                if session.cancelled:
                                    continue
                                session.status.candidates[candidate_idx].message = msg
                                session.status.message = f"{model_name}: {msg}"
                                snap_inner = session.status.model_dump()
                            broadcast_fn(loop, session, {"type": "status", "status": snap_inner})

        err_thread = threading.Thread(target=_drain_stderr, daemon=True)
        err_thread.start()

        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = clean_subprocess_line(raw_line).strip()
            if not line:
                continue
            try:
                payload = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(payload, dict):
                continue
            ev_type = payload.get("type")
            if ev_type == "status":
                msg = str(payload.get("message", ""))
                with session.lock:
                    session.status.candidates[candidate_idx].message = msg
                    session.status.message = f"{model_name}: {msg}"
                    snap = session.status.model_dump()
                broadcast_fn(loop, session, {"type": "status", "status": snap})
            elif ev_type == "error":
                worker_error = str(payload.get("message", "Upscale worker failed"))

        err_thread.join(timeout=2.0)
        rc = proc.wait()
        if worker_error:
            return False, worker_error
        if rc != 0:
            stderr_text = "\n".join(stderr_lines).strip()
            return False, stderr_text or f"Worker exited with code {rc}"
        return True, None
    except Exception as exc:
        return False, format_exception(exc)
    finally:
        if proc is not None:
            if proc.poll() is None:
                terminate_process_tree(proc)
            if proc.stdout is not None:
                with contextlib.suppress(Exception):
                    proc.stdout.close()
            if proc.stderr is not None:
                with contextlib.suppress(Exception):
                    proc.stderr.close()
        if err_thread is not None and err_thread.is_alive():
            err_thread.join(timeout=1.0)
        with session.lock:
            if session.process is proc:
                session.process = None
        manifest_file.unlink(missing_ok=True)
