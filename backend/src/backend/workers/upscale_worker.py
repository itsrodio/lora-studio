"""Isolated CLI worker for dataset image upscaling (Spandrel Real-ESRGAN/UltraSharp or Lanczos).

Runs as a separate subprocess spawned by FastAPI so GPU VRAM is completely
released back to the OS as soon as upscaling finishes or is cancelled.
Communicates structured JSON Lines over stdout.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import uuid
from pathlib import Path
from typing import Any

from PIL import Image, ImageFilter, ImageOps

try:
    from backend.workers._common import emit
except ImportError:
    from _common import emit  # type: ignore[no-redef]

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

_MODEL_REGISTRY: dict[str, tuple[str, str]] = {
    "realesrgan_x2": ("ai-forever/Real-ESRGAN", "RealESRGAN_x2.pth"),
    "realesrgan_x4": ("ai-forever/Real-ESRGAN", "RealESRGAN_x4.pth"),
    "ultrasharp_x4": ("Kim2091/UltraSharp", "4x-UltraSharp.pth"),
}


def _save_atomic(img: Image.Image, target_path: Path) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    suffix = target_path.suffix.lower()
    tmp = target_path.with_name(
        f".{target_path.stem}.{uuid.uuid4().hex[:8]}.tmp{target_path.suffix}"
    )
    try:
        if suffix in {".jpg", ".jpeg"}:
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            img.save(tmp, format="JPEG", quality=95, subsampling=0)
        elif suffix == ".webp":
            img.save(tmp, format="WEBP", quality=95, method=4)
        elif suffix == ".png":
            img.save(tmp, format="PNG")
        else:
            img.save(tmp)
        tmp.replace(target_path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _run_lanczos(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    scale = int(cfg.get("scale", 2))
    total = len(items)
    emit({"type": "status", "message": f"Upscaling {total} image(s) {scale}x via Lanczos..."})
    for idx, item in enumerate(items, start=1):
        src = Path(item["source_path"])
        dst = Path(item["target_path"])
        with Image.open(src) as raw:
            img = ImageOps.exif_transpose(raw)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            new_size = (img.width * scale, img.height * scale)
            up = img.resize(new_size, Image.Resampling.LANCZOS)
            up = up.filter(ImageFilter.UnsharpMask(radius=1.1, percent=60, threshold=3))
            _save_atomic(up, dst)
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "processed": idx,
                "total": total,
            }
        )


def _tiled_upscale_tensor(
    model: Any,
    cpu_tensor: Any,
    model_scale: int,
    *,
    device: str,
    use_fp16: bool,
    tile_size: int = 512,
    overlap: int = 32,
) -> Any:
    """Upscale a CPU float32 tensor tile-by-tile on GPU to keep VRAM bounded on large photos."""
    import torch  # type: ignore[import-not-found]

    _, c, h, w = cpu_tensor.shape
    if h <= tile_size and w <= tile_size:
        tile = cpu_tensor.to(device, dtype=torch.float16 if use_fp16 else torch.float32)
        with torch.inference_mode():
            out_tile = model(tile).clamp(0.0, 1.0).float().cpu()
        del tile
        return out_tile

    out = torch.zeros((1, c, h * model_scale, w * model_scale), dtype=torch.float32)
    step = max(64, tile_size - overlap * 2)

    for y in range(0, h, step):
        for x in range(0, w, step):
            x0 = max(0, x - overlap)
            y0 = max(0, y - overlap)
            x1 = min(w, x + step + overlap)
            y1 = min(h, y + step + overlap)

            tile = cpu_tensor[:, :, y0:y1, x0:x1].to(
                device, dtype=torch.float16 if use_fp16 else torch.float32
            )
            with torch.inference_mode():
                tile_out = model(tile).clamp(0.0, 1.0).float().cpu()
            del tile

            valid_x0 = (x - x0) * model_scale
            valid_y0 = (y - y0) * model_scale
            valid_x1 = (min(w, x + step) - x0) * model_scale
            valid_y1 = (min(h, y + step) - y0) * model_scale

            out[
                :,
                :,
                y * model_scale : min(h, y + step) * model_scale,
                x * model_scale : min(w, x + step) * model_scale,
            ] = tile_out[:, :, valid_y0:valid_y1, valid_x0:valid_x1]
            del tile_out

    return out


def _run_spandrel(items: list[dict[str, Any]], cfg: dict[str, Any], model_key: str) -> None:
    import numpy as np  # type: ignore[import-not-found]
    import spandrel  # type: ignore[import-not-found]
    import torch  # type: ignore[import-not-found]
    from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]

    repo_id, filename = _MODEL_REGISTRY[model_key]
    offline_first = bool(cfg.get("offline_first", True))
    req_scale = int(cfg.get("scale", 2))
    device = "cuda" if torch.cuda.is_available() else "cpu"

    emit({"type": "status", "message": f"Loading {filename} ({repo_id})..."})
    weights_path: str
    if offline_first:
        try:
            weights_path = hf_hub_download(
                repo_id=repo_id, filename=filename, local_files_only=True
            )
        except Exception:
            emit({"type": "status", "message": f"Downloading {filename} from Hugging Face Hub..."})
            weights_path = hf_hub_download(repo_id=repo_id, filename=filename)
    else:
        weights_path = hf_hub_download(repo_id=repo_id, filename=filename)

    descriptor = spandrel.ModelLoader(device=device).load_from_file(weights_path)
    descriptor.eval()
    model_scale = int(getattr(descriptor, "scale", 4) or 4)
    use_fp16 = device == "cuda" and bool(getattr(descriptor, "supports_half", False))
    if use_fp16:
        descriptor.model.half()

    total = len(items)
    emit({"type": "status", "message": f"Upscaling 1/{total} on {device}..."})

    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Upscaling image {idx}/{total}..."})
        src = Path(item["source_path"])
        dst = Path(item["target_path"])
        with Image.open(src) as raw:
            img = ImageOps.exif_transpose(raw).convert("RGB")
            orig_w, orig_h = img.size
            arr = np.asarray(img, dtype=np.float32) / 255.0
            cpu_tensor = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0)

            out_tensor = _tiled_upscale_tensor(
                descriptor.model,
                cpu_tensor,
                model_scale,
                device=device,
                use_fp16=use_fp16,
            )
            out_np = (
                (out_tensor.squeeze(0).permute(1, 2, 0).numpy() * 255.0)
                .clip(0, 255)
                .astype(np.uint8)
            )
            del cpu_tensor, out_tensor
            if device == "cuda":
                torch.cuda.empty_cache()
            up_img = Image.fromarray(out_np, mode="RGB")

            if req_scale != model_scale:
                target_size = (orig_w * req_scale, orig_h * req_scale)
                up_img = up_img.resize(target_size, Image.Resampling.LANCZOS)

            _save_atomic(up_img, dst)

        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "processed": idx,
                "total": total,
            }
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio Upscale worker")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_name = str(manifest.get("model", "lanczos"))
    items: list[dict[str, Any]] = manifest.get("items", [])

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No images to upscale."})
        return 0

    try:
        if model_name == "lanczos":
            _run_lanczos(items, manifest)
        elif model_name in _MODEL_REGISTRY:
            missing = [
                pkg
                for pkg in ("torch", "spandrel", "huggingface_hub", "numpy")
                if importlib.util.find_spec(pkg) is None
            ]
            if missing:
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"AI Upscaler '{model_name}' requires {', '.join(missing)} in ml-venv. "
                            "Click 'Install/Update ML Runtime' or use Fast Lanczos mode."
                        ),
                    }
                )
                return 2
            _run_spandrel(items, manifest, model_name)
        else:
            emit({"type": "error", "message": f"Unknown upscale model: {model_name}"})
            return 2

        emit(
            {
                "type": "done",
                "processed": len(items),
                "total": len(items),
                "message": f"Upscaled {len(items)} image(s). VRAM released.",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": f"Upscaling failed: {exc}"})
        return 1


if __name__ == "__main__":
    sys.exit(main())
