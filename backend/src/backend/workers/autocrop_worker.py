"""Isolated CLI worker for Smart Auto-Crop (Florence-2 grounding or local saliency).

Runs as a separate subprocess spawned by FastAPI so GPU VRAM is completely
released back to the OS as soon as cropping finishes or is cancelled.
Communicates structured JSON Lines over stdout.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops, ImageFilter, ImageOps

os.environ.setdefault("USE_HUB_KERNELS", "0")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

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


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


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


def _patch_florence2_transformers_compat() -> None:
    """Apply runtime compatibility shims so Microsoft's Florence-2 remote code works on
    transformers>=5.x without modifying cached Hugging Face module files."""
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
    dtype = torch.float16 if device == "cuda" else torch.float32
    offline_first = bool(cfg.get("offline_first", True))

    emit({"type": "status", "message": f"Loading {model_id} on {device} for subject detection..."})

    def _load(loader: Any, label: str, **kwargs: Any) -> Any:
        if offline_first:
            try:
                return loader.from_pretrained(model_id, local_files_only=True, **kwargs)
            except OSError:
                emit({"type": "status", "message": f"Downloading {model_id} ({label})..."})
        return loader.from_pretrained(model_id, **kwargs)

    processor = _load(AutoProcessor, "processor", trust_remote_code=True)
    dtype_kw = (
        "dtype" if str(getattr(transformers, "__version__", "")).startswith("5.") else "torch_dtype"
    )
    model = _load(
        AutoModelForCausalLM,
        "weights",
        **{dtype_kw: dtype},
        attn_implementation="eager",
        trust_remote_code=True,
    )
    _tie_florence2_weights(model)
    model = model.to(device)
    model.eval()

    aspect = str(cfg.get("aspect", "auto_bucket"))
    padding = float(cfg.get("padding", 0.18))
    subject_prompt = str(cfg.get("subject_prompt") or "person, face").strip()
    total = len(items)
    emit({"type": "status", "message": f"Detecting subjects (1/{total})..."})

    def _detect_with_task(
        resized_img: Image.Image,
        orig_size: tuple[int, int],
        task: str,
        prompt_text: str,
    ) -> list[list[float]]:
        inputs = processor(text=prompt_text, images=resized_img, return_tensors="pt").to(
            device, dtype
        )
        with torch.inference_mode():
            gen_ids = model.generate(
                input_ids=inputs["input_ids"],
                pixel_values=inputs["pixel_values"],
                max_new_tokens=256,
                num_beams=3,
            )
        decoded = processor.batch_decode(gen_ids, skip_special_tokens=False)[0]
        parsed = processor.post_process_generation(decoded, task=task, image_size=orig_size)
        result = parsed.get(task, {}) if isinstance(parsed, dict) else {}
        bboxes = result.get("bboxes", []) if isinstance(result, dict) else []
        return bboxes if isinstance(bboxes, list) else []

    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Detecting subject {idx}/{total}..."})
        with Image.open(Path(item["source_path"])) as raw:
            img = ImageOps.exif_transpose(raw).convert("RGB")
            orig_w, orig_h = img.size
            # Explicitly resize to Florence-2's native 768x768 canvas so transformers 5.x
            # CLIPImageProcessor doesn't skip resizing and shift bbox coordinates.
            work = img.resize((768, 768), Image.Resampling.BICUBIC)

        task = "<CAPTION_TO_PHRASE_GROUNDING>"
        bboxes = _detect_with_task(work, (orig_w, orig_h), task, f"{task}{subject_prompt}")
        if not bboxes:
            bboxes = _detect_with_task(work, (orig_w, orig_h), "<OD>", "<OD>")

        chosen_bbox: tuple[float, float, float, float] | None = None
        if bboxes:
            best = max(bboxes, key=lambda b: max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1]))
            chosen_bbox = (
                float(best[0]),
                float(best[1]),
                float(best[2]),
                float(best[3]),
            )
        else:
            chosen_bbox = _heuristic_detect_bbox(img)

        crop = _compute_crop_from_bbox(orig_w, orig_h, chosen_bbox, aspect, padding)
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "crop": crop,
                "processed": idx,
                "total": total,
            }
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio Smart Auto-Crop worker")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_name = manifest.get("model", "heuristic")
    items: list[dict[str, Any]] = manifest.get("items", [])

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No images to auto-crop."})
        return 0

    try:
        if model_name == "heuristic":
            _run_heuristic(items, manifest)
        elif model_name == "florence2":
            if (
                importlib.util.find_spec("torch") is None
                or importlib.util.find_spec("transformers") is None
            ):
                emit(
                    {
                        "type": "error",
                        "message": (
                            "Florence-2 Auto-Crop requires PyTorch + transformers in ml-venv. "
                            "Install the VLM runtime or switch to Fast Local Saliency mode."
                        ),
                    }
                )
                return 2
            _run_florence2(items, manifest)
        else:
            emit({"type": "error", "message": f"Unknown auto-crop model: {model_name}"})
            return 2

        emit(
            {
                "type": "done",
                "processed": len(items),
                "total": len(items),
                "message": f"Auto-cropped {len(items)} image(s).",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": f"Auto-crop failed: {exc}"})
        return 1


if __name__ == "__main__":
    sys.exit(main())
