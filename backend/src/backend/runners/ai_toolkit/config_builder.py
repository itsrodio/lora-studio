from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml
from PIL import Image, ImageOps

from backend.dataset import service as dataset_service
from backend.path_safety import resolve_local_user_path
from backend.runners.diagnostics import find_cached_base_model, is_hf_repo_id
from backend.runners.engine_installer import resolve_ai_toolkit_dir
from backend.runners.registry import BASE_MODELS, resolve_toolkit_template
from backend.runners.schemas import TrainingConfig, YamlPreviewResponse
from backend.system.profiler import collect_system_info


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip()).strip("_")
    return slug[:60] or "lora_run"


def _resolve_model_name_or_path(config: TrainingConfig, default_hf_repo: str) -> str:
    raw_custom = (config.custom_model_path or "").strip()
    if raw_custom:
        if is_hf_repo_id(raw_custom):
            return find_cached_base_model(raw_custom) or raw_custom
        return str(resolve_local_user_path(raw_custom))
    if default_hf_repo:
        return find_cached_base_model(default_hf_repo) or default_hf_repo
    raise ValueError(
        "Custom base model requires custom_model_path "
        "(local .safetensors/Diffusers path or HF repo ID)."
    )


def build_ai_toolkit_yaml(
    config: TrainingConfig,
    dataset_export_dir: str,
    output_dir: str,
) -> YamlPreviewResponse:
    """Translate clean Pydantic TrainingConfig into a valid ostris/ai-toolkit YAML."""
    model_meta = BASE_MODELS[config.base_model]
    effective_arch, tpl = resolve_toolkit_template(model_meta, config.custom_model_arch)
    model_path = _resolve_model_name_or_path(config, model_meta.hf_repo)
    job_slug = _slugify(config.name)
    warnings: list[str] = []

    sys_info = collect_system_info()
    vram_gb = (sys_info.gpus[0].vram_total_mb / 1024.0) if sys_info.gpus else 0.0
    if sys_info.gpus and vram_gb < model_meta.min_vram_gb:
        warnings.append(
            f"{model_meta.name} typically recommends {model_meta.min_vram_gb} GB VRAM "
            f"(detected {vram_gb:.1f} GB). Quantization and low_vram offloading are advised."
        )
    if sys_info.gpus and config.dtype == "bf16" and not sys_info.gpus[0].supports_bf16:
        warnings.append("Detected GPU does not support native bf16; consider switching to fp16.")
    if effective_arch == "flux" and not config.quantize and vram_gb < 22:
        warnings.append("FLUX.1 without quantization usually exceeds 16 GB VRAM.")
    if (
        effective_arch == "flux"
        and model_meta.min_ram_gb > 16
        and sys_info.memory.total_mb < (model_meta.min_ram_gb * 1024 - 2048)
    ):
        ram_gb = sys_info.memory.total_mb / 1024.0
        warnings.append(
            f"FLUX.1 needs ~{model_meta.min_ram_gb} GB system RAM to load & quantize its "
            f"transformer (detected {ram_gb:.1f} GB RAM). Use FLUX.1-dev (Low-RAM FP8), "
            "SDXL 1.0 Base, or increase pagefile size."
        )

    prompts = [p.strip() for p in config.sample_prompts if p.strip()]
    if config.trigger_word.strip():
        tw = config.trigger_word.strip()
        prompts = [p if tw.lower() in p.lower() else f"{tw}, {p}" for p in prompts]

    model_section: dict[str, Any] = {
        "name_or_path": model_path,
        "quantize": config.quantize,
        "low_vram": config.low_vram,
        **tpl.model_kwargs,
    }
    if config.quantize:
        if tpl.qtype:
            model_section["qtype"] = tpl.qtype
        if tpl.quantize_te:
            model_section["quantize_te"] = True
        if tpl.qtype_te:
            model_section["qtype_te"] = tpl.qtype_te
    if config.low_vram and tpl.supports_layer_offloading:
        model_section["layer_offloading"] = True

    train_section: dict[str, Any] = {
        "batch_size": config.batch_size,
        "steps": config.steps,
        "gradient_accumulation_steps": config.gradient_accumulation,
        "train_unet": True,
        "train_text_encoder": False,
        "gradient_checkpointing": config.gradient_checkpointing,
        "noise_scheduler": tpl.noise_scheduler,
        "optimizer": config.optimizer,
        "lr": config.learning_rate,
        "ema_config": {"use_ema": not config.low_vram, "ema_decay": 0.99},
        "dtype": config.dtype,
    }
    if config.low_vram:
        train_section["skip_first_sample"] = True
    # ai-toolkit replaces unloaded text encoders with FakeTextEncoder, which breaks
    # StableDiffusionXLPipeline sampling (missing text_encoder_2.config.projection_dim).
    if config.cache_text_embeddings and tpl.supports_text_embedding_cache:
        train_section["cache_text_embeddings"] = True

    if config.resolution:
        sample_height = min(config.resolution) if config.low_vram else max(config.resolution)
    else:
        sample_height = 512 if config.low_vram else 1024
    sample_width = sample_height
    guidance_scale: int | float = (
        int(tpl.guidance_scale) if float(tpl.guidance_scale).is_integer() else tpl.guidance_scale
    )

    payload = {
        "job": "extension",
        "config": {
            "name": job_slug,
            "process": [
                {
                    "type": "sd_trainer",
                    "training_folder": output_dir,
                    "device": "cuda:0",
                    "trigger_word": config.trigger_word or None,
                    "network": {
                        "type": "lora",
                        "linear": config.lora_rank,
                        "linear_alpha": config.lora_alpha,
                    },
                    "save": {
                        "dtype": "float16",
                        "save_every": config.save_every,
                        "max_step_saves_to_keep": 4,
                    },
                    "datasets": [
                        {
                            "folder_path": dataset_export_dir,
                            "caption_ext": "txt",
                            "caption_dropout_rate": 0.05,
                            "shuffle_tokens": False,
                            "cache_latents_to_disk": True,
                            "resolution": config.resolution,
                        }
                    ],
                    "train": train_section,
                    "model": model_section,
                    "sample": {
                        "sampler": tpl.sampler,
                        "sample_every": config.sample_every,
                        "width": sample_width,
                        "height": sample_height,
                        "prompts": prompts,
                        "neg": "",
                        "seed": config.seed,
                        "walk_seed": True,
                        "guidance_scale": guidance_scale,
                        "sample_steps": tpl.sample_steps,
                    },
                }
            ],
        },
        "meta": {
            "name": job_slug,
            "version": "1.0",
        },
    }

    yaml_text = yaml.safe_dump(payload, sort_keys=False, allow_unicode=True)
    return YamlPreviewResponse(yaml_content=yaml_text, warnings=warnings)


