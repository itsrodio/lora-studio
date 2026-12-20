"""Multi-frame video captioning backends (heuristic, Qwen2.5-VL, MLX, Florence-2)."""

from __future__ import annotations

import re
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops, ImageStat

try:
    from backend.dataset.video_ops import extract_video_keyframes
    from backend.workers._autotag_mlx import resolve_mlx_vlm_repo
    from backend.workers._autotag_utils import _build_vlm_prompt, _format_caption
    from backend.workers._common import (
        best_4bit_compute_dtype,
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )
except ImportError:
    _SRC_ROOT = Path(__file__).resolve().parents[2]
    import sys

    if str(_SRC_ROOT) not in sys.path:
        sys.path.insert(0, str(_SRC_ROOT))
    from backend.dataset.video_ops import extract_video_keyframes
    from backend.workers._autotag_mlx import resolve_mlx_vlm_repo
    from backend.workers._autotag_utils import _build_vlm_prompt, _format_caption
    from backend.workers._common import (
        best_4bit_compute_dtype,
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )

_UPLOAD_PREFIX_RE = re.compile(r"^[0-9a-f]{8}_", re.IGNORECASE)
_CAMERA_TOKENS = {"vid", "mov", "clip", "scene", "video", "img", "dsc", "pxl"}


def _default_video_prompt(style: str) -> str:
    if style == "concise":
        return (
            "Write a single concise sentence describing the subject, main action, and camera "
            "movement shown across these ordered video frames for Video LoRA training."
        )
    if style == "motion_focus":
        return (
            "These ordered frames come from a single video clip. Focus on describing the "
            "temporal motion, subject action progression, speed, and camera movement "
            "(pan, tilt, zoom, tracking, or static), along with essential scene context "
            "for Video LoRA training."
        )
    return (
        "These ordered frames come from a single video clip. Write a detailed, objective "
        "caption covering the subject, appearance, setting, lighting, actions over time, "
        "and camera movement for Video LoRA training."
    )


def _sample_clip_frames(
    item: dict[str, Any],
    *,
    ffmpeg_exe: str | None,
    frame_count: int,
    strategy: str,
    max_side: int = 448,
) -> tuple[list[Image.Image], list[Path], tempfile.TemporaryDirectory[str]]:
    tmp_dir = tempfile.TemporaryDirectory(prefix="lora_studio_vcap_")
    out_dir = Path(tmp_dir.name)
    start_sec = max(0.0, float(item.get("start_sec", 0.0)))
    end_sec = max(start_sec + 0.05, float(item.get("end_sec", 1.0)))
    strat = "scene" if strategy == "scene" else "uniform"
    try:
        extracted = extract_video_keyframes(
            Path(str(item["source_path"])),
            out_dir,
            count=max(2, frame_count),
            strategy=strat,
            start_sec=start_sec,
            end_sec=end_sec,
            ffmpeg_exe_override=ffmpeg_exe,
        )
        images: list[Image.Image] = []
        paths: list[Path] = []
        for png_path, _ts, _w, _h in extracted:
            with Image.open(png_path) as raw:
                img = raw.convert("RGB")
                img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
                img.save(png_path, format="PNG")
                images.append(img.copy())
                paths.append(png_path)
        return images, paths, tmp_dir
    except Exception:
        tmp_dir.cleanup()
        raise


