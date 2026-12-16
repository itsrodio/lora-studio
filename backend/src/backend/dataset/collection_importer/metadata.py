"""Metadata, manifest, and naming helpers for collection imports."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from backend.dataset import service
from backend.dataset.archives import ARCHIVE_SUFFIXES
from backend.dataset.exporter import MANIFEST_FILENAME

_KOHYA_DIR_RE = re.compile(r"^(\d+)_(.+)$")
_EXPORT_SUFFIX_RE = re.compile(
    r"(?:_\d+img)?(?:_(?:flat|kohya|huggingface|export))?(?:_\d{8})?$",
    re.IGNORECASE,
)


def _strip_archive_ext(name: str) -> str:
    low = name.lower()
    for suffix in ARCHIVE_SUFFIXES:
        if low.endswith(suffix):
            return name[: -len(suffix)]
    return Path(name).stem


def _pretty_dataset_name(raw: str) -> str:
    cleaned = _EXPORT_SUFFIX_RE.sub("", raw.strip())
    cleaned = re.sub(r"[_-]+", " ", cleaned).strip()
    return (cleaned or raw.strip() or "Imported Dataset")[:120]


def _disambiguate_dataset_name(desired: str) -> str:
    existing = {ds.name.lower() for ds in service.list_datasets()}
    base = desired.strip()[:110] or "Imported Dataset"
    if base.lower() not in existing:
        return base
    counter = 2
    while f"{base} ({counter})".lower() in existing:
        counter += 1
    return f"{base} ({counter})"


def _find_manifest(root: Path) -> tuple[Path, dict[str, Any]] | None:
    for candidate in sorted(root.rglob(MANIFEST_FILENAME)):
        if not candidate.is_file():
            continue
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("app") == "lora-studio":
                return candidate, data
        except Exception:
            continue
    return None


def _load_hf_metadata_captions(root: Path) -> dict[str, str]:
    captions: dict[str, str] = {}
    for meta_file in sorted(root.rglob("metadata.jsonl")):
        if not meta_file.is_file():
            continue
        parent = meta_file.parent
        try:
            lines = meta_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for raw_line in lines:
            line = raw_line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if not isinstance(row, dict):
                continue
            file_name = str(row.get("file_name", "")).strip()
            text = str(row.get("text", "")).strip()
            if file_name and text:
                try:
                    rel = (parent / file_name).resolve()
                    captions[str(rel)] = text
                except OSError:
                    pass
                captions[file_name.lower()] = text
    return captions


def _infer_kohya_trigger(root: Path) -> str:
    for entry in sorted(root.rglob("*")):
        if not entry.is_dir():
            continue
        match = _KOHYA_DIR_RE.match(entry.name)
        if match:
            concept = match.group(2).replace("_", " ").strip()
            if concept:
                return concept[:120]
    return ""