def export_dataset_for_training(
    dataset_id: str,
    export_dir: Path,
    trigger_word: str = "",
) -> int:
    """Export non-excluded dataset images (applying custom crops) + .txt captions."""
    export_dir.mkdir(parents=True, exist_ok=True)
    items = [it for it in dataset_service.list_items(dataset_id) if it.status != "excluded"]
    if not items:
        raise ValueError("Dataset has no active images to export.")

    exported = 0
    tw = trigger_word.strip()

    for idx, item in enumerate(items, start=1):
        src = Path(item.source_path)
        if not src.is_file():
            continue

        stem = f"{idx:04d}_{_slugify(src.stem)}"
        ext = (
            src.suffix.lower()
            if src.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
            else ".png"
        )
        dst_img = export_dir / f"{stem}{ext}"

        with Image.open(src) as img:
            img = ImageOps.exif_transpose(img)
            if item.crop is not None:
                left = int(round(item.crop.x * img.width))
                top = int(round(item.crop.y * img.height))
                right = int(round((item.crop.x + item.crop.width) * img.width))
                bottom = int(round((item.crop.y + item.crop.height) * img.height))
                left = max(0, min(left, img.width - 1))
                top = max(0, min(top, img.height - 1))
                right = max(left + 1, min(right, img.width))
                bottom = max(top + 1, min(bottom, img.height))
                img = img.crop((left, top, right, bottom))
            if ext in (".jpg", ".jpeg") and img.mode != "RGB":
                img = img.convert("RGB")
            img.save(dst_img)

        caption = item.caption.strip()
        if tw and tw.lower() not in caption.lower():
            caption = f"{tw}, {caption}" if caption else tw

        (export_dir / f"{stem}.txt").write_text(caption, encoding="utf-8")
        exported += 1

    if exported == 0:
        raise ValueError("No valid source image files could be exported.")
    return exported


def _resolve_ai_toolkit_run_py(custom_path: str | None) -> Path | None:
    engine_dir = resolve_ai_toolkit_dir(custom_path)
    if engine_dir is None:
        return None
    run_py = engine_dir / "run.py"
    return run_py.resolve() if run_py.is_file() else None
