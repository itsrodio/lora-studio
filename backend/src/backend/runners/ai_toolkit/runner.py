from __future__ import annotations

import asyncio
import contextlib
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import TYPE_CHECKING

from backend.config import get_engines_dir
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    strip_inherited_python_env,
    terminate_process_tree,
)
from backend.runners.ai_toolkit.config_builder import (
    _resolve_ai_toolkit_run_py,
    export_dataset_for_training,
    is_video_training_config,
)
from backend.runners.ai_toolkit.log_parser import (
    format_subprocess_exit_error,
    parse_training_log_line,
    parse_training_phase_line,
)
from backend.runners.ai_toolkit.storage import (
    _EXPORTED_MEDIA_EXTS,
    _find_latest_safetensors,
    _now_iso,
    _scan_samples,
)
from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.mflux import (
    build_mflux_config,
    extract_mflux_safetensors,
    find_latest_mflux_checkpoint_zip,
    inspect_mflux_engine,
    resolve_mflux_launch_cmd,
    run_mflux_subprocess,
)
from backend.runners.schemas import TrainingConfig, TrainingEngineKind
from backend.system.gpu_amd import apply_rocm_runtime_env
from backend.system.ml_runtime import format_exception
from backend.system.settings import build_hf_env

if TYPE_CHECKING:
    from backend.runners.ai_toolkit.manager import TrainingManager, _ActiveJob


def apply_cuda_alloc_env(
    env: dict[str, str],
    *,
    is_amd_rocm: bool = False,
    platform_name: str | None = None,
) -> dict[str, str]:
    """Set a safe default PyTorch CUDA allocator config to curb multi-bucket VRAM fragmentation."""
    if env.get("PYTORCH_CUDA_ALLOC_CONF") or env.get("PYTORCH_ALLOC_CONF"):
        return env
    plat = platform_name or sys.platform
    if plat == "win32" or is_amd_rocm:
        env["PYTORCH_CUDA_ALLOC_CONF"] = "max_split_size_mb:128"
    else:
        env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    return env


