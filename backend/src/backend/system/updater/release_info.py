"""Cached GitHub Releases metadata lookup for updater changelog and asset size fallback."""

from __future__ import annotations

import json
import os
import platform
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Literal

from backend.system.schemas import ReleaseInfoResponse
from backend.system.updater.core import detect_platform_key

DEFAULT_GITHUB_RELEASES_API_BASE = (
    "https://api.github.com/repos/lora-studio/lora-studio/releases/tags"
)
GITHUB_RELEASE_TAG_URL_BASE = "https://github.com/lora-studio/lora-studio/releases/tag"

_ALLOWED_API_HOSTS: frozenset[str] = frozenset({"api.github.com"})
_RELEASE_TAG_RE = re.compile(r"^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?)$")

_CACHE_TTL_SECONDS = 900.0
_CACHE_MAX_ENTRIES = 16
_CACHE_LOCK = threading.Lock()
_CACHE: dict[tuple[str, str, str, str], tuple[float, ReleaseInfoResponse]] = {}

UpdaterClientMode = Literal["desktop", "headless", "web"]


def clear_release_info_cache() -> None:
    """Clear the in-memory release-info TTL cache (used by tests)."""
    with _CACHE_LOCK:
        _CACHE.clear()


def _normalize_release_tag(raw_tag: str) -> tuple[str, str]:
    cleaned = raw_tag.strip()
    match = _RELEASE_TAG_RE.match(cleaned)
    if match is None:
        raise ValueError(f"Invalid release tag: {raw_tag!r}")
    version = match.group(1)
    return (f"v{version}", version)


def _validate_api_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme != "https":
        raise ValueError(f"Release info API URL must use https:// (got {parsed.scheme!r}).")
    host = (parsed.hostname or "").lower()
    extra_hosts = {
        h.strip().lower()
        for h in os.environ.get("LORA_STUDIO_UPDATER_ALLOWED_HOSTS", "").split(",")
        if h.strip()
    }
    if host not in (_ALLOWED_API_HOSTS | extra_hosts):
        raise ValueError(f"Untrusted release info API host: {host!r}.")
    return url.strip()


def _valid_download_assets(assets: list[dict[str, Any]]) -> list[tuple[str, int]]:
    items: list[tuple[str, int]] = []
    for asset in assets:
        if not isinstance(asset, dict):
            continue
        name = asset.get("name")
        size = asset.get("size")
        if not isinstance(name, str) or not name:
            continue
        lower = name.lower()
        if lower.endswith(".sig") or lower.endswith(".json"):
            continue
        if isinstance(size, bool) or not isinstance(size, int) or size <= 0:
            continue
        items.append((name, size))
    return items


def select_release_asset(
    assets: list[dict[str, Any]],
    *,
    mode: UpdaterClientMode,
    platform_name: str | None = None,
    machine: str | None = None,
) -> tuple[str | None, int | None]:
    """Select the most appropriate release asset name and byte size for the current platform."""
    candidates = _valid_download_assets(assets)
    if not candidates:
        return (None, None)

    if mode == "headless":
        plat_key = detect_platform_key(platform_name=platform_name, machine=machine)
        if plat_key is None:
            return (None, None)
        expected = f"lora-studio-headless-{plat_key}.tar.gz"
        for name, size in candidates:
            if name == expected:
                return (name, size)
        return (None, None)

    plat = (platform_name if platform_name is not None else sys.platform).strip().lower()
    arch = (machine if machine is not None else platform.machine()).strip().lower()

    if plat.startswith("win"):
        for suffix in ("-setup.exe", ".msi"):
            for name, size in candidates:
                if name.lower().endswith(suffix):
                    return (name, size)
        return (None, None)

    if plat == "darwin":
        is_arm = arch in {"aarch64", "arm64"}
        tarballs = [(n, s) for n, s in candidates if n.lower().endswith(".app.tar.gz")]
        if tarballs:
            if is_arm:
                for name, size in tarballs:
                    low = name.lower()
                    if "aarch64" in low or "arm64" in low:
                        return (name, size)
            return tarballs[0]
        for name, size in candidates:
            if name.lower().endswith(".dmg"):
                return (name, size)
        return (None, None)

    if plat.startswith("linux"):
        for suffix in (".appimage", ".deb", ".rpm"):
            for name, size in candidates:
                if name.lower().endswith(suffix):
                    return (name, size)
        return (None, None)

    return (None, None)


def fetch_release_info(
    *,
    tag: str,
    mode: UpdaterClientMode = "desktop",
    api_base_url: str | None = None,
) -> ReleaseInfoResponse:
    """Fetch cached GitHub Release metadata (notes + platform asset size) for a tag."""
    normalized_tag, version = _normalize_release_tag(tag)
    plat_name = sys.platform
    machine = platform.machine()
    cache_key = (normalized_tag, mode, plat_name, machine)
    now = time.monotonic()

    with _CACHE_LOCK:
        cached = _CACHE.get(cache_key)
        if cached is not None:
            expires_at, info = cached
            if now < expires_at:
                return info.model_copy()

    base = (api_base_url or DEFAULT_GITHUB_RELEASES_API_BASE).rstrip("/")
    url = _validate_api_url(f"{base}/{normalized_tag}")
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "LoRA-Studio-Updater",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Failed to fetch release info for {normalized_tag}: {exc}") from exc

    if not isinstance(payload, dict):
        raise RuntimeError(f"Unexpected release info payload for {normalized_tag}.")

    raw_assets = payload.get("assets")
    assets = raw_assets if isinstance(raw_assets, list) else []
    asset_name, asset_size = select_release_asset(
        assets,
        mode=mode,
        platform_name=plat_name,
        machine=machine,
    )

    html_url = payload.get("html_url")
    published_at = payload.get("published_at")
    body = payload.get("body")

    info = ReleaseInfoResponse(
        tag=normalized_tag,
        version=version,
        html_url=(
            html_url
            if isinstance(html_url, str) and html_url.startswith("https://")
            else f"{GITHUB_RELEASE_TAG_URL_BASE}/{normalized_tag}"
        ),
        published_at=published_at if isinstance(published_at, str) and published_at else None,
        body=body if isinstance(body, str) and body.strip() else None,
        asset_name=asset_name,
        asset_size_bytes=asset_size,
    )

    with _CACHE_LOCK:
        if len(_CACHE) >= _CACHE_MAX_ENTRIES and cache_key not in _CACHE:
            oldest_key = min(_CACHE, key=lambda k: _CACHE[k][0])
            _CACHE.pop(oldest_key, None)
        _CACHE[cache_key] = (now + _CACHE_TTL_SECONDS, info.model_copy())

    return info
