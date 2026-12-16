"""Crop geometry calculations and local saliency fallback for autocrop_worker."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from PIL import Image, ImageChops, ImageFilter, ImageOps

try:
    from backend.workers._common import emit
except ImportError:
    from _common import emit  # type: ignore[no-redef]

_ASPECT_MAP: dict[str, float] = {
    "1:1": 1.0,
    "4:5": 4.0 / 5.0,
    "5:4": 5.0 / 4.0,
    "3:4": 3.0 / 4.0,
    "4:3": 4.0 / 3.0,
    "2:3": 2.0 / 3.0,
    "3:2": 3.0 / 2.0,
    "9:16": 9.0 / 16.0,
    "16:9": 16.0 / 9.0,
}


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _choose_aspect(aspect: str, img_w: int, img_h: int) -> tuple[float, str]:
    if aspect in _ASPECT_MAP:
        return _ASPECT_MAP[aspect], aspect
    # auto_bucket: pick the closest standard training bucket aspect ratio to the image
    img_ar = img_w / max(img_h, 1)
    best_label = "1:1"
    best_ratio = 1.0
    best_diff = 999.0
    for label, ratio in _ASPECT_MAP.items():
        diff = abs(img_ar - ratio) / max(img_ar, ratio)
        if diff < best_diff:
            best_diff = diff
            best_label = label
            best_ratio = ratio
    return best_ratio, best_label


def _compute_crop_from_bbox(
    img_w: int,
    img_h: int,
    bbox: tuple[float, float, float, float] | None,
    aspect: str,
    padding: float,
) -> dict[str, Any]:
    """Compute a normalized CropBox covering the detected subject bbox with breathing room."""
    target_ratio, aspect_label = _choose_aspect(aspect, img_w, img_h)

    if bbox is None:
        bx1, by1, bx2, by2 = img_w * 0.15, img_h * 0.10, img_w * 0.85, img_h * 0.90
    else:
        bx1, by1, bx2, by2 = bbox

    bw = max(1.0, bx2 - bx1)
    bh = max(1.0, by2 - by1)

    # Give slightly extra headroom above subject so heads/hair aren't clipped
    pad_x = bw * padding
    pad_top = bh * (padding * 1.15)
    pad_bottom = bh * (padding * 0.85)

    px1 = max(0.0, bx1 - pad_x)
    py1 = max(0.0, by1 - pad_top)
    px2 = min(float(img_w), bx2 + pad_x)
    py2 = min(float(img_h), by2 + pad_bottom)

    cx = (px1 + px2) / 2.0
    cy = (py1 + py2) / 2.0
    req_w = max(1.0, px2 - px1)
    req_h = max(1.0, py2 - py1)

    # Expand required box to match target_ratio while fitting inside the image
    if req_w / req_h < target_ratio:
        crop_h = req_h
        crop_w = crop_h * target_ratio
    else:
        crop_w = req_w
        crop_h = crop_w / target_ratio

    # Maximize frame slightly if it's very small compared to the image, or clamp to image bounds
    max_w = min(float(img_w), float(img_h) * target_ratio)
    max_h = max_w / target_ratio

    if crop_w > max_w or crop_h > max_h:
        crop_w = max_w
        crop_h = max_h

    # Ensure sensible minimum crop size (at least 35% of the limiting dimension)
    min_w = max_w * 0.35
    if crop_w < min_w:
        crop_w = min_w
        crop_h = crop_w / target_ratio

    left = _clamp(cx - crop_w / 2.0, 0.0, max(0.0, img_w - crop_w))
    top = _clamp(cy - crop_h / 2.0, 0.0, max(0.0, img_h - crop_h))

    return {
        "x": round(_clamp(left / img_w, 0.0, 0.99), 4),
        "y": round(_clamp(top / img_h, 0.0, 0.99), 4),
        "width": round(_clamp(crop_w / img_w, 0.01, 1.0), 4),
        "height": round(_clamp(crop_h / img_h, 0.01, 1.0), 4),
        "aspect_label": aspect_label,
    }


def _heuristic_detect_bbox(img: Image.Image) -> tuple[float, float, float, float]:
    """Fast pure-Pillow edge-saliency bounding box detector (zero ML dependencies)."""
    w, h = img.size
    grid_w, grid_h = 64, 64
    small = img.convert("L").resize((grid_w, grid_h), Image.Resampling.LANCZOS)
    blurred = small.filter(ImageFilter.GaussianBlur(radius=1.5))
    energy = ImageChops.difference(small, blurred)
    get_flat = getattr(energy, "get_flattened_data", energy.getdata)
    pixels = list(get_flat())

    # Apply gentle upper-center compositional prior (portraits/subjects sit slightly above center)
    weighted: list[float] = []
    for y in range(grid_h):
        ny = (y / (grid_h - 1)) - 0.44
        for x in range(grid_w):
            nx = (x / (grid_w - 1)) - 0.50
            prior = max(0.25, 1.0 - 0.65 * (nx * nx + ny * ny))
            weighted.append(pixels[y * grid_w + x] * prior)

    total = sum(weighted)
    if total <= 1e-6:
        return (w * 0.15, h * 0.10, w * 0.85, h * 0.90)

    mean_val = total / len(weighted)
    thresh = mean_val * 1.15
    xs: list[int] = []
    ys: list[int] = []
    for y in range(grid_h):
        for x in range(grid_w):
            if weighted[y * grid_w + x] >= thresh:
                xs.append(x)
                ys.append(y)

    if len(xs) < 8:
        return (w * 0.15, h * 0.10, w * 0.85, h * 0.90)

    xs.sort()
    ys.sort()
    lo_idx = int(len(xs) * 0.08)
    hi_idx = max(lo_idx + 1, int(len(xs) * 0.92) - 1)
    bx1 = (xs[lo_idx] / grid_w) * w
    bx2 = ((xs[hi_idx] + 1) / grid_w) * w
    by1 = (ys[lo_idx] / grid_h) * h
    by2 = ((ys[hi_idx] + 1) / grid_h) * h
    return (bx1, by1, bx2, by2)


def _run_heuristic(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    aspect = str(cfg.get("aspect", "auto_bucket"))
    padding = float(cfg.get("padding", 0.18))
    total = len(items)
    emit({"type": "status", "message": f"Computing smart saliency crops for {total} image(s)..."})
    for idx, item in enumerate(items, start=1):
        with Image.open(Path(item["source_path"])) as raw:
            img = ImageOps.exif_transpose(raw).convert("RGB")
            bbox = _heuristic_detect_bbox(img)
            crop = _compute_crop_from_bbox(img.width, img.height, bbox, aspect, padding)
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "crop": crop,
                "processed": idx,
                "total": total,
            }
        )
