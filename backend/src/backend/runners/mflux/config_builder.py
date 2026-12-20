"""JSON configuration builder for Apple Silicon mflux (mflux-train) FLUX LoRA training."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from backend.runners.schedule import resolve_checkpoint_schedule
from backend.runners.schemas import TrainingConfig, YamlPreviewResponse

_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}

MFLUX_MODEL_MAP: dict[str, str] = {
    "flux-dev": "dev",
    "flux-dev-fp8": "dev",
    "flux-schnell": "schnell",
}


def supports_mflux_base_model(base_model: str) -> bool:
    """Return True if the base model ID is supported by mflux-train."""
    return base_model in MFLUX_MODEL_MAP


def _collect_mflux_examples(dataset_dir: Path, trigger_word: str) -> list[dict[str, str]]:
    if not dataset_dir.is_dir():
        fallback = f"{trigger_word.strip()}, studio portrait" if trigger_word.strip() else "photo"
        return [{"image": "sample_0001.png", "prompt": fallback}]

    examples: list[dict[str, str]] = []
    for img_path in sorted(dataset_dir.iterdir()):
        if not img_path.is_file() or img_path.suffix.lower() not in _IMAGE_EXTS:
            continue
        txt_path = img_path.with_suffix(".txt")
        prompt = ""
        if txt_path.is_file():
            prompt = txt_path.read_text(encoding="utf-8", errors="ignore").strip()
        if not prompt:
            prompt = trigger_word.strip() or img_path.stem.replace("_", " ")
        examples.append({"image": img_path.name, "prompt": prompt})

    if not examples:
        fallback = f"{trigger_word.strip()}, studio portrait" if trigger_word.strip() else "photo"
        return [{"image": "sample_0001.png", "prompt": fallback}]
    return examples


def build_mflux_config(
    config: TrainingConfig,
    dataset_export_dir: str,
    output_dir: str,
) -> YamlPreviewResponse:
    """Build an mflux-train train.json configuration wrapped in YamlPreviewResponse."""
    warnings: list[str] = []
    mflux_model = MFLUX_MODEL_MAP.get(config.base_model)
    if mflux_model is None:
        warnings.append(
            f"mflux on Apple Silicon supports FLUX models (FLUX.1-dev, FLUX.1-schnell); "
            f"'{config.base_model}' is not supported by mflux-train."
        )
        mflux_model = "dev"

    if config.optimizer != "adamw":
        warnings.append(
            f"mflux uses AdamW on Apple Silicon; optimizer '{config.optimizer}' "
            "will be mapped to AdamW."
        )

    schedule = resolve_checkpoint_schedule(config)
    dataset_path = Path(dataset_export_dir)
    examples = _collect_mflux_examples(dataset_path, config.trigger_word)
    num_images = max(1, len(examples))
    steps_per_epoch = max(1, math.ceil(num_images / max(1, config.batch_size)))
    num_epochs = max(1, math.ceil(config.steps / steps_per_epoch))
    checkpoint_freq = max(1, math.ceil(schedule.save_every / steps_per_epoch))
    sample_freq = max(1, math.ceil(schedule.sample_every / steps_per_epoch))

    target_res = max(config.resolution) if config.resolution else 512
    target_res = max(256, min(1024, target_res))
    quantize_bits = 4 if config.quantize else 8
    validation_prompt = (
        config.sample_prompts[0]
        if config.sample_prompts
        else (f"{config.trigger_word.strip()}, studio portrait" if config.trigger_word else "photo")
    )

    instrumentation: dict[str, Any] = {"plot_frequency": 1}
    if config.preview_mode == "during":
        instrumentation["generate_image_frequency"] = sample_freq
        instrumentation["validation_prompt"] = validation_prompt

    payload: dict[str, Any] = {
        "model": mflux_model,
        "seed": config.seed,
        "steps": 4 if mflux_model == "schnell" else 20,
        "guidance": 0.0 if mflux_model == "schnell" else 3.0,
        "quantize": quantize_bits,
        "width": target_res,
        "height": target_res,
        "training_loop": {
            "num_epochs": num_epochs,
            "batch_size": 1,
        },
        "optimizer": {
            "name": "AdamW",
            "learning_rate": config.learning_rate,
        },
        "save": {
            "output_path": output_dir,
            "checkpoint_frequency": checkpoint_freq,
        },
        "instrumentation": instrumentation,
        "lora_layers": {
            "single_transformer_blocks": {
                "block_range": {"start": 0, "end": 38},
                "layer_types": [
                    "proj_out",
                    "proj_mlp",
                    "attn.to_q",
                    "attn.to_k",
                    "attn.to_v",
                ],
                "lora_rank": config.lora_rank,
            }
        },
        "examples": {
            "path": dataset_export_dir,
            "images": examples,
        },
    }

    return YamlPreviewResponse(
        yaml_content=json.dumps(payload, indent=2, ensure_ascii=False),
        warnings=warnings,
    )


__all__ = ["MFLUX_MODEL_MAP", "build_mflux_config", "supports_mflux_base_model"]
