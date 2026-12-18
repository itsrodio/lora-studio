"""Shared caption formatting, image loading, and heuristic tagging helpers."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps, ImageStat

try:
    from backend.workers._common import emit
except ImportError:
    from _common import emit  # type: ignore[no-redef]

_UPLOAD_PREFIX_RE = re.compile(r"^[0-9a-f]{8}_", re.IGNORECASE)
_CAMERA_TOKENS = {"img", "dsc", "pxl", "dcim", "photo", "image", "pic", "mvimg", "wa", "vid"}
_RETRY_AFTER_RE = re.compile(r"Retry after\s+(\d+)\s+seconds?", re.IGNORECASE)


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


def _load_item_image(item: dict[str, Any], *, keep_alpha: bool = False) -> Image.Image:
    """Open an image, normalize EXIF orientation, and apply any saved non-destructive crop frame."""
    img_path = Path(item["source_path"])
    with Image.open(img_path) as raw_img:
        transposed = ImageOps.exif_transpose(raw_img)
        if keep_alpha:
            has_alpha = transposed.mode in ("RGBA", "LA") or (
                transposed.mode == "P" and "transparency" in transposed.info
            )
            image = transposed.convert("RGBA" if has_alpha else "RGB")
        else:
            image = transposed.convert("RGB")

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
