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

from PIL import Image, ImageOps

try:
    from backend.workers._autocrop_geometry import (
        _compute_crop_from_bbox,
        _heuristic_detect_bbox,
        _run_heuristic,
    )
    from backend.workers._autocrop_yolo import YOLO_AUTOCROP_REGISTRY, _run_yolo
    from backend.workers._common import (
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )
except ImportError:
    from _autocrop_geometry import (  # type: ignore[no-redef]
        _compute_crop_from_bbox,
        _heuristic_detect_bbox,
        _run_heuristic,
    )
    from _autocrop_yolo import YOLO_AUTOCROP_REGISTRY, _run_yolo  # type: ignore[no-redef]
    from _common import (  # type: ignore[no-redef]
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )

os.environ.setdefault("USE_HUB_KERNELS", "0")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def _run_florence2(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import AutoModelForCausalLM, AutoProcessor  # type: ignore[import-not-found]

    patch_florence2_transformers_compat()

    model_id = cfg.get("hf_model_id") or "microsoft/Florence-2-base"
    device = select_torch_device(torch)
    dtype = torch.float16 if device != "cpu" else torch.float32
    offline_first = bool(cfg.get("offline_first", True))

    emit({"type": "status", "message": f"Loading {model_id} on {device} for subject detection..."})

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

    aspect = str(cfg.get("aspect", "auto_bucket"))
    padding = float(cfg.get("padding", 0.18))
    framing_preset = str(cfg.get("framing_preset", "auto"))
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

        crop = _compute_crop_from_bbox(
            orig_w,
            orig_h,
            chosen_bbox,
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
        elif model_name in YOLO_AUTOCROP_REGISTRY:
            missing_yolo = [
                pkg
                for pkg in ("onnxruntime", "huggingface_hub", "numpy")
                if importlib.util.find_spec(pkg) is None
            ]
            if missing_yolo:
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"YOLO Auto-Crop '{model_name}' requires {', '.join(missing_yolo)} in "
                            "ml-venv. Click 'Update ML Runtime' or switch to Fast Local Saliency."
                        ),
                    }
                )
                return 2
            _run_yolo(items, manifest, model_name)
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
