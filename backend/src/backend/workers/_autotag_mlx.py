"""Apple Silicon MLX VLM 4-bit inference backend (via mlx-vlm) for autotag_worker."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any

from PIL import Image

try:
    from backend.workers._autotag_utils import (
        _build_vlm_prompt,
        _format_caption,
        _load_item_image,
    )
    from backend.workers._common import emit
except ImportError:
    from _autotag_utils import (  # type: ignore[no-redef]
        _build_vlm_prompt,
        _format_caption,
        _load_item_image,
    )
    from _common import emit  # type: ignore[no-redef]

MLX_QWEN_4BIT_REPOS: dict[str, str] = {
    "Qwen/Qwen2.5-VL-3B-Instruct": "mlx-community/Qwen2.5-VL-3B-Instruct-4bit",
    "Qwen/Qwen2.5-VL-7B-Instruct": "mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
}


def resolve_mlx_vlm_repo(model_id: str) -> str:
    """Map standard Qwen2.5-VL Hugging Face repo IDs to 4-bit MLX community weights."""
    cleaned = model_id.strip()
    if cleaned in MLX_QWEN_4BIT_REPOS:
        return MLX_QWEN_4BIT_REPOS[cleaned]
    return cleaned


def _run_qwen25vl_mlx(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str = "Qwen/Qwen2.5-VL-3B-Instruct",
) -> None:
    from mlx_vlm import generate, load  # type: ignore[import-not-found]
    from mlx_vlm.prompt_utils import apply_chat_template  # type: ignore[import-not-found]
    from mlx_vlm.utils import load_config  # type: ignore[import-not-found]

    raw_model_id = str(cfg.get("hf_model_id") or default_model_id)
    mlx_repo = resolve_mlx_vlm_repo(raw_model_id)
    emit({"type": "status", "message": f"Loading {mlx_repo} (4-bit MLX on Apple Silicon)..."})

    model, processor = load(mlx_repo)
    model_config = load_config(mlx_repo)

    style = cfg.get("prompt_style", "detailed")
    if style == "booru_tags":
        default_prompt = "List 12 to 20 concise comma-separated descriptive tags for this photo."
    elif style == "concise":
        default_prompt = "Write a single concise sentence describing this photo for LoRA training."
    else:
        default_prompt = (
            "Write a detailed, objective caption of this photo covering subject, pose, clothing, "
            "background, lighting, and camera framing for LoRA training."
        )
    prompt = _build_vlm_prompt(cfg, default_prompt)
    formatted_prompt = apply_chat_template(processor, model_config, prompt, num_images=1)

    total = len(items)
    emit({"type": "status", "message": f"MLX model loaded. Captioning 1/{total}..."})

    with tempfile.TemporaryDirectory(prefix="lora_studio_mlx_") as tmp_dir:
        tmp_img_path = Path(tmp_dir) / "input.png"
        for idx, item in enumerate(items, start=1):
            emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
            image = _load_item_image(item)
            image.thumbnail((768, 768), Image.Resampling.LANCZOS)
            image.save(tmp_img_path, format="PNG")

            output = generate(
                model,
                processor,
                formatted_prompt,
                [str(tmp_img_path)],
                max_tokens=160,
                verbose=False,
            )
            raw_caption = str(getattr(output, "text", output))
            caption = _format_caption(
                raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases")
            )
            emit(
                {
                    "type": "item",
                    "item_id": item["id"],
                    "caption": caption,
                    "processed": idx,
                    "total": total,
                }
            )


__all__ = ["MLX_QWEN_4BIT_REPOS", "_run_qwen25vl_mlx", "resolve_mlx_vlm_repo"]
