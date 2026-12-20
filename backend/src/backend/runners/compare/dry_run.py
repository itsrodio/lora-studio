"""Deterministic dry-run media generator for post-training checkpoint comparison."""

from __future__ import annotations

import asyncio
import hashlib
import textwrap
from collections.abc import Callable
from pathlib import Path

from PIL import Image, ImageDraw

from backend.runners.ai_toolkit.dry_run import create_dry_run_video_sample
from backend.runners.compare.schemas import ComparisonItem


def _color_from_key(key: str) -> tuple[int, int, int]:
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return (60 + digest[0] % 140, 70 + digest[1] % 140, 90 + digest[2] % 140)


def create_dry_run_comparison_image(
    path: Path,
    *,
    run_name: str,
    checkpoint_label: str,
    step: int | None,
    seed: int,
    prompt: str,
    width: int = 512,
    height: int = 512,
) -> None:
    """Render a deterministic PNG card visualizing checkpoint + prompt comparison output."""
    accent = _color_from_key(f"{checkpoint_label}:{step}:{seed}:{prompt}")
    bg_seed = _color_from_key(f"{checkpoint_label}:{step}")
    bg = (
        max(16, bg_seed[0] // 5),
        max(18, bg_seed[1] // 5),
        max(22, bg_seed[2] // 5),
    )
    img = Image.new("RGB", (width, height), color=bg)
    draw = ImageDraw.Draw(img)

    margin = max(16, min(width, height) // 18)
    draw.rectangle([margin, margin, width - margin, height - margin], outline=accent, width=4)

    # Simple visual swatch reflecting checkpoint progression
    swatch_top = margin + 150
    swatch_bottom = min(height - margin - 20, swatch_top + max(60, height // 4))
    if swatch_bottom > swatch_top:
        draw.rectangle(
            [margin + 24, swatch_top, width - margin - 24, swatch_bottom],
            fill=accent,
            outline=(230, 230, 240),
            width=1,
        )

    step_text = "Base (no LoRA)" if step is None else f"Step {step}"
    draw.text((margin + 18, margin + 18), "Dry-Run Comparison Preview", fill=(235, 238, 245))
    draw.text((margin + 18, margin + 44), f"Run: {run_name}", fill=(185, 195, 210))
    draw.text(
        (margin + 18, margin + 70),
        f"Checkpoint: {checkpoint_label} ({step_text})",
        fill=accent,
    )
    draw.text((margin + 18, margin + 96), f"Seed: {seed}", fill=(170, 225, 190))

    wrapped = textwrap.wrap(prompt, width=max(24, width // 10))[:4]
    y = margin + 122
    for line in wrapped:
        draw.text((margin + 18, y), line, fill=(220, 224, 232))
        y += 16

    img.save(path, format="PNG")


async def run_dry_run_comparison(
    *,
    job_id: str,
    run_id: str,
    run_name: str,
    run_dir: Path,
    items: list[ComparisonItem],
    is_video: bool,
    width: int,
    height: int,
    is_cancelled: Callable[[], bool],
    on_item_update: Callable[[ComparisonItem], None],
) -> None:
    """Execute dry-run comparison sequentially, emitting progress updates per item."""
    run_dir.mkdir(parents=True, exist_ok=True)
    for item in items:
        if is_cancelled():
            return
        running = item.model_copy(update={"status": "running", "error": None})
        on_item_update(running)
        await asyncio.sleep(0.08)
        if is_cancelled():
            return

        try:
            if is_video:
                video_name = f"{item.id}.mp4"
                video_path = run_dir / video_name
                ok = await asyncio.to_thread(create_dry_run_video_sample, video_path)
                if ok:
                    done = running.model_copy(
                        update={
                            "status": "ready",
                            "media_type": "video",
                            "filename": video_name,
                            "url": (
                                f"/api/training/jobs/{job_id}/compare/media/{run_id}/{video_name}"
                            ),
                        }
                    )
                    on_item_update(done)
                    continue

            img_name = f"{item.id}.png"
            img_path = run_dir / img_name
            await asyncio.to_thread(
                create_dry_run_comparison_image,
                img_path,
                run_name=run_name,
                checkpoint_label=item.checkpoint_label,
                step=item.step,
                seed=item.seed,
                prompt=item.prompt,
                width=min(768, max(256, width)),
                height=min(768, max(256, height)),
            )
            done = running.model_copy(
                update={
                    "status": "ready",
                    "media_type": "image",
                    "filename": img_name,
                    "url": f"/api/training/jobs/{job_id}/compare/media/{run_id}/{img_name}",
                }
            )
            on_item_update(done)
        except Exception as exc:
            failed = running.model_copy(update={"status": "failed", "error": str(exc)[:300]})
            on_item_update(failed)


__all__ = ["create_dry_run_comparison_image", "run_dry_run_comparison"]
