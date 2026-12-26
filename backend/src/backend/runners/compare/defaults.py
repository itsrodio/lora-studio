"""Pure defaults, label formatting, and atomic manifest persistence for comparisons."""

from __future__ import annotations

import contextlib
import os
import shutil
import uuid
from pathlib import Path
from typing import Any

import yaml

from backend.path_safety import safe_subpath
from backend.runners.ai_toolkit.config_builder import is_video_training_config
from backend.runners.compare.schemas import (
    ComparisonItem,
    TrainingComparisonStartRequest,
    TrainingComparisonState,
)
from backend.runners.registry import get_base_models
from backend.runners.schemas import TrainingJob


def checkpoint_label(filename: str, step: int | None, is_final: bool) -> str:
    if is_final and step is not None:
        return f"Step {step} (Final)"
    if is_final:
        return "Final"
    if step is not None:
        return f"Step {step}"
    return Path(filename).stem


def read_sample_defaults_from_yaml(yaml_text: str) -> dict[str, Any]:
    if not yaml_text.strip():
        return {}
    try:
        parsed = yaml.safe_load(yaml_text)
        if isinstance(parsed, dict):
            procs = (parsed.get("config") or {}).get("process") or []
            if procs and isinstance(procs[0], dict):
                sample = procs[0].get("sample")
                if isinstance(sample, dict):
                    return sample
    except yaml.YAMLError:
        pass
    return {}


def default_prompts_for_job(job: TrainingJob) -> list[str]:
    raw = [p.strip() for p in job.config.sample_prompts if p.strip()]
    if not raw:
        tpl = get_base_models()[job.base_model].toolkit
        raw = list(tpl.default_sample_prompts) or [
            "studio portrait photo, natural lighting, sharp focus",
            "candid outdoor photograph, golden hour, 85mm lens",
        ]
    tw = job.config.trigger_word.strip()
    if tw:
        return [p if tw.lower() in p.lower() else f"{tw}, {p}" for p in raw]
    return raw


def resolve_generation_defaults(job: TrainingJob) -> dict[str, Any]:
    tpl = get_base_models()[job.base_model].toolkit
    sample_yaml = read_sample_defaults_from_yaml(job.yaml_config)
    is_video = is_video_training_config(job.config)

    default_res = (
        (min(job.config.resolution) if job.config.low_vram else max(job.config.resolution))
        if job.config.resolution
        else (512 if job.config.low_vram else 1024)
    )
    width = int(sample_yaml.get("width") or (tpl.default_sample_width if is_video else default_res))
    height = int(
        sample_yaml.get("height") or (tpl.default_sample_height if is_video else default_res)
    )
    sample_steps = int(sample_yaml.get("sample_steps") or tpl.sample_steps or 20)
    guidance_scale = float(
        sample_yaml["guidance_scale"]
        if sample_yaml.get("guidance_scale") is not None
        else tpl.guidance_scale
    )
    num_frames = int(sample_yaml.get("num_frames") or job.config.sample_num_frames or 41)
    fps = int(sample_yaml.get("fps") or job.config.sample_fps or 16)
    sampler = str(sample_yaml.get("sampler") or tpl.sampler or "euler_a")
    return {
        "width": width,
        "height": height,
        "sample_steps": sample_steps,
        "guidance_scale": guidance_scale,
        "num_frames": num_frames if is_video else None,
        "fps": fps if is_video else None,
        "sampler": sampler,
        "is_video": is_video,
    }


def build_idle_state(job: TrainingJob) -> TrainingComparisonState:
    defaults = resolve_generation_defaults(job)
    return TrainingComparisonState(
        job_id=job.id,
        status="idle",
        prompts=default_prompts_for_job(job),
        checkpoint_filenames=[cp.filename for cp in job.checkpoints],
        include_base=False,
        seed=job.config.seed,
        sample_steps=defaults["sample_steps"],
        guidance_scale=defaults["guidance_scale"],
        width=defaults["width"],
        height=defaults["height"],
        num_frames=defaults["num_frames"],
        fps=defaults["fps"],
    )


