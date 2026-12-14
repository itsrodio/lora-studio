"""Centralized path validation and containment helpers for local filesystem access."""

from __future__ import annotations

import os
from pathlib import Path

_FORBIDDEN_POSIX_PREFIXES: tuple[str, ...] = ("/proc", "/sys", "/dev")


def _allowed_local_roots() -> tuple[str, ...]:
    """Return OS-provided root prefixes for validating absolute local filesystem paths."""
    if os.name == "nt" and hasattr(os, "listdrives"):
        roots: list[str] = []
        for drive in os.listdrives():
            roots.append(drive)
            low = drive.lower()
            if low != drive:
                roots.append(low)
        return tuple(roots)
    return (os.sep,)


def validate_safe_segment(value: str, label: str = "identifier") -> str:
    """Ensure a single path segment (e.g. dataset_id, item_id) cannot traverse directories."""
    if not value or "\x00" in value or value in (".", ".."):
        raise ValueError(f"Invalid {label}: {value!r}")
    if "/" in value or "\\" in value or ":" in value:
        raise ValueError(f"Invalid {label}: {value!r}")
    if any(ord(ch) < 32 for ch in value):
        raise ValueError(f"Invalid {label}: {value!r}")
    return value


def safe_subpath(base_dir: Path, *parts: str) -> Path:
    """Join single-segment untrusted components under base_dir and guarantee containment."""
    if not parts:
        raise ValueError("At least one relative path component is required")
    base_str = os.path.normpath(os.path.realpath(str(base_dir)))
    base_prefix = base_str if base_str.endswith(os.sep) else base_str + os.sep
    clean_parts = [validate_safe_segment(part, "path segment") for part in parts]
    fullpath = os.path.normpath(os.path.join(base_str, *clean_parts))
    if not fullpath.startswith(base_prefix):
        raise ValueError("Path escapes allowed base directory")
    resolved = os.path.realpath(fullpath)
    if not resolved.startswith(base_prefix):
        raise ValueError("Resolved path escapes allowed base directory")
    return Path(resolved)


def safe_relpath(base_dir: Path, rel_path: Path | str) -> Path:
    """Resolve a multi-segment relative path under base_dir and guarantee containment."""
    raw = str(rel_path)
    if not raw or "\x00" in raw:
        raise ValueError("Invalid relative path")
    base_str = os.path.normpath(os.path.realpath(str(base_dir)))
    base_prefix = base_str if base_str.endswith(os.sep) else base_str + os.sep
    fullpath = os.path.normpath(os.path.join(base_str, raw))
    if not fullpath.startswith(base_prefix):
        raise ValueError("Path escapes allowed base directory")
    resolved = os.path.realpath(fullpath)
    if not resolved.startswith(base_prefix):
        raise ValueError("Resolved path escapes allowed base directory")
    return Path(resolved)


def resolve_local_user_path(raw_path: str) -> Path:
    """Validate and normalize a user-selected local filesystem path.

    Intended for local desktop operations (folder import/export, model dirs, engine path):
    - Rejects empty strings, null bytes, control characters, and explicit '..' traversal segments.
    - Expands only the current user's '~' prefix via Path.home() (never '~otheruser').
    - Normalizes and verifies the path resides under a valid local filesystem root and
      outside sensitive pseudo-filesystems (/proc, /sys, /dev).
    """
    cleaned = raw_path.strip()
    if not cleaned:
        raise ValueError("Path cannot be empty.")
    if "\x00" in cleaned or any(ord(ch) < 32 for ch in cleaned):
        raise ValueError("Path contains invalid control characters.")

    if ".." in cleaned.replace("\\", "/").split("/"):
        raise ValueError("Path traversal segments ('..') are not allowed.")

    if cleaned == "~":
        expanded = str(Path.home())
    elif cleaned.startswith(("~/", "~\\")):
        expanded = os.path.join(str(Path.home()), cleaned[2:])
    elif cleaned.startswith("~"):
        raise ValueError("Home expansion for other users ('~user') is not allowed.")
    else:
        expanded = cleaned

    if not os.path.isabs(expanded):
        expanded = os.path.abspath(expanded)

    normalized = os.path.normpath(expanded)

    if os.name != "nt":
        for forbidden in _FORBIDDEN_POSIX_PREFIXES:
            if normalized == forbidden or normalized.startswith(forbidden + os.sep):
                raise ValueError(f"Access to system directory '{forbidden}' is not allowed.")

    for root in _allowed_local_roots():
        if normalized.startswith(root):
            resolved = os.path.realpath(normalized)
            if os.name != "nt":
                for forbidden in _FORBIDDEN_POSIX_PREFIXES:
                    if resolved == forbidden or resolved.startswith(forbidden + os.sep):
                        raise ValueError(
                            f"Access to system directory '{forbidden}' is not allowed."
                        )
            return Path(resolved)

    raise ValueError(f"Invalid or unsupported local filesystem path: {raw_path}")
