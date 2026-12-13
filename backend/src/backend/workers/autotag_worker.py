"""Isolated CLI worker for VLM auto-captioning.

Runs as a separate subprocess spawned by FastAPI so GPU VRAM is completely
released back to the OS as soon as captioning finishes or is cancelled.
Communicates structured JSON Lines over stdout.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps, ImageStat

# Prevent transformers>=5 from hitting HF /api/kernels/... unless explicitly enabled.
os.environ.setdefault("USE_HUB_KERNELS", "0")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

_UPLOAD_PREFIX_RE = re.compile(r"^[0-9a-f]{8}_", re.IGNORECASE)
_CAMERA_TOKENS = {"img", "dsc", "pxl", "dcim", "photo", "image", "pic", "mvimg", "wa", "vid"}
_RETRY_AFTER_RE = re.compile(r"Retry after\s+(\d+)\s+seconds?", re.IGNORECASE)


def _from_pretrained_cached(
    loader: Any,
    model_id: str,
    *,
    offline_first: bool = True,
    label: str = "model",
    **kwargs: Any,
) -> Any:
    """Load from local Hugging Face cache first to avoid unnecessary Hub API calls."""
    if offline_first:
        try:
            return loader.from_pretrained(model_id, local_files_only=True, **kwargs)
        except OSError:
            emit(
                {
                    "type": "status",
                    "message": f"Downloading {model_id} ({label}) from Hugging Face Hub...",
                }
            )
    return loader.from_pretrained(model_id, **kwargs)


def _format_worker_error(exc: Exception) -> str:
    raw = str(exc).strip() or type(exc).__name__
    lower = raw.lower()

    if "429" in raw or "too many requests" in lower or "rate limit" in lower:
        retry_match = _RETRY_AFTER_RE.search(raw)
        wait_hint = (
            f" Retry in ~{retry_match.group(1)}s" if retry_match else " Please retry shortly"
        )
        return (
            f"Hugging Face API rate limit reached (429).{wait_hint}, or add a free "
            "Hugging Face Token (HF_TOKEN) in Settings for much higher limits."
        )

    if (
        "401" in raw
        or "403" in raw
        or "gated repo" in lower
        or "unauthorized" in lower
        or "access to model" in lower
    ):
        return (
            "Hugging Face authentication required (401/403). Add a valid Hugging Face Token "
            "(HF_TOKEN) in Settings and ensure you have accepted the model's license."
        )

    return f"Auto-tagger failed: {raw}"


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def _strip_phrases(text: str, phrases: list[str]) -> str:
    if not phrases:
        return text
    cleaned = text
    for phrase in sorted({p.strip() for p in phrases if p.strip()}, key=len, reverse=True):
        escaped = re.escape(phrase)
        pre = r"(?<![a-zA-Z0-9])" if phrase[0].isalnum() else ""
        suf = r"(?![a-zA-Z0-9])" if phrase[-1].isalnum() else ""
        cleaned = re.sub(f"{pre}{escaped}{suf}", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*,\s*(?:,\s*)+", ", ", cleaned)
    cleaned = re.sub(r"\s+\.", ".", cleaned)
    cleaned = re.sub(r"\s+,", ",", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip(" ,;:-")


def _format_caption(
    raw: str,
    trigger_word: str | None,
    strip_phrases: list[str] | None = None,
) -> str:
    caption = " ".join(raw.strip().split())
    if strip_phrases:
        caption = _strip_phrases(caption, strip_phrases)
    if trigger_word:
        tw = trigger_word.strip()
        if tw and not caption.lower().startswith(tw.lower()):
            caption = f"{tw}, {caption}" if caption else tw
    return caption


def _build_vlm_prompt(cfg: dict[str, Any], default_prompt: str) -> str:
    custom = str(cfg.get("custom_prompt") or "").strip()
    base = custom if custom else default_prompt
    ignore_traits = str(cfg.get("ignore_traits") or "").strip()
    if ignore_traits:
        base = (
            f"{base} Do NOT mention or describe these intrinsic subject traits: {ignore_traits}. "
            "Do not begin with filler phrases like 'In this image' or 'This photo shows'."
        )
    elif cfg.get("strip_phrases"):
        base = f"{base} Start directly with the subject without filler like 'In this image'."
    return base


def _load_item_image(item: dict[str, Any]) -> Image.Image:
    """Open an image, normalize EXIF orientation, and apply any saved non-destructive crop frame."""
    img_path = Path(item["source_path"])
    with Image.open(img_path) as raw_img:
        image = ImageOps.exif_transpose(raw_img).convert("RGB")

    crop = item.get("crop")
    if isinstance(crop, dict):
        w, h = image.size
        x = float(crop.get("x", 0.0))
        y = float(crop.get("y", 0.0))
        cw = float(crop.get("width", 1.0))
        ch = float(crop.get("height", 1.0))
        left = max(0, min(w - 1, round(x * w)))
        top = max(0, min(h - 1, round(y * h)))
        right = max(left + 1, min(w, round((x + cw) * w)))
        bottom = max(top + 1, min(h, round((y + ch) * h)))
        image = image.crop((left, top, right, bottom))

    return image


def _heuristic_caption(item: dict[str, Any], prompt_style: str) -> str:
    """Fast local Pillow image analyzer (works without PyTorch/VLM weights)."""
    image_path = Path(item["source_path"])
    img = _load_item_image(item)
    w, h = img.size
    ar = w / max(h, 1)
    orientation = (
        "square composition"
        if 0.9 <= ar <= 1.1
        else ("portrait framing" if ar < 0.9 else "landscape framing")
    )
    small = img.resize((64, 64))
    stat = ImageStat.Stat(small)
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
    clean_stem = _UPLOAD_PREFIX_RE.sub("", image_path.stem)
    stem_words = [
        tok
        for tok in clean_stem.replace("_", " ").replace("-", " ").split()
        if len(tok) > 2 and not tok.isdigit() and tok.lower() not in _CAMERA_TOKENS
    ][:4]
    subject = " ".join(stem_words) if stem_words else "subject"

    if prompt_style == "booru_tags":
        return f"{subject}, {orientation}, {lighting}, {warmth}, sharp focus, high detail"
    if prompt_style == "concise":
        return f"A {orientation} of {subject} with {lighting}."
    return (
        f"High-resolution {orientation} featuring {subject}, {lighting}, "
        f"{warmth}, crisp texture and natural depth of field."
    )


def _patch_florence2_transformers_compat() -> None:
    """Apply runtime compatibility shims so Florence-2 remote code works on transformers>=5.x."""
    from transformers import PretrainedConfig, PreTrainedTokenizerBase  # type: ignore[import-not-found]

    if not hasattr(PretrainedConfig, "forced_bos_token_id"):
        PretrainedConfig.forced_bos_token_id = None  # type: ignore[attr-defined]

    if not hasattr(PreTrainedTokenizerBase, "additional_special_tokens"):
        PreTrainedTokenizerBase.additional_special_tokens = property(  # type: ignore[attr-defined]
            lambda self: list(getattr(self, "extra_special_tokens", []) or [])
        )


def _tie_florence2_weights(model: Any) -> None:
    """Ensure tied language-model embeddings & lm_head share weights on transformers>=5.x."""
    lm = getattr(model, "language_model", None)
    if lm is None:
        return
    inner = getattr(lm, "model", None)
    shared = getattr(inner, "shared", None) if inner is not None else None
    if shared is None or not hasattr(shared, "weight"):
        return
    for target in (
        getattr(getattr(inner, "encoder", None), "embed_tokens", None),
        getattr(getattr(inner, "decoder", None), "embed_tokens", None),
        getattr(lm, "lm_head", None),
    ):
        if (
            target is not None
            and hasattr(target, "weight")
            and target.weight.data_ptr() != shared.weight.data_ptr()
        ):
            target.weight = shared.weight


def _run_florence2(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import AutoModelForCausalLM, AutoProcessor  # type: ignore[import-not-found]

    _patch_florence2_transformers_compat()

    model_id = cfg.get("hf_model_id") or "microsoft/Florence-2-base"
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = (
        torch.bfloat16
        if device == "cuda" and cfg.get("quantization") == "bf16"
        else (torch.float16 if device == "cuda" else torch.float32)
    )

    offline_first = bool(cfg.get("offline_first", True))
    emit({"type": "status", "message": f"Loading {model_id} on {device}..."})
    processor = _from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        trust_remote_code=True,
    )
    dtype_kw = (
        "dtype" if str(getattr(transformers, "__version__", "")).startswith("5.") else "torch_dtype"
    )
    model = _from_pretrained_cached(
        AutoModelForCausalLM,
        model_id,
        offline_first=offline_first,
        label="weights",
        **{dtype_kw: dtype},
        attn_implementation="eager",
        trust_remote_code=True,
    )
    _tie_florence2_weights(model)
    model = model.to(device)
    model.eval()

    task = "<CAPTION>" if cfg.get("prompt_style") == "concise" else "<MORE_DETAILED_CAPTION>"
    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {device}. Captioning 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
        image = _load_item_image(item)
        orig_size = image.size
        work = image.resize((768, 768), Image.Resampling.BICUBIC)
        inputs = processor(text=task, images=work, return_tensors="pt").to(device, dtype)
        with torch.inference_mode():
            generated_ids = model.generate(
                input_ids=inputs["input_ids"],
                pixel_values=inputs["pixel_values"],
                max_new_tokens=256,
                num_beams=3,
            )
        decoded = processor.batch_decode(generated_ids, skip_special_tokens=False)[0]
        parsed = processor.post_process_generation(decoded, task=task, image_size=orig_size)
        raw_caption = parsed.get(task, decoded) if isinstance(parsed, dict) else str(parsed)
        caption = _format_caption(
            str(raw_caption), cfg.get("trigger_word"), cfg.get("strip_phrases")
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


def _run_qwen25vl(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct",
) -> None:
    import torch  # type: ignore[import-not-found]
    from transformers import (  # type: ignore[import-not-found]
        AutoProcessor,
        BitsAndBytesConfig,
        Qwen2_5_VLForConditionalGeneration,
    )

    model_id = cfg.get("hf_model_id") or default_model_id
    quant = cfg.get("quantization", "4bit")
    emit({"type": "status", "message": f"Loading {model_id} ({quant})..."})

    kwargs: dict[str, Any] = {"device_map": "auto"}
    if quant == "4bit":
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
        )
    elif quant == "bf16":
        kwargs["dtype"] = torch.bfloat16
    elif quant == "fp16":
        kwargs["dtype"] = torch.float16

    offline_first = bool(cfg.get("offline_first", True))
    processor = _from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        max_pixels=768 * 768,
    )
    model = _from_pretrained_cached(
        Qwen2_5_VLForConditionalGeneration,
        model_id,
        offline_first=offline_first,
        label="weights",
        **kwargs,
    )
    model.eval()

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

    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {model.device}. Captioning 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
        image = _load_item_image(item)
        image.thumbnail((768, 768), Image.Resampling.LANCZOS)
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": image},
                    {"type": "text", "text": prompt},
                ],
            }
        ]
        text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = processor(text=[text], images=[image], padding=True, return_tensors="pt").to(
            model.device
        )
        with torch.inference_mode():
            out_ids = model.generate(**inputs, max_new_tokens=160)
        trimmed = out_ids[:, inputs.input_ids.shape[1] :]
        raw_caption = processor.batch_decode(trimmed, skip_special_tokens=True)[0]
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


def _run_joycaption(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    import torch  # type: ignore[import-not-found]
    from transformers import (  # type: ignore[import-not-found]
        AutoProcessor,
        BitsAndBytesConfig,
        LlavaForConditionalGeneration,
    )

    model_id = cfg.get("hf_model_id") or "fancyfeast/llama-joycaption-alpha-two-hf-llava"
    quant = cfg.get("quantization", "4bit")
    emit({"type": "status", "message": f"Loading {model_id} ({quant})..."})

    kwargs: dict[str, Any] = {"device_map": "auto"}
    if quant == "4bit":
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_quant_type="nf4",
        )
    elif quant == "bf16":
        kwargs["torch_dtype"] = torch.bfloat16

    offline_first = bool(cfg.get("offline_first", True))
    processor = _from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
    )
    model = _from_pretrained_cached(
        LlavaForConditionalGeneration,
        model_id,
        offline_first=offline_first,
        label="weights",
        **kwargs,
    )
    model.eval()

    prompt = _build_vlm_prompt(
        cfg,
        "Write a descriptive caption for this image in a formal tone.",
    )
    total = len(items)
    for idx, item in enumerate(items, start=1):
        image = _load_item_image(item)
        convo = [
            {"role": "system", "content": "You are a helpful image captioner."},
            {"role": "user", "content": prompt},
        ]
        chat_text = processor.tokenizer.apply_chat_template(
            convo, tokenize=False, add_generation_prompt=True
        )
        inputs = processor(text=[chat_text], images=[image], return_tensors="pt").to(model.device)
        with torch.inference_mode():
            out_ids = model.generate(**inputs, max_new_tokens=200, do_sample=False)
        trimmed = out_ids[:, inputs["input_ids"].shape[1] :]
        raw_caption = processor.tokenizer.decode(trimmed[0], skip_special_tokens=True)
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


def _run_heuristic(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    total = len(items)
    style = cfg.get("prompt_style", "detailed")
    trigger_word = cfg.get("trigger_word")
    emit({"type": "status", "message": f"Analyzing {total} images with local metadata engine..."})
    for idx, item in enumerate(items, start=1):
        raw_caption = _heuristic_caption(item, style)
        caption = _format_caption(raw_caption, trigger_word, cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio isolated VLM auto-tagger")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_name = manifest.get("model", "heuristic")
    items: list[dict[str, Any]] = manifest.get("items", [])

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No images to tag."})
        return 0

    try:
        if model_name == "heuristic":
            _run_heuristic(items, manifest)
        else:
            has_torch = importlib.util.find_spec("torch") is not None
            has_transformers = importlib.util.find_spec("transformers") is not None
            if not (has_torch and has_transformers):
                missing = []
                if not has_torch:
                    missing.append("torch")
                if not has_transformers:
                    missing.append("transformers")
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"VLM model '{model_name}' requires {', '.join(missing)} in the "
                            "backend Python environment. Install PyTorch + transformers "
                            "(and bitsandbytes for 4-bit), or use 'heuristic' mode for quick "
                            "offline testing."
                        ),
                    }
                )
                return 2

            if model_name == "florence2":
                _run_florence2(items, manifest)
            elif model_name == "qwen25vl3b":
                _run_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-3B-Instruct")
            elif model_name == "qwen25vl":
                _run_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-7B-Instruct")
            elif model_name == "joycaption":
                _run_joycaption(items, manifest)
            else:
                emit({"type": "error", "message": f"Unknown model: {model_name}"})
                return 2

        emit(
            {
                "type": "done",
                "processed": len(items),
                "total": len(items),
                "message": f"Completed captioning {len(items)} image(s). VRAM released.",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": _format_worker_error(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
