from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

import yaml
from PIL import Image, ImageOps

from backend.dataset import service as dataset_service
from backend.dataset.video_ops import export_video_clip_for_training
from backend.path_safety import resolve_local_user_path
from backend.runners.diagnostics import find_cached_base_model, is_hf_repo_id
from backend.runners.engine_installer import resolve_ai_toolkit_dir
from backend.runners.registry import get_base_models, resolve_toolkit_template
from backend.runners.schedule import resolve_checkpoint_schedule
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


def is_video_training_config(config: TrainingConfig) -> bool:
    """Return True when the training config targets a video LoRA architecture."""
    model_meta = get_base_models()[config.base_model]
    if model_meta.modality == "video" or model_meta.memory_class == "video":
        return True
    if config.base_model == "custom":
        _, tpl = resolve_toolkit_template(model_meta, config.custom_model_arch)
        return tpl.default_num_frames is not None
    return False


def _resolve_video_sample_size(
    default_w: int,
    default_h: int,
    config: TrainingConfig,
) -> tuple[int, int]:
    """Compute 16-pixel-aligned landscape sample dimensions for video validation clips."""
    target_h = default_h
    if config.resolution:
        min_res = min(config.resolution)
        max_res = max(config.resolution)
        desired_h = min_res if config.low_vram else max_res
        target_h = min(default_h, max(256, desired_h))
    aspect = default_w / max(default_h, 1)
    width = max(256, int(round((target_h * aspect) / 16.0)) * 16)
    height = max(256, int(round(target_h / 16.0)) * 16)
    return width, height


