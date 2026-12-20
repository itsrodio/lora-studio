"""Apple Silicon mflux-generate runner for post-training checkpoint comparison."""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

from backend.path_safety import safe_subpath
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    strip_inherited_python_env,
    terminate_process_tree,
)
from backend.runners.compare.schemas import ComparisonItem
from backend.runners.mflux.inspection import inspect_mflux_engine, resolve_mflux_generate_cmd
from backend.system.settings import build_hf_env


def _read_mflux_train_defaults(work_dir: Path) -> dict[str, object]:
    train_json = work_dir / "train.json"
    if not train_json.is_file():
        return {}
    try:
        data = json.loads(train_json.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except OSError, json.JSONDecodeError:
        return {}


def run_mflux_comparison(
    *,
    job_id: str,
    run_id: str,
    work_dir: Path,
    run_dir: Path,
    custom_path: str | None,
    items: list[ComparisonItem],
    checkpoint_paths: dict[str, Path],
    width: int,
    height: int,
    sample_steps: int,
    guidance_scale: float,
    is_cancelled: Callable[[], bool],
    set_process: Callable[[subprocess.Popen[str] | None], None],
    on_item_update: Callable[[ComparisonItem], None],
    on_log: Callable[[str], None],
) -> tuple[bool, str | None]:
    """Run mflux-generate sequentially for each comparison item. Returns (ok, error)."""
    health = inspect_mflux_engine(custom_path)
    generate_cmd = resolve_mflux_generate_cmd(custom_path)
    if generate_cmd is None or not health.ready:
        return (
            False,
            "mflux generation command was not found. Install or repair mflux in Training Studio.",
        )

    defaults = _read_mflux_train_defaults(work_dir)
    mflux_model = str(defaults.get("model") or "dev")
    raw_quant = defaults.get("quantize")
    quantize_bits = int(raw_quant) if isinstance(raw_quant, int) and raw_quant in (4, 8) else 4

    env = apply_no_color_env(build_hf_env())
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if health.engine_path:
        venv_dir = Path(health.engine_path) / ".venv"
        if venv_dir.is_dir():
            strip_inherited_python_env(env)
            env["VIRTUAL_ENV"] = str(venv_dir)
            bin_dir = venv_dir / ("Scripts" if sys.platform == "win32" else "bin")
            if bin_dir.is_dir():
                existing = env.get("PATH", "")
                env["PATH"] = f"{bin_dir}{os.pathsep}{existing}" if existing else str(bin_dir)

    run_dir.mkdir(parents=True, exist_ok=True)
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

    for item in items:
        if is_cancelled():
            return (True, None)

        running = item.model_copy(update={"status": "running", "error": None})
        on_item_update(running)

        out_name = f"{item.id}.png"
        out_path = safe_subpath(run_dir, out_name)
        cmd = [
            *generate_cmd,
            "--model",
            mflux_model,
            "--prompt",
            item.prompt,
            "--seed",
            str(item.seed),
            "--steps",
            str(sample_steps),
            "--guidance",
            str(guidance_scale),
            "--width",
            str(width),
            "--height",
            str(height),
            "--quantize",
            str(quantize_bits),
            "--output",
            str(out_path),
        ]
        if not item.is_base:
            ckpt_path = checkpoint_paths.get(item.checkpoint_filename or "")
            if ckpt_path is None or not ckpt_path.is_file():
                on_item_update(
                    running.model_copy(
                        update={"status": "failed", "error": "Checkpoint file not found."}
                    )
                )
                continue
            cmd.extend(["--lora-paths", str(ckpt_path), "--lora-scales", "1.0"])

        proc: subprocess.Popen[str] | None = None
        last_line = ""
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=str(run_dir),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=1,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )
            set_process(proc)
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = clean_subprocess_line(raw_line)
                if line:
                    last_line = line
                    on_log(line)
            rc = proc.wait()
            if is_cancelled():
                return (True, None)
            if rc == 0 and out_path.is_file():
                on_item_update(
                    running.model_copy(
                        update={
                            "status": "ready",
                            "media_type": "image",
                            "filename": out_name,
                            "url": f"/api/training/jobs/{job_id}/compare/media/{run_id}/{out_name}",
                        }
                    )
                )
            else:
                detail = last_line[:240] if last_line else f"mflux-generate exited with code {rc}"
                on_item_update(running.model_copy(update={"status": "failed", "error": detail}))
        except Exception as exc:
            on_item_update(running.model_copy(update={"status": "failed", "error": str(exc)[:300]}))
        finally:
            if proc is not None:
                if proc.poll() is None:
                    terminate_process_tree(proc)
                if proc.stdout is not None:
                    with contextlib.suppress(Exception):
                        proc.stdout.close()
            set_process(None)

    return (True, None)


__all__ = ["run_mflux_comparison"]
