from __future__ import annotations

import asyncio
import json
import math
import subprocess
from pathlib import Path
from typing import TYPE_CHECKING

from PIL import Image, ImageDraw

from backend.dataset.video_media import ffmpeg_subprocess_kwargs, resolve_ffmpeg_binaries
from backend.path_safety import safe_subpath
from backend.runners.ai_toolkit.config_builder import _slugify, is_video_training_config
from backend.runners.ai_toolkit.storage import _now_iso
from backend.runners.schemas import SampleImage, TrainingConfig

if TYPE_CHECKING:
    from backend.runners.ai_toolkit.manager import TrainingManager, _ActiveJob


def create_dry_run_sample(path: Path, name: str, step: int, loss: float) -> None:
    img = Image.new("RGB", (512, 512), color=(24, 24, 30))
    draw = ImageDraw.Draw(img)
    accent = (80 + (step % 140), 140, 220)
    draw.rectangle([28, 28, 484, 484], outline=accent, width=4)
    draw.text((48, 56), "LoRA Studio Dry-Run Sample", fill=(240, 240, 245))
    draw.text((48, 96), f"Run: {name}", fill=(180, 190, 210))
    draw.text((48, 132), f"Step: {step}", fill=accent)
    draw.text((48, 168), f"Loss: {loss:.4f}", fill=(160, 230, 180))
    img.save(path, format="PNG")


def create_dry_run_video_sample(path: Path) -> bool:
    """Create a tiny 1-second MP4 sample clip via FFmpeg for Video LoRA dry-runs."""
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        return False
    for codec in ("libx264", "mpeg4"):
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=duration=1:size=480x272:rate=12",
                "-c:v",
                codec,
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(path),
            ],
            shell=False,
            timeout=30,
            **ffmpeg_subprocess_kwargs(),
        )
        if proc.returncode == 0 and path.is_file() and path.stat().st_size > 0:
            return True
    path.unlink(missing_ok=True)
    return False


async def run_dry_run(
    manager: TrainingManager,
    job_id: str,
    config: TrainingConfig,
    work_dir: Path,
    output_dir: Path,
    active: _ActiveJob,
) -> None:
    """Run a lightweight end-to-end pipeline verification without GPU weights."""
    samples_dir = safe_subpath(output_dir, _slugify(config.name), "samples")
    samples_dir.mkdir(parents=True, exist_ok=True)
    is_video = is_video_training_config(config)
    total = config.steps
    num_ticks = 20
    step_inc = max(1, total // num_ticks)

    manager._emit_log(job_id, "[Dry-Run] Validated exported dataset and ai-toolkit YAML config.")
    for tick in range(1, num_ticks + 1):
        if active.cancelled:
            await asyncio.to_thread(
                manager._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
            )
            manager._broadcast(job_id, {"type": "status", "status": "stopped"})
            return
        await asyncio.sleep(0.25)
        step = min(total, tick * step_inc)
        if tick == num_ticks:
            step = total
        loss = round(
            0.45 * math.exp(-2.1 * (step / max(total, 1))) + 0.045 + 0.012 * math.sin(tick), 4
        )
        rate = 1.85
        remaining = num_ticks - tick
        line = (
            f"{step}/{total} [00:{tick:02d}<00:{remaining:02d}, "
            f"{rate:.2f}it/s, lr: {config.learning_rate:.1e} loss: {loss:.4f}]"
        )
        manager._emit_log(job_id, line)
        point = await asyncio.to_thread(
            manager._record_metric, job_id, step, total, loss, config.learning_rate, rate
        )
        manager._broadcast(
            job_id,
            {
                "type": "metric",
                "metric": point.model_dump(),
                "current_step": step,
                "total_steps": total,
                "steps_per_sec": rate,
            },
        )
        if tick in (5, 10, 15, 20):
            if is_video:
                video_file = samples_dir / f"sample_step_{step:05d}.mp4"
                created_video = await asyncio.to_thread(create_dry_run_video_sample, video_file)
                if created_video:
                    sample = SampleImage(
                        filename=video_file.name,
                        step=step,
                        url=f"/api/training/jobs/{job_id}/samples/{video_file.name}",
                        media_type="video",
                        created_at=_now_iso(),
                    )
                    manager._broadcast(job_id, {"type": "sample", "sample": sample.model_dump()})
                    continue
            sample_file = samples_dir / f"sample_step_{step:05d}.png"
            await asyncio.to_thread(create_dry_run_sample, sample_file, config.name, step, loss)
            sample = SampleImage(
                filename=sample_file.name,
                step=step,
                url=f"/api/training/jobs/{job_id}/samples/{sample_file.name}",
                media_type="image",
                created_at=_now_iso(),
            )
            manager._broadcast(job_id, {"type": "sample", "sample": sample.model_dump()})

    # Write a minimal valid safetensors header file (8-byte header len + JSON metadata)
    artifact_path = output_dir / _slugify(config.name) / f"{_slugify(config.name)}.safetensors"
    header = json.dumps(
        {
            "__metadata__": {
                "lora_studio_dry_run": "true",
                "base_model": config.base_model,
                "trigger_word": config.trigger_word,
                "rank": str(config.lora_rank),
            }
        }
    ).encode("utf-8")
    await asyncio.to_thread(artifact_path.write_bytes, len(header).to_bytes(8, "little") + header)

    manager._emit_log(job_id, f"[Dry-Run] Saved checkpoint artifact: {artifact_path.name}")
    await asyncio.to_thread(
        manager._update_job_fields,
        job_id,
        status="completed",
        current_step=total,
        output_path=str(artifact_path),
        finished_at=_now_iso(),
    )
    manager._broadcast(job_id, {"type": "status", "status": "completed"})
