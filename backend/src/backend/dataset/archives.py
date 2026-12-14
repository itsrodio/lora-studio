from __future__ import annotations

import tarfile
import zipfile
from pathlib import Path
from typing import BinaryIO

from backend.path_safety import safe_relpath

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

MAX_ARCHIVE_FILES = 10_000
MAX_ARCHIVE_MEMBER_BYTES = 512 * 1024 * 1024  # 512 MiB per file
MAX_ARCHIVE_TOTAL_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB total extracted
_COPY_CHUNK_BYTES = 64 * 1024

_WINDOWS_RESERVED_NAMES: frozenset[str] = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)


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
    if "\x00" in raw_path:
        return None
    normalized = raw_path.replace("\\", "/").lstrip("/")
    clean_parts: list[str] = []
    for part in normalized.split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            return None
        if ":" in part or any(ord(ch) < 32 for ch in part):
            return None
        stem_upper = part.rstrip(". ").split(".", 1)[0].upper()
        if stem_upper in _WINDOWS_RESERVED_NAMES:
            return None
        clean_parts.append(part)
    if not clean_parts or is_ignored_metadata_path(clean_parts):
        return None
    return Path(*clean_parts)


def _copy_limited(
    src: BinaryIO,
    target: Path,
    *,
    max_member_bytes: int,
    remaining_total: int,
) -> int:
    written = 0
    limit = min(max_member_bytes, remaining_total)
    try:
        with target.open("wb") as dst:
            while True:
                chunk = src.read(_COPY_CHUNK_BYTES)
                if not chunk:
                    break
                written += len(chunk)
                if written > limit:
                    raise ValueError(
                        "Archive exceeds maximum allowed extracted size limits "
                        "(possible decompression bomb)."
                    )
                dst.write(chunk)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return written


def extract_archive(
    archive_path: Path,
    dest_dir: Path,
    *,
    max_files: int = MAX_ARCHIVE_FILES,
    max_member_bytes: int = MAX_ARCHIVE_MEMBER_BYTES,
    max_total_bytes: int = MAX_ARCHIVE_TOTAL_BYTES,
) -> None:
    """Safely extract supported zip/tar archives into dest_dir without path traversal or bombs."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_root = dest_dir.resolve()
    lower = archive_path.name.lower()
    extracted_files = 0
    extracted_bytes = 0

    if lower.endswith(".zip"):
        try:
            with zipfile.ZipFile(archive_path, "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    rel = sanitize_relative_path(info.filename)
                    if rel is None:
                        continue
                    try:
                        target = safe_relpath(dest_root, rel)
                    except ValueError:
                        continue
                    extracted_files += 1
                    if extracted_files > max_files:
                        raise ValueError(f"Archive contains too many files (limit: {max_files}).")
                    if info.file_size > max_member_bytes or (
                        extracted_bytes + info.file_size > max_total_bytes
                    ):
                        raise ValueError(
                            "Archive exceeds maximum allowed extracted size limits "
                            "(possible decompression bomb)."
                        )
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as src:
                        extracted_bytes += _copy_limited(
                            src,
                            target,
                            max_member_bytes=max_member_bytes,
                            remaining_total=max_total_bytes - extracted_bytes,
                        )
            return
        except ValueError:
            raise
        except (zipfile.BadZipFile, zipfile.LargeZipFile, EOFError, OSError) as exc:
            raise ValueError(
                f"Corrupted or invalid ZIP archive '{archive_path.name}': {exc}"
            ) from exc

    try:
        is_tar = tarfile.is_tarfile(archive_path)
    except OSError as exc:
        raise ValueError(f"Could not read archive '{archive_path.name}': {exc}") from exc

    if is_tar:
        try:
            with tarfile.open(archive_path, "r:*") as tf:
                for member in tf.getmembers():
                    if not member.isfile():
                        continue
                    rel = sanitize_relative_path(member.name)
                    if rel is None:
                        continue
                    try:
                        target = safe_relpath(dest_root, rel)
                    except ValueError:
                        continue
                    extracted_files += 1
                    if extracted_files > max_files:
                        raise ValueError(f"Archive contains too many files (limit: {max_files}).")
                    if member.size > max_member_bytes or (
                        extracted_bytes + member.size > max_total_bytes
                    ):
                        raise ValueError(
                            "Archive exceeds maximum allowed extracted size limits "
                            "(possible decompression bomb)."
                        )
                    extracted = tf.extractfile(member)
                    if extracted is None:
                        continue
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with extracted:
                        extracted_bytes += _copy_limited(
                            extracted,
                            target,
                            max_member_bytes=max_member_bytes,
                            remaining_total=max_total_bytes - extracted_bytes,
                        )
            return
        except ValueError:
            raise
        except (tarfile.TarError, EOFError, OSError) as exc:
            raise ValueError(
                f"Corrupted or invalid TAR archive '{archive_path.name}': {exc}"
            ) from exc

    raise ValueError(f"Unsupported or corrupted archive: {archive_path.name}")
