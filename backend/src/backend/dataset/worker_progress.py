"""Progress and tqdm output parsing helpers for dataset subprocess workers."""

from __future__ import annotations

import re

_TQDM_LINE_RE = re.compile(
    r"^(?P<label>.+?):\s*(?P<pct>\d{1,3})%\|[^|]*\|\s*(?P<count>[^\s\[]+)"
    r"(?:\s*\[(?P<elapsed>[^<\]]+)(?:<(?P<eta>[^,\]]+))?(?:,\s*(?P<rate>[^\]]+))?\])?"
)
_BAR_FALLBACK_RE = re.compile(r"\|[\u2588-\u258f#=\-\s]*\|")
_PROGRESS_KEYWORDS = (
    "Loading checkpoint shards",
    "Fetching",
    "Downloading",
    "model-",
    "%|",
)


def format_tqdm_status(raw: str) -> str:
    """Turn raw tqdm stderr progress lines into clean UI text without ASCII/block bars."""
    text = raw.strip()
    match = _TQDM_LINE_RE.match(text)
    if not match:
        cleaned = _BAR_FALLBACK_RE.sub(" ", text)
        return " ".join(cleaned.split())[:140]

    label = match.group("label").strip()
    pct = match.group("pct")
    count = match.group("count").strip()
    eta = (match.group("eta") or "").strip()

    meta: list[str] = []
    if count:
        meta.append(count)
    if eta and eta != "?":
        meta.append(f"ETA {eta}")
    suffix = f" ({' · '.join(meta)})" if meta else ""
    return f"{label}: {pct}%{suffix}"[:140]
