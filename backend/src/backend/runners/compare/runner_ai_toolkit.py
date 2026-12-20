"""Parent-side subprocess runner for ai-toolkit post-training checkpoint comparisons."""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.config import get_engines_dir
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    strip_inherited_python_env,
    terminate_process_tree,
)
from backend.runners.ai_toolkit.config_builder import _resolve_ai_toolkit_run_py
from backend.runners.compare.schemas import ComparisonItem
from backend.runners.compare.worker_ai_toolkit import EVENT_PREFIX
from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.schemas import TrainingJob
from backend.system.gpu_amd import apply_rocm_runtime_env
from backend.system.settings import build_hf_env

_WORKER_SCRIPT = Path(__file__).with_name("worker_ai_toolkit.py").resolve()


def run_ai_toolkit_comparison(
    *,
    job: TrainingJob,
    work_dir: Path,
    run_id: str,
    run_dir: Path,
    items: list[ComparisonItem],
    ckpt_paths: dict[str, Path],
    defaults: dict[str, Any],
    width: int,
    height: int,
    sample_steps: int,
    guidance_scale: float,
    num_frames: int | None,
    fps: int | None,
    is_cancelled: Callable[[], bool],
    set_process: Callable[[subprocess.Popen[str] | None], None],
    on_item_update: Callable[[ComparisonItem], None],
    on_log: Callable[[str], None],
) -> tuple[bool, str | None]:
    """Launch worker_ai_toolkit.py in ai-toolkit's venv and stream comparison events."""
    from backend.runners import ai_toolkit as _ai_toolkit_pkg

    run_py = _resolve_ai_toolkit_run_py(job.config.ai_toolkit_path)
    if run_py is None:
        return (
            False,
            f"ostris/ai-toolkit was not found at {get_engines_dir() / 'ai-toolkit'}. "
            "Install or configure ai-toolkit first.",
        )
    health = inspect_ai_toolkit_engine(job.config.ai_toolkit_path)
    resolved_py, _, venv_dir = _ai_toolkit_pkg.resolve_ai_toolkit_python(run_py.parent)
    if resolved_py is None or not health.ready:
        return (
            False,
            "ostris/ai-toolkit environment is not ready. Repair dependencies in Training Studio.",
        )
    yaml_path = work_dir / "config.yaml"
    if not yaml_path.is_file():
        return (False, "Training config.yaml was not found in job directory.")

    run_dir.mkdir(parents=True, exist_ok=True)
    item_by_id = {it.id: it for it in items}
    payload = {
        "ai_toolkit_dir": str(run_py.parent),
        "config_yaml_path": str(yaml_path),
        "run_dir": str(run_dir),
        "is_video": bool(defaults["is_video"]),
        "sampler": defaults["sampler"],
        "width": width,
        "height": height,
        "sample_steps": sample_steps,
        "guidance_scale": guidance_scale,
        "num_frames": num_frames,
        "fps": fps,
        "items": [
            {
                "id": it.id,
                "is_base": it.is_base,
                "checkpoint_path": (
                    str(ckpt_paths[it.checkpoint_filename])
                    if it.checkpoint_filename and it.checkpoint_filename in ckpt_paths
                    else None
                ),
                "prompt": it.prompt,
                "seed": it.seed,
            }
            for it in items
        ],
    }
    req_file = run_dir / "request.json"
    req_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    env = apply_rocm_runtime_env(
        apply_no_color_env(build_hf_env()), is_amd_rocm=health.torch_rocm_available
    )
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if venv_dir is not None:
        strip_inherited_python_env(env)
        env["VIRTUAL_ENV"] = str(venv_dir)
        bin_dir = venv_dir / ("Scripts" if sys.platform == "win32" else "bin")
        if bin_dir.is_dir():
            existing = env.get("PATH", "")
            env["PATH"] = f"{bin_dir}{os.pathsep}{existing}" if existing else str(bin_dir)

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    proc: subprocess.Popen[str] | None = None
    fatal_error: str | None = None
    try:
        proc = subprocess.Popen(
            [str(resolved_py), str(_WORKER_SCRIPT), str(req_file)],
            cwd=str(run_py.parent),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=1,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            creationflags=creationflags,
        )
        if is_cancelled():
            terminate_process_tree(proc)
            return (True, None)
        set_process(proc)

        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = clean_subprocess_line(raw_line)
            if not line:
                continue
            if line.startswith(EVENT_PREFIX):
                try:
                    ev = json.loads(line[len(EVENT_PREFIX) :])
                except json.JSONDecodeError:
                    continue
                ev_type = ev.get("type")
                ev_id = str(ev.get("item_id") or "")
                if ev_type == "item_start" and ev_id in item_by_id:
                    on_item_update(item_by_id[ev_id].model_copy(update={"status": "running"}))
                elif ev_type == "item_done" and ev_id in item_by_id:
                    fname = str(ev.get("filename") or "")
                    media_type = "video" if ev.get("media_type") == "video" else "image"
                    url = f"/api/training/jobs/{job.id}/compare/media/{run_id}/{fname}"
                    on_item_update(
                        item_by_id[ev_id].model_copy(
                            update={
                                "status": "ready",
                                "filename": fname,
                                "media_type": media_type,
                                "url": url,
                            }
                        )
                    )
                elif ev_type == "item_error" and ev_id in item_by_id:
                    on_item_update(
                        item_by_id[ev_id].model_copy(
                            update={"status": "failed", "error": str(ev.get("error") or "")}
                        )
                    )
                elif ev_type == "fatal":
                    fatal_error = str(ev.get("error") or "Comparison worker failed.")
                elif ev_type == "status" and ev.get("message"):
                    on_log(str(ev["message"]))
            else:
                on_log(line)

        rc = proc.wait()
        if rc != 0:
            return (False, fatal_error or f"Comparison worker exited with code {rc}.")
        return (True, None)
    finally:
        if proc is not None:
            if proc.poll() is None:
                terminate_process_tree(proc)
            if proc.stdout is not None:
                with contextlib.suppress(Exception):
                    proc.stdout.close()
        set_process(None)


__all__ = ["run_ai_toolkit_comparison"]
