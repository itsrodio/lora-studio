from __future__ import annotations

import re
from typing import Any

from backend.runners.schemas import TrainingPhase

_STEP_LOSS_RE = re.compile(
    r"(?P<step>\d+)\s*/\s*(?P<total>\d+).*?loss[:=\s]+(?P<loss>[0-9]+(?:\.[0-9]+)?(?:e[+-]?\d+)?)",
    re.IGNORECASE,
)
_LR_RE = re.compile(r"lr[:=\s]+(?P<lr>[0-9]+(?:\.[0-9]+)?(?:e[+-]?\d+)?)", re.IGNORECASE)
_IT_PER_SEC_RE = re.compile(r"(?P<rate>[0-9]+(?:\.[0-9]+)?)\s*it/s", re.IGNORECASE)
_SEC_PER_IT_RE = re.compile(r"(?P<rate>[0-9]+(?:\.[0-9]+)?)\s*s/it", re.IGNORECASE)
_STEP_FROM_FILENAME_RE = re.compile(r"(?:step[_-]?|_)(?P<step>\d{2,6})", re.IGNORECASE)
_PCT_RE = re.compile(r"(?P<pct>\d{1,3})%")
_TRANSFER_SIZE_RE = re.compile(
    r"(?P<size>\d+(?:\.\d+)?\s*[KMGT]?i?B(?:\s*/\s*\d+(?:\.\d+)?\s*[KMGT]?i?B)?)"
    r"(?:,\s*(?P<speed>\d+(?:\.\d+)?\s*[KMGT]?i?B/s))?",
    re.IGNORECASE,
)
_FETCHING_FILES_RE = re.compile(
    r"fetching\s+\d+\s+files?.*?(?P<pct>\d{1,3})%.*?(?P<done>\d+/\d+)",
    re.IGNORECASE,
)
_DOWNLOAD_FILE_RE = re.compile(
    r"(?:downloading|reconstructing|model|diffusion|transformer|unet|vae|text_encoder|"
    r"\.safetensors|\.bin|\.pt|\.json)",
    re.IGNORECASE,
)
_TQDM_BAR_RE = re.compile(r"^(?P<label>.*?):\s*\d{1,3}%\|[^|]*\|\s*(?P<count>[^\s\[]+)")

_PROGRESS_LINE_PREFIXES: tuple[str, ...] = (
    "downloading bytes:",
    "reconstructing (",
    "fetching ",
    "loading checkpoint shards:",
)


def _progress_line_bucket(line: str) -> str | None:
    lower = line.lstrip().lower()
    for prefix in _PROGRESS_LINE_PREFIXES:
        if lower.startswith(prefix):
            return prefix
    return None


def format_subprocess_exit_error(rc: int, recent_logs: list[str]) -> str:
    """Turn a non-zero ai-toolkit exit code + recent logs into an actionable error message."""
    # Windows STATUS_ACCESS_VIOLATION (0xC0000005) — unsigned or signed 32-bit
    if rc in (3221225477, -1073741819):
        return (
            "ai-toolkit crashed with Windows Access Violation (0xC0000005 / code 3221225477). "
            "On 8–16 GB RAM systems this usually happens when loading or quantizing a large "
            "model (like FLUX 23.8 GB) runs out of system RAM / pagefile. Try SDXL 1.0 Base "
            "or increase Windows virtual memory (pagefile)."
        )
    # Windows STATUS_STACK_BUFFER_OVERRUN (0xC0000409)
    if rc in (3221226505, -1073740791):
        return (
            "ai-toolkit crashed with Windows native fatal error (0xC0000409). "
            "Check VRAM/RAM headroom and GPU driver compatibility."
        )
    # POSIX SIGKILL (OOM killer)
    if rc in (-9, 137):
        return (
            f"ai-toolkit was killed by the OS (exit code {rc}), typically due to running out "
            "of system RAM (OOM killer). Try a smaller model or lower VRAM/RAM preset."
        )

    # Extract last concrete Python/HF error line when present
    for line in reversed(recent_logs[-40:]):
        stripped = line.strip()
        if any(
            token in stripped
            for token in (
                "GatedRepoError:",
                "OutOfMemoryError:",
                "CUDA out of memory",
                "RuntimeError:",
                "ValueError:",
                "OSError:",
                "ModuleNotFoundError:",
                "ImportError:",
                "Error running job:",
            )
        ):
            return f"ai-toolkit exited with code {rc}: {stripped[:260]}"

    return f"ai-toolkit exited with code {rc}"