def _heuristic_video_caption(
    item: dict[str, Any],
    frames: list[Image.Image],
    style: str,
) -> str:
    sample = frames[len(frames) // 2]
    w, h = sample.size
    ar = w / max(h, 1)
    orientation = (
        "square video frame"
        if 0.9 <= ar <= 1.1
        else ("vertical portrait framing" if ar < 0.9 else "horizontal widescreen framing")
    )
    thumbs = [f.resize((64, 64)) for f in frames]
    stat = ImageStat.Stat(thumbs[len(thumbs) // 2])
    r, g, b = stat.mean[:3]
    luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    lighting = (
        "low-key dark lighting"
        if luminance < 75
        else ("bright high-key lighting" if luminance > 180 else "balanced natural lighting")
    )
    warmth = (
        "warm color tones"
        if r - b > 18
        else ("cool color tones" if b - r > 18 else "neutral color palette")
    )

    diffs: list[float] = []
    for i in range(len(thumbs) - 1):
        diff_img = ImageChops.difference(thumbs[i], thumbs[i + 1])
        mean_diff = sum(ImageStat.Stat(diff_img).mean[:3]) / 3.0
        diffs.append(mean_diff)
    avg_motion = sum(diffs) / len(diffs) if diffs else 0.0
    motion = (
        "static shot"
        if avg_motion < 6.0
        else ("gentle motion" if avg_motion < 22.0 else "dynamic movement")
    )

    filename = str(item.get("filename") or Path(str(item["source_path"])).name)
    clean_stem = _UPLOAD_PREFIX_RE.sub("", Path(filename).stem)
    stem_words = [
        tok
        for tok in clean_stem.replace("_", " ").replace("-", " ").split()
        if len(tok) > 2 and not tok.isdigit() and tok.lower() not in _CAMERA_TOKENS
    ][:4]
    subject = " ".join(stem_words) if stem_words else "subject"

    if style == "concise":
        return f"A {motion} clip of {subject} in {orientation} with {lighting}."
    if style == "motion_focus":
        return f"{subject}, {motion}, {orientation}, smooth temporal progression, {lighting}."
    return (
        f"Video clip with {motion} featuring {subject}, {orientation}, "
        f"{lighting}, {warmth}, consistent scene detail."
    )


def _run_video_heuristic(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    total = len(items)
    style = str(cfg.get("prompt_style") or "detailed")
    frame_count = int(cfg.get("frame_count", 6))
    strategy = str(cfg.get("sampling_strategy") or "uniform")
    ffmpeg_exe = cfg.get("ffmpeg_exe") or None
    emit({"type": "status", "message": f"Analyzing {total} clip(s) with local frame engine..."})
    for idx, item in enumerate(items, start=1):
        frames, _paths, tmp_dir = _sample_clip_frames(
            item, ffmpeg_exe=ffmpeg_exe, frame_count=frame_count, strategy=strategy, max_side=256
        )
        try:
            raw_caption = _heuristic_video_caption(item, frames, style)
        finally:
            tmp_dir.cleanup()
        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def _run_video_qwen25vl(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str,
) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import (  # type: ignore[import-not-found]
        AutoProcessor,
        BitsAndBytesConfig,
        Qwen2_5_VLForConditionalGeneration,
    )

    model_id = cfg.get("hf_model_id") or default_model_id
    quant = cfg.get("quantization", "4bit")
    device = select_torch_device(torch)
    emit({"type": "status", "message": f"Loading {model_id} ({quant})..."})

    dtype_kw = transformers_dtype_kwarg(transformers)
    kwargs: dict[str, Any] = {}
    if quant == "4bit":
        kwargs["device_map"] = "auto"
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=best_4bit_compute_dtype(torch),
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
        )
    else:
        if device != "mps":
            kwargs["device_map"] = "auto"
        if quant == "bf16":
            kwargs[dtype_kw] = torch.bfloat16
        elif quant == "fp16":
            kwargs[dtype_kw] = torch.float16

    offline_first = bool(cfg.get("offline_first", True))
    processor = from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        max_pixels=448 * 448,
    )
    model = from_pretrained_cached(
        Qwen2_5_VLForConditionalGeneration,
        model_id,
        offline_first=offline_first,
        label="weights",
        **kwargs,
    )
    if device == "mps" and quant != "4bit":
        model = model.to(device)
    model.eval()

    prompt = _build_vlm_prompt(cfg, _default_video_prompt(str(cfg.get("prompt_style", "detailed"))))
    frame_count = int(cfg.get("frame_count", 6))
    strategy = str(cfg.get("sampling_strategy") or "uniform")
    ffmpeg_exe = cfg.get("ffmpeg_exe") or None
    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {model.device}. Captioning 1/{total}..."})

    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning clip {idx}/{total}..."})
        frames, _paths, tmp_dir = _sample_clip_frames(
            item, ffmpeg_exe=ffmpeg_exe, frame_count=frame_count, strategy=strategy, max_side=448
        )
        try:
            content: list[dict[str, Any]] = [{"type": "image", "image": f} for f in frames]
            content.append({"type": "text", "text": prompt})
            messages = [{"role": "user", "content": content}]
            text = processor.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True
            )
            inputs = processor(text=[text], images=frames, padding=True, return_tensors="pt").to(
                model.device
            )
            with torch.inference_mode():
                out_ids = model.generate(**inputs, max_new_tokens=200)
            trimmed = out_ids[:, inputs.input_ids.shape[1] :]
            raw_caption = processor.batch_decode(trimmed, skip_special_tokens=True)[0]
        finally:
            tmp_dir.cleanup()

        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def _run_video_qwen25vl_mlx(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str,
) -> None:
    from mlx_vlm import generate, load  # type: ignore[import-not-found]
    from mlx_vlm.prompt_utils import apply_chat_template  # type: ignore[import-not-found]
    from mlx_vlm.utils import load_config  # type: ignore[import-not-found]

    mlx_repo = resolve_mlx_vlm_repo(str(cfg.get("hf_model_id") or default_model_id))
    emit({"type": "status", "message": f"Loading {mlx_repo} (4-bit MLX)..."})
    model, processor = load(mlx_repo)
    model_config = load_config(mlx_repo)

    prompt = _build_vlm_prompt(cfg, _default_video_prompt(str(cfg.get("prompt_style", "detailed"))))
    frame_count = int(cfg.get("frame_count", 6))
    strategy = str(cfg.get("sampling_strategy") or "uniform")
    ffmpeg_exe = cfg.get("ffmpeg_exe") or None
    total = len(items)

    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning clip {idx}/{total}..."})
        _frames, frame_paths, tmp_dir = _sample_clip_frames(
            item, ffmpeg_exe=ffmpeg_exe, frame_count=frame_count, strategy=strategy, max_side=448
        )
        try:
            str_paths = [str(p) for p in frame_paths]
            formatted_prompt = apply_chat_template(
                processor, model_config, prompt, num_images=len(str_paths)
            )
            output = generate(
                model,
                processor,
                formatted_prompt,
                str_paths,
                max_tokens=200,
                verbose=False,
            )
            raw_caption = str(getattr(output, "text", output))
        finally:
            tmp_dir.cleanup()

        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def _run_video_florence2(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import AutoModelForCausalLM, AutoProcessor  # type: ignore[import-not-found]

    patch_florence2_transformers_compat()
    model_id = cfg.get("hf_model_id") or "microsoft/Florence-2-base"
    device = select_torch_device(torch)
    dtype = (
        torch.bfloat16
        if device != "cpu" and cfg.get("quantization") == "bf16"
        else (torch.float16 if device != "cpu" else torch.float32)
    )
    offline_first = bool(cfg.get("offline_first", True))
    emit({"type": "status", "message": f"Loading {model_id} on {device}..."})
    processor = from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        trust_remote_code=True,
    )
    dtype_kw = transformers_dtype_kwarg(transformers)
    model = from_pretrained_cached(
        AutoModelForCausalLM,
        model_id,
        offline_first=offline_first,
        label="weights",
        **{dtype_kw: dtype},
        attn_implementation="eager",
        trust_remote_code=True,
    )
    tie_florence2_weights(model)
    model = model.to(device)
    model.eval()

    ffmpeg_exe = cfg.get("ffmpeg_exe") or None
    strategy = str(cfg.get("sampling_strategy") or "uniform")
    task = "<CAPTION>"
    total = len(items)
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning clip {idx}/{total}..."})
        frames, _paths, tmp_dir = _sample_clip_frames(
            item, ffmpeg_exe=ffmpeg_exe, frame_count=3, strategy=strategy, max_side=768
        )
        try:
            snippets: list[str] = []
            seen: set[str] = set()
            for frame in frames[:3]:
                orig_size = frame.size
                work = frame.resize((768, 768), Image.Resampling.BICUBIC)
                inputs = processor(text=task, images=work, return_tensors="pt").to(device, dtype)
                with torch.inference_mode():
                    gen_ids = model.generate(
                        input_ids=inputs["input_ids"],
                        pixel_values=inputs["pixel_values"],
                        max_new_tokens=96,
                        num_beams=3,
                    )
                decoded = processor.batch_decode(gen_ids, skip_special_tokens=False)[0]
                parsed = processor.post_process_generation(decoded, task=task, image_size=orig_size)
                raw = str(parsed.get(task, decoded) if isinstance(parsed, dict) else parsed).strip()
                key = raw.lower().rstrip(".")
                if raw and key not in seen:
                    seen.add(key)
                    snippets.append(raw.rstrip("."))
            raw_caption = ". ".join(snippets)
        finally:
            tmp_dir.cleanup()

        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )
