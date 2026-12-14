from __future__ import annotations

import contextlib
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

from backend.config import get_thumbs_dir
from backend.path_safety import safe_subpath

SUPPORTED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff", ".tif"}
THUMB_MAX_SIZE = 384

_THUMB_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="thumb-gen")


def is_supported_image(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS


def read_sidecar_caption(image_path: Path) -> str:
    txt_path = image_path.with_suffix(".txt")
    if txt_path.is_file():
        try:
            return txt_path.read_text(encoding="utf-8", errors="replace").strip()
        except OSError:
            return ""
    return ""


def get_thumb_path(dataset_id: str, item_id: str) -> Path:
    ds_dir = safe_subpath(get_thumbs_dir(), dataset_id)
    ds_dir.mkdir(parents=True, exist_ok=True)
    return safe_subpath(ds_dir, f"{item_id}.webp")


def generate_thumbnail(source_path: Path, thumb_path: Path) -> bool:
    tmp_path = thumb_path.with_name(f".{thumb_path.stem}.{uuid.uuid4().hex[:8]}.tmp.webp")
    try:
        thumb_path.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(source_path) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                has_alpha = "A" in img.getbands() or "transparency" in img.info
                img = img.convert("RGBA" if has_alpha else "RGB")
            img.thumbnail((THUMB_MAX_SIZE, THUMB_MAX_SIZE), Image.Resampling.LANCZOS)
            img.save(tmp_path, format="WEBP", quality=80, method=4)
        tmp_path.replace(thumb_path)
        return True
    except Exception:
        tmp_path.unlink(missing_ok=True)
        return False


def schedule_thumbnail_generation(source_path: Path, thumb_path: Path) -> None:
    with contextlib.suppress(RuntimeError):
        _THUMB_EXECUTOR.submit(generate_thumbnail, source_path, thumb_path)


def shutdown_thumbnail_executor() -> None:
    _THUMB_EXECUTOR.shutdown(wait=False, cancel_futures=True)