def parse_training_log_line(line: str) -> dict[str, Any] | None:
    """Parse ai-toolkit / tqdm progress lines into structured training telemetry."""
    match = _STEP_LOSS_RE.search(line)
    if not match:
        return None

    step = int(match.group("step"))
    total = int(match.group("total"))
    loss = float(match.group("loss"))

    lr: float | None = None
    lr_match = _LR_RE.search(line)
    if lr_match:
        lr = float(lr_match.group("lr"))

    steps_per_sec: float | None = None
    it_match = _IT_PER_SEC_RE.search(line)
    if it_match:
        steps_per_sec = round(float(it_match.group("rate")), 3)
    else:
        sit_match = _SEC_PER_IT_RE.search(line)
        if sit_match:
            sec_per_it = float(sit_match.group("rate"))
            if sec_per_it > 0:
                steps_per_sec = round(1.0 / sec_per_it, 3)

    return {
        "step": step,
        "total_steps": total,
        "loss": loss,
        "learning_rate": lr,
        "steps_per_sec": steps_per_sec,
    }


def _extract_percent(line: str) -> int | None:
    match = _PCT_RE.search(line)
    if not match:
        return None
    return max(0, min(100, int(match.group("pct"))))


def _format_transfer_suffix(line: str) -> str:
    match = _TRANSFER_SIZE_RE.search(line)
    if not match:
        return ""
    size_part = " ".join(match.group("size").split())
    speed_part = match.group("speed")
    if speed_part:
        return f" ({size_part}, {speed_part})"
    return f" ({size_part})"


def _format_tqdm_phase_message(line: str, fallback_label: str | None = None) -> str:
    """Convert raw tqdm bar lines into a clean '<Label> (<done>/<total>)' summary."""
    match = _TQDM_BAR_RE.match(line)
    if match:
        raw_label = match.group("label").rstrip(".").strip()
        label = fallback_label or raw_label or "Working"
        count = match.group("count").strip()
        return f"{label} ({count})" if count else label
    cleaned = re.sub(r"\|[█▉▊▋▌▍▎▏#\s]+\|", "", line)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return (fallback_label or cleaned)[:110]


def parse_training_phase_line(
    line: str,
    current_step: int = 0,
) -> tuple[TrainingPhase, str, int | None] | None:
    """Detect model download, loading, caching, sampling, and checkpoint-saving phases from logs."""
    stripped = line.strip()
    if not stripped or stripped.startswith(('"', "{", "}", "[", "]")):
        return None
    lower = stripped.lower()

    # 1. Hugging Face / Xet weight downloads (most common before step 1)
    fetch_match = _FETCHING_FILES_RE.search(stripped)
    if fetch_match:
        pct = max(0, min(100, int(fetch_match.group("pct"))))
        done = fetch_match.group("done")
        return ("downloading", f"Fetching base model files ({done})", pct)

    if "reconstructing" in lower or "downloading bytes" in lower or "downloading (" in lower:
        pct = _extract_percent(stripped)
        suffix = _format_transfer_suffix(stripped)
        return ("downloading", f"Downloading base model weights{suffix}", pct)

    if current_step == 0 and "%" in stripped and _DOWNLOAD_FILE_RE.search(stripped):
        has_size_or_bar = "|" in stripped or _TRANSFER_SIZE_RE.search(stripped) is not None
        if has_size_or_bar:
            pct = _extract_percent(stripped)
            suffix = _format_transfer_suffix(stripped)
            return ("downloading", f"Downloading base model weights{suffix}", pct)

    # 2. Caching latents / text embeddings
    if (
        "caching latents" in lower
        or "cache_latents" in lower
        or "caching text" in lower
        or "caching embeddings" in lower
    ):
        pct = _extract_percent(stripped)
        label = (
            "Caching text embeddings"
            if ("text" in lower or "embedding" in lower)
            else "Caching dataset latents"
        )
        return ("caching", _format_tqdm_phase_message(stripped, label), pct)

    # 3. Loading / quantizing base model into VRAM
    if current_step == 0 and any(
        token in lower
        for token in (
            "loading model",
            "loading flux",
            "loading sd",
            "loading transformer",
            "loading unet",
            "loading vae",
            "loading text encoder",
            "loading pipeline components",
            "loading weights",
            "loading checkpoint shards",
            "quantizing",
            "creating lora",
            "create lora network",
            "moving model",
            "preparing model",
            "loading adapter",
        )
    ):
        pct = _extract_percent(stripped)
        return ("loading_model", _format_tqdm_phase_message(stripped), pct)

    # 4. Baseline or mid-training sampling & checkpoint saving
    if (
        "generating baseline samples" in lower
        or "generating images" in lower
        or "generating sample" in lower
    ):
        pct = _extract_percent(stripped)
        return (
            "sampling",
            _format_tqdm_phase_message(stripped, "Generating validation samples"),
            pct,
        )

    if (
        current_step > 0
        and "saving" in lower
        and any(token in lower for token in ("checkpoint", "lora", "safetensors", "model"))
    ):
        return ("saving", "Saving LoRA checkpoint...", None)

    return None