def build_ai_toolkit_yaml(
    config: TrainingConfig,
    dataset_export_dir: str,
    output_dir: str,
) -> YamlPreviewResponse:
    """Translate clean Pydantic TrainingConfig into a valid ostris/ai-toolkit YAML."""
    model_meta = get_base_models()[config.base_model]
    _, tpl = resolve_toolkit_template(model_meta, config.custom_model_arch)
    model_path = _resolve_model_name_or_path(config, model_meta.hf_repo)
    is_video = is_video_training_config(config)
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
    if is_video:
        if not config.quantize and vram_gb < 28:
            warnings.append(f"{model_meta.name} without quantization usually exceeds 24 GB VRAM.")
        if sys_info.memory.total_mb < (model_meta.min_ram_gb * 1024 - 2048):
            ram_gb = sys_info.memory.total_mb / 1024.0
            warnings.append(
                f"{model_meta.name} needs ~{model_meta.min_ram_gb} GB system RAM to load & "
                f"quantize weights (detected {ram_gb:.1f} GB RAM)."
            )
        if config.video_num_frames > 49 and 0 < vram_gb < 22:
            warnings.append(
                f"Training with {config.video_num_frames} frames increases OOM risk on <24 GB VRAM."
            )
    elif model_meta.memory_class == "heavy" and not config.quantize and vram_gb < 22:
        warnings.append(f"{model_meta.name} without quantization usually exceeds 16 GB VRAM.")
    if (
        not is_video
        and model_meta.memory_class == "heavy"
        and model_meta.min_ram_gb > 16
        and sys_info.memory.total_mb < (model_meta.min_ram_gb * 1024 - 2048)
    ):
        ram_gb = sys_info.memory.total_mb / 1024.0
        warnings.append(
            f"{model_meta.name} needs ~{model_meta.min_ram_gb} GB system RAM to load & quantize "
            f"(detected {ram_gb:.1f} GB RAM). Use FLUX.1-dev (Low-RAM FP8), "
            "SDXL 1.0 Base, or increase pagefile size."
        )

    prompts = [p.strip() for p in config.sample_prompts if p.strip()]
    if config.trigger_word.strip():
        tw = config.trigger_word.strip()
        prompts = [p if tw.lower() in p.lower() else f"{tw}, {p}" for p in prompts]

    safe_model_kwargs = {k: v for k, v in tpl.model_kwargs.items() if k != "name_or_path"}
    model_section: dict[str, Any] = {
        **safe_model_kwargs,
        "name_or_path": model_path,
        "quantize": config.quantize,
        "low_vram": config.low_vram,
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
        "train_unet": True,
        "train_text_encoder": False,
        "noise_scheduler": tpl.noise_scheduler,
        "ema_config": {"use_ema": not config.low_vram, "ema_decay": 0.99},
        **tpl.train_kwargs,
        "batch_size": config.batch_size,
        "steps": config.steps,
        "gradient_accumulation_steps": config.gradient_accumulation,
        "gradient_checkpointing": config.gradient_checkpointing,
        "optimizer": config.optimizer,
        "lr": config.learning_rate,
        "dtype": config.dtype,
    }
    schedule = resolve_checkpoint_schedule(config)
    sampling_disabled = (
        config.preview_mode in ("post_training", "off")
        or not model_meta.supports_in_training_sampling
    )
    if sampling_disabled:
        train_section["disable_sampling"] = True
    elif config.low_vram:
        train_section["skip_first_sample"] = True
    # Some architectures (e.g. SDXL) replace unloaded text encoders with FakeTextEncoder,
    # which breaks in-training sampling pipelines. Only enable caching when sampling is
    # disabled if the model template declares supports_text_embedding_cache_when_sampling_disabled.
    allow_text_embed_cache = tpl.supports_text_embedding_cache or (
        sampling_disabled and tpl.supports_text_embedding_cache_when_sampling_disabled
    )
    if config.cache_text_embeddings and allow_text_embed_cache:
        train_section["cache_text_embeddings"] = True

    if is_video:
        sample_width, sample_height = _resolve_video_sample_size(
            tpl.default_sample_width or 832,
            tpl.default_sample_height or 480,
            config,
        )
    elif config.resolution:
        sample_height = min(config.resolution) if config.low_vram else max(config.resolution)
        sample_width = sample_height
    else:
        sample_height = 512 if config.low_vram else 1024
        sample_width = sample_height
    guidance_scale: int | float = (
        int(tpl.guidance_scale) if float(tpl.guidance_scale).is_integer() else tpl.guidance_scale
    )

    safe_dataset_kwargs = {k: v for k, v in tpl.dataset_kwargs.items() if k != "folder_path"}
    dataset_entry: dict[str, Any] = {
        **safe_dataset_kwargs,
        "folder_path": dataset_export_dir,
        "caption_ext": "txt",
        "caption_dropout_rate": 0.05,
        "shuffle_tokens": False,
        "cache_latents_to_disk": config.video_cache_latents if is_video else True,
        "resolution": config.resolution,
    }
    if is_video:
        dataset_entry["num_frames"] = config.video_num_frames
        dataset_entry["shrink_video_to_frames"] = config.shrink_video_to_frames

    sample_entry: dict[str, Any] = {
        "neg": "",
        **tpl.sample_kwargs,
        "sampler": tpl.sampler,
        "sample_every": schedule.sample_every,
        "width": sample_width,
        "height": sample_height,
        "prompts": prompts,
        "seed": config.seed,
        "walk_seed": True,
        "guidance_scale": guidance_scale,
        "sample_steps": tpl.sample_steps,
    }
    if is_video:
        sample_entry["num_frames"] = config.sample_num_frames
        sample_entry["fps"] = config.sample_fps

    network_entry: dict[str, Any] = {
        "type": "lora",
        **tpl.network_kwargs,
        "linear": config.lora_rank,
        "linear_alpha": config.lora_alpha,
    }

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
                    "network": network_entry,
                    "save": {
                        "dtype": "float16",
                        "save_every": schedule.save_every,
                        "max_step_saves_to_keep": schedule.max_step_saves_to_keep,
                    },
                    "datasets": [dataset_entry],
                    "train": train_section,
                    "model": model_section,
                    "sample": sample_entry,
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
    *,
    target_fps: int | None = None,
) -> int:
    """Export non-excluded dataset images or video clips + .txt captions."""
    export_dir.mkdir(parents=True, exist_ok=True)
    ds = dataset_service.get_dataset(dataset_id)
    is_video = ds is not None and ds.modality == "video"
    items = [it for it in dataset_service.list_items(dataset_id) if it.status != "excluded"]
    if not items:
        label = "video clips" if is_video else "images"
        raise ValueError(f"Dataset has no active {label} to export.")

    exported = 0
    tw = trigger_word.strip()

    if is_video:
        for idx, item in enumerate(items, start=1):
            src = Path(item.source_path)
            if not src.is_file():
                continue

            stem = f"{idx:04d}_{_slugify(src.stem)}"
            ext = src.suffix.lower()
            needs_trim = bool(item.is_trimmed and item.duration_sec)
            needs_fps = bool(target_fps and item.fps and abs(item.fps - target_fps) > 0.5)
            needs_transcode = ext not in {".mp4", ".mov", ".webm"}
            if needs_trim or needs_fps or needs_transcode:
                dst_vid = export_dir / f"{stem}.mp4"
                export_video_clip_for_training(
                    src,
                    dst_vid,
                    start_sec=item.trim_start_sec if needs_trim else None,
                    end_sec=item.trim_end_sec if needs_trim else None,
                    target_fps=target_fps if needs_fps else None,
                )
            else:
                shutil.copy2(src, export_dir / f"{stem}{ext}")

            caption = item.caption.strip()
            if tw and tw.lower() not in caption.lower():
                caption = f"{tw}, {caption}" if caption else tw

            (export_dir / f"{stem}.txt").write_text(caption, encoding="utf-8")
            exported += 1

        if exported == 0:
            raise ValueError("No valid source video files could be exported.")
        return exported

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