def persist_manifest(work_dir: Path, state: TrainingComparisonState) -> None:
    comp_dir = safe_subpath(work_dir, "comparisons")
    comp_dir.mkdir(parents=True, exist_ok=True)
    manifest = comp_dir / "manifest.json"
    tmp_path = comp_dir / f".manifest.{uuid.uuid4().hex[:8]}.tmp"
    try:
        tmp_path.write_text(state.model_dump_json(indent=2), encoding="utf-8")
        os.replace(tmp_path, manifest)
    except OSError:
        with contextlib.suppress(OSError):
            tmp_path.unlink(missing_ok=True)


def load_manifest(work_dir: Path) -> TrainingComparisonState | None:
    manifest = work_dir / "comparisons" / "manifest.json"
    if not manifest.is_file():
        return None
    try:
        return TrainingComparisonState.model_validate_json(manifest.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return None


def cleanup_old_runs(work_dir: Path, keep_run_id: str) -> None:
    comp_dir = work_dir / "comparisons"
    if not comp_dir.is_dir():
        return
    for entry in comp_dir.iterdir():
        if entry.is_dir() and entry.name != keep_run_id:
            with contextlib.suppress(OSError):
                shutil.rmtree(entry, ignore_errors=True)


def build_initial_run_state(
    job: TrainingJob,
    req: TrainingComparisonStartRequest,
    *,
    run_id: str,
    updated_at: str,
) -> tuple[TrainingComparisonState, dict[str, Any]]:
    """Validate request targets and build the initial running TrainingComparisonState."""
    prompts = [p.strip() for p in req.prompts if p.strip()]
    if not prompts:
        raise ValueError("Enter at least one prompt to generate comparison previews.")

    ckpt_by_name = {cp.filename: cp for cp in job.checkpoints}
    if req.checkpoint_filenames:
        selected_names = list(dict.fromkeys(req.checkpoint_filenames))
        missing = [n for n in selected_names if n not in ckpt_by_name]
        if missing:
            raise ValueError(f"Checkpoint(s) not found: {', '.join(missing)}")
    else:
        selected_names = [cp.filename for cp in job.checkpoints]

    if not req.include_base and not selected_names:
        raise ValueError("Select at least one checkpoint or enable 'Include Base Model'.")

    defaults = resolve_generation_defaults(job)
    width = int(req.width or defaults["width"])
    height = int(req.height or defaults["height"])
    sample_steps = int(req.sample_steps or defaults["sample_steps"])
    guidance_scale = float(
        req.guidance_scale if req.guidance_scale is not None else defaults["guidance_scale"]
    )
    num_frames = (
        int(req.num_frames or defaults["num_frames"] or 41) if defaults["is_video"] else None
    )
    fps = int(req.fps or defaults["fps"] or 16) if defaults["is_video"] else None

    targets: list[tuple[bool, str | None, str, int | None]] = []
    if req.include_base:
        targets.append((True, None, "Base (No LoRA)", None))
    for name in selected_names:
        cp = ckpt_by_name[name]
        targets.append(
            (False, cp.filename, checkpoint_label(cp.filename, cp.step, cp.is_final), cp.step)
        )

    items = [
        ComparisonItem(
            id=f"c{t_idx:02d}_p{p_idx:02d}",
            checkpoint_filename=ckpt_name,
            checkpoint_label=label,
            step=step,
            is_base=is_base,
            prompt_index=p_idx,
            prompt=prompt,
            seed=int(req.seed) + p_idx,
            status="pending",
            media_type="video" if defaults["is_video"] else "image",
        )
        for t_idx, (is_base, ckpt_name, label, step) in enumerate(targets)
        for p_idx, prompt in enumerate(prompts)
    ]

    state = TrainingComparisonState(
        job_id=job.id,
        run_id=run_id,
        status="running",
        progress=0,
        completed_items=0,
        total_items=len(items),
        message="Starting checkpoint comparison...",
        prompts=prompts,
        checkpoint_filenames=selected_names,
        include_base=req.include_base,
        seed=req.seed,
        sample_steps=sample_steps,
        guidance_scale=guidance_scale,
        width=width,
        height=height,
        num_frames=num_frames,
        fps=fps,
        items=items,
        updated_at=updated_at,
    )
    return state, defaults


__all__ = [
    "build_idle_state",
    "build_initial_run_state",
    "checkpoint_label",
    "cleanup_old_runs",
    "default_prompts_for_job",
    "load_manifest",
    "persist_manifest",
    "read_sample_defaults_from_yaml",
    "resolve_generation_defaults",
]