def run_ai_toolkit_subprocess(
    manager: TrainingManager,
    loop: asyncio.AbstractEventLoop,
    job_id: str,
    active: _ActiveJob,
    runner_py: str,
    venv_dir: Path | None,
    run_py: Path,
    config_file: Path,
    work_dir: Path,
    *,
    is_rocm: bool = False,
) -> int:
    with active.lock:
        if active.cancelled:
            return 0
        use_rocm = is_rocm or active.is_rocm

    env = apply_cuda_alloc_env(
        apply_rocm_runtime_env(apply_no_color_env(build_hf_env()), is_amd_rocm=use_rocm),
        is_amd_rocm=use_rocm,
    )
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if venv_dir is not None:
        strip_inherited_python_env(env)
        env["VIRTUAL_ENV"] = str(venv_dir)
        bin_dir = venv_dir / ("Scripts" if sys.platform == "win32" else "bin")
        if bin_dir.is_dir():
            existing_path = env.get("PATH", "")
            env["PATH"] = f"{bin_dir}{os.pathsep}{existing_path}" if existing_path else str(bin_dir)

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    proc: subprocess.Popen[str] | None = None
    try:
        proc = subprocess.Popen(
            [runner_py, str(run_py), str(config_file)],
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
        with active.lock:
            if active.cancelled:
                active.process = None
                should_abort = True
            else:
                active.process = proc
                should_abort = False
        if should_abort:
            terminate_process_tree(proc)
            return 0

        seen_samples: set[str] = set()
        last_sample_scan = 0.0

        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = clean_subprocess_line(raw_line)
            if not line:
                continue
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(manager._emit_log, job_id, line)
            parsed = parse_training_log_line(line)
            if parsed:
                with active.lock:
                    active.current_step = parsed["step"]
                point = manager._record_metric(
                    job_id,
                    step=parsed["step"],
                    total_steps=parsed["total_steps"],
                    loss=parsed["loss"],
                    lr=parsed["learning_rate"],
                    steps_per_sec=parsed["steps_per_sec"],
                )
                with contextlib.suppress(RuntimeError):
                    loop.call_soon_threadsafe(manager._set_phase, job_id, "training", None, None)
                    loop.call_soon_threadsafe(
                        manager._broadcast,
                        job_id,
                        {
                            "type": "metric",
                            "metric": point.model_dump(),
                            "current_step": parsed["step"],
                            "total_steps": parsed["total_steps"],
                            "steps_per_sec": parsed["steps_per_sec"],
                        },
                    )
            else:
                with active.lock:
                    cur_step = active.current_step
                phase_info = parse_training_phase_line(line, cur_step)
                if phase_info is not None:
                    phase_name, phase_msg, phase_pct = phase_info
                    with contextlib.suppress(RuntimeError):
                        loop.call_soon_threadsafe(
                            manager._set_phase,
                            job_id,
                            phase_name,
                            phase_msg,
                            phase_pct,
                            True,
                        )

            now_mono = time.monotonic()
            if now_mono - last_sample_scan >= 2.5 or "sample" in line.lower():
                last_sample_scan = now_mono
                for sample in _scan_samples(job_id, work_dir):
                    if sample.filename not in seen_samples:
                        seen_samples.add(sample.filename)
                        with contextlib.suppress(RuntimeError):
                            loop.call_soon_threadsafe(
                                manager._broadcast,
                                job_id,
                                {"type": "sample", "sample": sample.model_dump()},
                            )

        # Final sample pass after process exit
        for sample in _scan_samples(job_id, work_dir):
            if sample.filename not in seen_samples:
                seen_samples.add(sample.filename)
                with contextlib.suppress(RuntimeError):
                    loop.call_soon_threadsafe(
                        manager._broadcast,
                        job_id,
                        {"type": "sample", "sample": sample.model_dump()},
                    )

        return proc.wait()
    finally:
        if proc is not None:
            if proc.poll() is None:
                terminate_process_tree(proc)
            if proc.stdout is not None:
                with contextlib.suppress(Exception):
                    proc.stdout.close()
        with active.lock:
            if active.process is proc:
                active.process = None


async def _fail_job(manager: TrainingManager, job_id: str, err: str) -> None:
    manager._emit_log(job_id, f"[Error] {err}")
    await asyncio.to_thread(
        manager._update_job_fields,
        job_id,
        status="failed",
        error_message=err,
        finished_at=_now_iso(),
    )
    manager._broadcast(job_id, {"type": "status", "status": "failed", "error": err})


async def execute_job(
    manager: TrainingManager,
    job_id: str,
    config: TrainingConfig,
    work_dir: Path,
    dataset_dir: Path,
    output_dir: Path,
    yaml_content: str,
    *,
    reuse_existing_export: bool = False,
    resuming: bool = False,
    engine_kind: TrainingEngineKind = "ai-toolkit",
) -> None:
    from backend.runners import ai_toolkit as _ai_toolkit_pkg
    from backend.runners.ai_toolkit.manager import _ActiveJob

    active = manager._active.setdefault(job_id, _ActiveJob())
    try:
        is_video_run = is_video_training_config(config)
        item_word = "clip" if is_video_run else "image"
        if reuse_existing_export:
            existing_count = sum(
                1
                for p in dataset_dir.iterdir()
                if p.is_file() and p.suffix.lower() in _EXPORTED_MEDIA_EXTS
            )
            manager._set_phase(
                job_id,
                "exporting",
                "Reusing exported dataset & cached latents..."
                if resuming
                else "Reusing exported dataset...",
            )
            manager._emit_log(
                job_id,
                f"[LoRA Studio] Reusing {existing_count} exported {item_word}(s) in {dataset_dir}",
            )
        else:
            manager._set_phase(
                job_id,
                "exporting",
                f"Exporting dataset {item_word}s and captions...",
            )
            manager._emit_log(job_id, f"[LoRA Studio] Exporting dataset '{config.dataset_id}'...")
            exported_count = await asyncio.to_thread(
                export_dataset_for_training,
                config.dataset_id,
                dataset_dir,
                config.trigger_word,
                target_fps=config.video_fps if is_video_run else None,
            )
            manager._emit_log(
                job_id,
                f"[LoRA Studio] Exported {exported_count} {item_word}/caption pair(s) "
                f"to {dataset_dir}",
            )

        with active.lock:
            cancelled_after_export = active.cancelled
        if cancelled_after_export:
            await asyncio.to_thread(
                manager._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
            )
            manager._broadcast(job_id, {"type": "status", "status": "stopped"})
            return

        if engine_kind == "mflux":
            mflux_preview = await asyncio.to_thread(
                build_mflux_config, config, str(dataset_dir), str(output_dir)
            )
            config_file = work_dir / "train.json"
            await asyncio.to_thread(config_file.write_text, mflux_preview.yaml_content, "utf-8")
            manager._emit_log(job_id, f"[LoRA Studio] Wrote mflux config to {config_file}")
        else:
            config_file = work_dir / "config.yaml"
            await asyncio.to_thread(config_file.write_text, yaml_content, "utf-8")
            manager._emit_log(job_id, f"[LoRA Studio] Wrote ai-toolkit config to {config_file}")

        await asyncio.to_thread(
            manager._update_job_fields, job_id, status="running", started_at=_now_iso()
        )

        if engine_kind == "remote":
            from backend.runners.remote.runner import execute_remote_job

            manager._set_phase(job_id, "starting", "Preparing remote training run...")
            manager._broadcast(job_id, {"type": "status", "status": "running"})
            await execute_remote_job(manager, job_id, config, dataset_dir, output_dir, active)
            return

        start_msg = (
            "Running dry-run verification..."
            if config.dry_run
            else (
                "Starting mflux (Apple MLX) & preparing FLUX model..."
                if engine_kind == "mflux"
                else "Starting ostris/ai-toolkit & preparing model..."
            )
        )
        manager._set_phase(
            job_id,
            "training" if config.dry_run else "starting",
            start_msg,
        )
        manager._broadcast(job_id, {"type": "status", "status": "running"})

        if config.dry_run:
            await manager._run_dry_run(job_id, config, work_dir, output_dir, active)
            return

        if engine_kind == "mflux":
            mflux_health = await asyncio.to_thread(inspect_mflux_engine, config.ai_toolkit_path)
            launch_cmd = await asyncio.to_thread(resolve_mflux_launch_cmd, config.ai_toolkit_path)
            if not mflux_health.ready or launch_cmd is None:
                missing_str = ", ".join(mflux_health.missing_packages) or "mflux"
                await _fail_job(
                    manager,
                    job_id,
                    f"mflux training environment is not ready (missing: {missing_str}). "
                    "Click 'Install mflux' in Training Studio.",
                )
                return

            resume_zip = (
                await asyncio.to_thread(find_latest_mflux_checkpoint_zip, output_dir)
                if resuming
                else None
            )
            manager._emit_log(
                job_id,
                f"[LoRA Studio] Launching mflux: {' '.join(launch_cmd)} --config {config_file}",
            )
            loop = asyncio.get_running_loop()
            rc = await asyncio.to_thread(
                run_mflux_subprocess,
                manager,
                loop,
                job_id,
                active,
                launch_cmd,
                config_file,
                work_dir,
                config.steps,
                resume_zip=resume_zip,
            )
            artifact = await asyncio.to_thread(extract_mflux_safetensors, output_dir)
            if artifact is None:
                artifact = await asyncio.to_thread(_find_latest_safetensors, work_dir)
        else:
            run_py = _resolve_ai_toolkit_run_py(config.ai_toolkit_path)
            if run_py is None:
                await _fail_job(
                    manager,
                    job_id,
                    "ostris/ai-toolkit was not found. Click 'Install ai-toolkit' in Training "
                    f"Studio to install it into {get_engines_dir() / 'ai-toolkit'} "
                    "(or set AI_TOOLKIT_PATH), or enable Dry-Run Verification to test the "
                    "pipeline.",
                )
                return

            engine_health = await asyncio.to_thread(
                inspect_ai_toolkit_engine, config.ai_toolkit_path
            )
            resolved_py, uses_dedicated_venv, venv_dir = _ai_toolkit_pkg.resolve_ai_toolkit_python(
                run_py.parent
            )
            if resolved_py is None or not engine_health.ready:
                missing_str = ", ".join(engine_health.missing_packages)
                detail = (
                    f"Missing required packages: {missing_str}."
                    if missing_str
                    else "No isolated Python environment was found for ai-toolkit."
                )
                await _fail_job(
                    manager,
                    job_id,
                    f"ostris/ai-toolkit environment at {run_py.parent} is not ready. {detail} "
                    "Use 'Install / Repair Dependencies' in Training Studio.",
                )
                return

            runner_py = str(resolved_py)
            with active.lock:
                active.is_rocm = engine_health.torch_rocm_available
            venv_kind = "dedicated ai-toolkit .venv" if uses_dedicated_venv else "shared ml-venv"
            manager._emit_log(
                job_id,
                f"[LoRA Studio] Launching ({venv_kind}): {runner_py} {run_py} {config_file}",
            )
            loop = asyncio.get_running_loop()
            rc = await asyncio.to_thread(
                manager._run_ai_toolkit_subprocess,
                loop,
                job_id,
                active,
                runner_py,
                venv_dir,
                run_py,
                config_file,
                work_dir,
            )
            artifact = await asyncio.to_thread(_find_latest_safetensors, work_dir)
        with active.lock:
            was_cancelled = active.cancelled
        if was_cancelled:
            await asyncio.to_thread(
                manager._update_job_fields,
                job_id,
                status="stopped",
                output_path=str(artifact) if artifact else None,
                finished_at=_now_iso(),
            )
            manager._broadcast(job_id, {"type": "status", "status": "stopped"})
        elif rc == 0:
            await asyncio.to_thread(
                manager._update_job_fields,
                job_id,
                status="completed",
                current_step=config.steps,
                output_path=str(artifact) if artifact else None,
                finished_at=_now_iso(),
            )
            manager._broadcast(job_id, {"type": "status", "status": "completed"})
        else:
            err = format_subprocess_exit_error(rc, list(active.logs))
            manager._emit_log(job_id, f"[Error] {err}")
            await asyncio.to_thread(
                manager._update_job_fields,
                job_id,
                status="failed",
                error_message=err,
                output_path=str(artifact) if artifact else None,
                finished_at=_now_iso(),
            )
            manager._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
    except Exception as exc:
        err = format_exception(exc)
        manager._emit_log(job_id, f"[Error] {err}")
        await asyncio.to_thread(
            manager._update_job_fields,
            job_id,
            status="failed",
            error_message=err,
            finished_at=_now_iso(),
        )
        manager._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
    finally:
        with active.lock:
            active.process = None
