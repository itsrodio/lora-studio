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


def adjust_bbox_for_framing(
    img_w: int,
    img_h: int,
    bbox: tuple[float, float, float, float] | None,
    *,
    framing_preset: str = "auto",
    bbox_kind: str = "person",
) -> tuple[float, float, float, float] | None:
    """Adapt a detected face or person bounding box to the requested framing preset."""
    if bbox is None or framing_preset == "auto":
        return bbox

    bx1, by1, bx2, by2 = bbox
    bw = max(1.0, bx2 - bx1)
    bh = max(1.0, by2 - by1)

    if bbox_kind == "face":
        if framing_preset == "headshot":
            nx1, ny1 = bx1 - bw * 0.55, by1 - bh * 0.65
            nx2, ny2 = bx2 + bw * 0.55, by2 + bh * 0.55
        elif framing_preset == "upper_body":
            nx1, ny1 = bx1 - bw * 1.25, by1 - bh * 0.75
            nx2, ny2 = bx2 + bw * 1.25, by2 + bh * 2.65
        elif framing_preset == "full_body":
            nx1, ny1 = bx1 - bw * 2.0, by1 - bh * 0.8
            nx2, ny2 = bx2 + bw * 2.0, by2 + bh * 5.5
        else:
            return bbox
    else:
        if framing_preset == "headshot":
            ny2 = by1 + bh * 0.35
            if bw > bh * 0.45:
                cx = (bx1 + bx2) / 2.0
                half_w = (bw * 0.7) / 2.0
                nx1, nx2 = cx - half_w, cx + half_w
            else:
                nx1, nx2 = bx1, bx2
            ny1 = by1
        elif framing_preset == "upper_body":
            nx1, ny1, nx2, ny2 = bx1, by1, bx2, by1 + bh * 0.58
        elif framing_preset == "full_body":
            return bbox
        else:
            return bbox

    cx1 = _clamp(nx1, 0.0, float(max(0, img_w - 1)))
    cy1 = _clamp(ny1, 0.0, float(max(0, img_h - 1)))
    cx2 = _clamp(nx2, cx1 + 1.0, float(img_w))
    cy2 = _clamp(ny2, cy1 + 1.0, float(img_h))
    return (cx1, cy1, cx2, cy2)


def _compute_crop_from_bbox(
    img_w: int,
    img_h: int,
    bbox: tuple[float, float, float, float] | None,
    aspect: str,
    padding: float,
    *,
    framing_preset: str = "auto",
    bbox_kind: str = "person",
) -> dict[str, Any]:
    """Compute a normalized CropBox covering the detected subject bbox with breathing room."""
    target_ratio, aspect_label = _choose_aspect(aspect, img_w, img_h)
    adjusted_bbox = adjust_bbox_for_framing(
        img_w,
        img_h,
        bbox,
        framing_preset=framing_preset,
        bbox_kind=bbox_kind,
    )

    if adjusted_bbox is None:
        bx1, by1, bx2, by2 = img_w * 0.15, img_h * 0.10, img_w * 0.85, img_h * 0.90
    else:
        bx1, by1, bx2, by2 = adjusted_bbox

    bw = max(1.0, bx2 - bx1)
    bh = max(1.0, by2 - by1)
    effective_padding = (
        padding * 0.5 if (framing_preset != "auto" and bbox_kind == "face") else padding
    )

    # Give slightly extra headroom above subject so heads/hair aren't clipped
    pad_x = bw * effective_padding
    pad_top = bh * (effective_padding * 1.15)
    pad_bottom = bh * (effective_padding * 0.85)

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
    framing_preset = str(cfg.get("framing_preset", "auto"))
    total = len(items)
    emit({"type": "status", "message": f"Computing smart saliency crops for {total} image(s)..."})
    for idx, item in enumerate(items, start=1):
        with Image.open(Path(item["source_path"])) as raw:
            img = ImageOps.exif_transpose(raw).convert("RGB")
            bbox = _heuristic_detect_bbox(img)
            crop = _compute_crop_from_bbox(
                img.width,
                img.height,
                bbox,
                aspect,
                padding,
                framing_preset=framing_preset,
                bbox_kind="person",
            )
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "crop": crop,
                "processed": idx,
                "total": total,
            }
        )
