from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

from backend.config import get_thumbs_dir

SUPPORTED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff", ".tif"}
THUMB_MAX_SIZE = 384

_THUMB_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="thumb-gen")


def is_supported_image(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS


def read_image_dimensions(path: Path) -> tuple[int, int]:
    with Image.open(path) as img:
        transposed = ImageOps.exif_transpose(img)
        return int(transposed.width), int(transposed.height)


def read_sidecar_caption(image_path: Path) -> str:
    txt_path = image_path.with_suffix(".txt")
    if txt_path.is_file():
        try:
            return txt_path.read_text(encoding="utf-8", errors="replace").strip()
        except OSError:
            return ""
    return ""


def get_thumb_path(dataset_id: str, item_id: str) -> Path:
    ds_dir = get_thumbs_dir() / dataset_id
    ds_dir.mkdir(parents=True, exist_ok=True)
    return ds_dir / f"{item_id}.webp"


def generate_thumbnail(source_path: Path, thumb_path: Path) -> bool:
    try:
        thumb_path.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(source_path) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            img.thumbnail((THUMB_MAX_SIZE, THUMB_MAX_SIZE), Image.Resampling.LANCZOS)
            img.save(thumb_path, format="WEBP", quality=80, method=4)
        return True
    except Exception:
        return False


def schedule_thumbnail_generation(source_path: Path, thumb_path: Path) -> None:
    _THUMB_EXECUTOR.submit(generate_thumbnail, source_path, thumb_path)
