from __future__ import annotations

import shutil
import tarfile
import zipfile
from pathlib import Path

ARCHIVE_SUFFIXES: tuple[str, ...] = (
    ".tar.gz",
    ".tar.bz2",
    ".tar.xz",
    ".tar.zst",
    ".tgz",
    ".tbz2",
    ".txz",
    ".tzst",
    ".tar",
    ".zip",
)

UNSUPPORTED_ARCHIVE_SUFFIXES: tuple[str, ...] = (".rar", ".7z")


def is_supported_archive(path: Path) -> bool:
    if not path.is_file():
        return False
    lower = path.name.lower()
    return any(lower.endswith(suffix) for suffix in ARCHIVE_SUFFIXES)


def is_unsupported_archive(path: Path) -> bool:
    if not path.is_file():
        return False
    lower = path.name.lower()
    return any(lower.endswith(suffix) for suffix in UNSUPPORTED_ARCHIVE_SUFFIXES)


def is_ignored_metadata_path(parts: tuple[str, ...] | list[str]) -> bool:
    for part in parts:
        if part == "__MACOSX" or part.startswith("._") or part in (".DS_Store", "Thumbs.db"):
            return True
    return False


def sanitize_relative_path(raw_path: str) -> Path | None:
    normalized = raw_path.replace("\\", "/").lstrip("/")
    clean_parts: list[str] = []
    for part in normalized.split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            return None
        clean_parts.append(part)
    if not clean_parts or is_ignored_metadata_path(clean_parts):
        return None
    return Path(*clean_parts)


def extract_archive(archive_path: Path, dest_dir: Path) -> None:
    """Safely extract supported zip/tar archives into dest_dir without path traversal."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_root = dest_dir.resolve()
    lower = archive_path.name.lower()

    if lower.endswith(".zip"):
        with zipfile.ZipFile(archive_path, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                rel = sanitize_relative_path(info.filename)
                if rel is None:
                    continue
                target = (dest_root / rel).resolve()
                if not target.is_relative_to(dest_root):
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        return

    if tarfile.is_tarfile(archive_path):
        with tarfile.open(archive_path, "r:*") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                rel = sanitize_relative_path(member.name)
                if rel is None:
                    continue
                target = (dest_root / rel).resolve()
                if not target.is_relative_to(dest_root):
                    continue
                extracted = tf.extractfile(member)
                if extracted is None:
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with extracted, target.open("wb") as dst:
                    shutil.copyfileobj(extracted, dst)
        return

    raise ValueError(f"Unsupported or corrupted archive: {archive_path.name}")
