from __future__ import annotations

import contextlib
import re
import shutil
from pathlib import Path

from backend.runners.presets import BASE_MODELS
from backend.runners.schemas import BaseModelOption
from backend.system.models import get_effective_hf_home, resolve_local_model_path

_MIN_RUN_OVERHEAD_GB = 4.0
_HARD_MIN_DISK_GB = 2.0
_IP_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
_REQ_ID_RE = re.compile(r"\(Request ID:[^)]+\)\s*", re.IGNORECASE)
_HF_REPO_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*$")


def is_hf_repo_id(value: str) -> bool:
    """Return True if value looks like a safe 'org/repo' Hugging Face repository ID."""
    cleaned = value.strip()
    if not cleaned or ".." in cleaned or ":" in cleaned or "\\" in cleaned:
        return False
    return bool(_HF_REPO_ID_RE.match(cleaned))


def _scrub_diagnostic_line(line: str) -> str:
    cleaned = _REQ_ID_RE.sub("", line).strip()
    cleaned = _IP_RE.sub("<redacted-ip>", cleaned)
    return cleaned[:260]


def _get_model_meta(base_model: str) -> BaseModelOption | None:
    return BASE_MODELS.get(base_model)  # type: ignore[arg-type]


def _hf_repo_url(hf_repo: str) -> str:
    return f"https://huggingface.co/{hf_repo}"


def _find_hf_hub_snapshot(hf_repo: str) -> str | None:
    """Directly inspect HF_HOME hub cache for an already-downloaded repo snapshot."""
    if "/" not in hf_repo:
        return None
    org, repo = hf_repo.split("/", 1)
    folder_name = f"models--{org}--{repo}"
    hf_home = Path(get_effective_hf_home())
    candidates = [
        hf_home / "hub" / folder_name / "snapshots",
        hf_home / folder_name / "snapshots",
    ]
    for snapshots_dir in candidates:
        if not snapshots_dir.is_dir():
            continue
        try:
            subdirs = sorted(
                (p for p in snapshots_dir.iterdir() if p.is_dir()),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
        except OSError:
            continue
        for snap in subdirs:
            if (snap / "model_index.json").is_file() or any(snap.rglob("*.safetensors")):
                return str(snap.resolve())
    return None


def find_cached_base_model(hf_repo: str) -> str | None:
    """Find an already-downloaded local copy of a base model via index or direct HF cache."""
    indexed = resolve_local_model_path(hf_repo)
    if indexed:
        return indexed
    return _find_hf_hub_snapshot(hf_repo)


def _free_disk_gb_for_path(target: Path) -> float:
    probe = target
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        return round(usage.free / (1024**3), 1)
    except OSError:
        return 0.0


def safe_read_log_tail(
    log_file: Path, max_lines: int = 300, max_bytes: int = 256 * 1024
) -> list[str]:
    """Read the last `max_lines` from a job train.log file bounded by `max_bytes`."""
    if not log_file.is_file():
        return []
    try:
        size = log_file.stat().st_size
        with log_file.open("rb") as fh:
            if size > max_bytes:
                fh.seek(size - max_bytes)
                raw = fh.read()
                # Drop potentially split first line
                newline_idx = raw.find(b"\n")
                if newline_idx != -1:
                    raw = raw[newline_idx + 1 :]
            else:
                raw = fh.read()
        lines = raw.decode("utf-8", errors="replace").splitlines()
        return lines[-max_lines:]
    except OSError:
        return []


def resolve_job_log_path(work_dir: Path | None) -> Path | None:
    """Return the validated train.log path inside a job work_dir if present."""
    if work_dir is None:
        return None
    with contextlib.suppress(OSError, ValueError):
        log_path = (work_dir / "train.log").resolve()
        if log_path.is_relative_to(work_dir.resolve()) and log_path.is_file():
            return log_path
    return None
