"""Core atomic self-update helpers for LoRA Studio Headless installations."""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.parse
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.path_safety import safe_subpath, validate_safe_segment
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    strip_inherited_python_env,
    terminate_process_tree,
)

RESTART_EXIT_CODE = 42
DEFAULT_MANIFEST_URL = (
    "https://github.com/lora-studio/lora-studio/releases/latest/download/headless-latest.json"
)
_ALLOWED_DOWNLOAD_HOSTS: frozenset[str] = frozenset(
    {
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    }
)


def parse_semver_tuple(raw: str) -> tuple[int, ...]:
    """Parse a semantic version string (e.g. 'v1.4.0' or '1.4.0-rc1') into ints."""
    cleaned = raw.strip().lstrip("vV")
    core = cleaned.split("-", 1)[0].split("+", 1)[0]
    parts: list[int] = []
    for seg in core.split("."):
        if not seg.isdigit():
            raise ValueError(f"Invalid semantic version: {raw!r}")
        parts.append(int(seg))
    if not parts:
        raise ValueError(f"Invalid semantic version: {raw!r}")
    return tuple(parts)


def is_newer_version(candidate: str, current: str) -> bool:
    """Return True if candidate version is strictly greater than current version."""
    cand_tuple = parse_semver_tuple(candidate)
    curr_tuple = parse_semver_tuple(current)
    width = max(len(cand_tuple), len(curr_tuple))
    cand_padded = cand_tuple + (0,) * (width - len(cand_tuple))
    curr_padded = curr_tuple + (0,) * (width - len(curr_tuple))
    return cand_padded > curr_padded


def detect_platform_key(
    *,
    platform_name: str | None = None,
    machine: str | None = None,
) -> str | None:
    """Return headless bundle platform key ('linux-x86_64' / 'linux-aarch64') or None."""
    plat = (platform_name if platform_name is not None else sys.platform).strip().lower()
    if not plat.startswith("linux"):
        return None
    arch = (machine if machine is not None else platform.machine()).strip().lower()
    if arch in {"x86_64", "amd64"}:
        return "linux-x86_64"
    if arch in {"aarch64", "arm64"}:
        return "linux-aarch64"
    return None


def resolve_install_dir() -> Path | None:
    """Return managed headless installation directory when LORA_STUDIO_INSTALL_DIR is set."""
    raw = os.environ.get("LORA_STUDIO_INSTALL_DIR", "").strip()
    if not raw:
        return None
    return Path(raw).expanduser().resolve()


def is_self_update_supported() -> tuple[bool, bool, str | None]:
    """Return ``(can_check, can_install, unsupported_reason)`` for the current runtime."""
    if os.environ.get("LORA_STUDIO_DISABLE_SELF_UPDATE") == "1":
        return (
            False,
            False,
            "Self-update is disabled via LORA_STUDIO_DISABLE_SELF_UPDATE=1.",
        )

    install_dir = resolve_install_dir()
    plat_key = detect_platform_key()
    if install_dir is not None and plat_key is not None and install_dir.is_dir():
        return (True, True, None)
    if install_dir is not None and plat_key is None:
        return (
            True,
            False,
            "Automatic headless updates are supported on Linux x86_64 and aarch64.",
        )
    return (
        True,
        False,
        "In-app updates require a managed headless installation (scripts/install.sh).",
    )


def validate_download_url(url: str) -> str:
    """Validate that an update manifest/archive URL uses HTTPS and an allowed GitHub host."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme != "https":
        raise ValueError(f"Update download URL must use https:// (got {parsed.scheme!r}).")
    host = (parsed.hostname or "").lower()
    extra_hosts = {
        h.strip().lower()
        for h in os.environ.get("LORA_STUDIO_UPDATER_ALLOWED_HOSTS", "").split(",")
        if h.strip()
    }
    allowed = _ALLOWED_DOWNLOAD_HOSTS | extra_hosts
    if host not in allowed:
        raise ValueError(f"Untrusted update download host: {host!r}.")
    return url.strip()


def fetch_headless_manifest(manifest_url: str | None = None) -> dict[str, Any]:
    """Fetch and validate headless-latest.json from GitHub Releases."""
    raw_url = (
        manifest_url
        or os.environ.get("LORA_STUDIO_HEADLESS_MANIFEST_URL", "").strip()
        or DEFAULT_MANIFEST_URL
    )
    safe_url = validate_download_url(raw_url)
    req = urllib.request.Request(
        safe_url,
        headers={"Accept": "application/json", "User-Agent": "LoRA-Studio-Updater"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    if not isinstance(payload, dict) or "version" not in payload or "platforms" not in payload:
        raise ValueError("Invalid headless update manifest payload.")
    return payload


def verify_sha256(file_path: Path, expected_sha256: str) -> None:
    """Verify SHA-256 hex digest of a downloaded archive."""
    expected = expected_sha256.strip().lower()
    if len(expected) != 64 or any(c not in "0123456789abcdef" for c in expected):
        raise ValueError("Invalid SHA-256 checksum in update manifest.")
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            digest.update(chunk)
    actual = digest.hexdigest().lower()
    if actual != expected:
        raise ValueError(
            f"SHA-256 mismatch for downloaded bundle (expected {expected[:12]}, got {actual[:12]})."
        )


def download_archive_with_progress(
    url: str,
    dest_file: Path,
    progress_cb: Callable[[int, int | None], None] | None = None,
) -> int:
    """Download a tarball safely over HTTPS, validating redirects and reporting progress."""
    safe_url = validate_download_url(url)
    req = urllib.request.Request(safe_url, headers={"User-Agent": "LoRA-Studio-Updater"})
    total_bytes: int | None = None
    downloaded = 0
    with urllib.request.urlopen(req, timeout=60) as resp:
        final_url = resp.geturl()
        if final_url:
            validate_download_url(final_url)
        raw_len = resp.headers.get("Content-Length")
        if raw_len and raw_len.isdigit():
            total_bytes = int(raw_len)
        if progress_cb is not None:
            progress_cb(0, total_bytes)
        with dest_file.open("wb") as out:
            while chunk := resp.read(256 * 1024):
                out.write(chunk)
                downloaded += len(chunk)
                if progress_cb is not None:
                    progress_cb(downloaded, total_bytes)
    return downloaded


def safe_extract_tar_gz(tar_path: Path, target_dir: Path) -> None:
    """Extract a .tar.gz archive safely, blocking Tar Slip, symlinks, and special files."""
    target_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path, "r:gz") as tf:
        members = tf.getmembers()
        for member in members:
            raw_name = member.name.replace("\\", "/")
            if not raw_name or raw_name == ".":
                continue
            if raw_name.startswith("/") or ":" in raw_name:
                raise ValueError(f"Unsafe archive path rejected: {member.name!r}")
            parts = [p for p in raw_name.split("/") if p and p != "."]
            if not parts or ".." in parts:
                raise ValueError(f"Unsafe archive traversal rejected: {member.name!r}")
            if member.issym() or member.islnk():
                raise ValueError(f"Unsafe archive link rejected: {member.name!r}")
            if not (member.isfile() or member.isdir()):
                raise ValueError(f"Unsupported archive entry rejected: {member.name!r}")

            dest_path = safe_subpath(target_dir, *parts)
            if member.isdir():
                dest_path.mkdir(parents=True, exist_ok=True)
                continue

            dest_path.parent.mkdir(parents=True, exist_ok=True)
            src = tf.extractfile(member)
            if src is None:
                raise ValueError(f"Unable to extract archive member: {member.name!r}")
            with src, dest_path.open("wb") as out:
                shutil.copyfileobj(src, out)
            if member.mode & 0o111:
                with contextlib.suppress(OSError):
                    dest_path.chmod(dest_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP)


def run_uv_sync_for_release(
    uv_bin: Path,
    backend_dir: Path,
    log_cb: Callable[[str], None] | None = None,
) -> None:
    """Provision the staged release's isolated Python environment before switching current."""
    env = strip_inherited_python_env(apply_no_color_env(dict(os.environ)))
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    cmd = [str(uv_bin), "sync", "--directory", str(backend_dir), "--locked", "--no-dev"]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    tail: list[str] = []
    try:
        assert proc.stdout is not None
        for raw in proc.stdout:
            line = clean_subprocess_line(raw)
            if not line:
                continue
            tail = [*tail[-4:], line]
            if log_cb is not None:
                log_cb(line)
        rc = proc.wait()
        if rc != 0:
            detail = " | ".join(tail[-3:])
            raise RuntimeError(f"uv sync failed (exit code {rc}): {detail}")
    finally:
        if proc.poll() is None:
            terminate_process_tree(proc)
        if proc.stdout is not None:
            with contextlib.suppress(OSError):
                proc.stdout.close()


def atomic_switch_current(install_dir: Path, target_release: Path) -> None:
    """Atomically switch install_dir/current symlink to target_release."""
    current_link = install_dir / "current"
    tmp_link = install_dir / f".current.tmp.{os.getpid()}"
    if tmp_link.exists() or tmp_link.is_symlink():
        tmp_link.unlink()
    try:
        os.symlink(target_release, tmp_link, target_is_directory=True)
        os.replace(tmp_link, current_link)
    except OSError:
        with contextlib.suppress(OSError):
            if tmp_link.exists() or tmp_link.is_symlink():
                tmp_link.unlink()
        if sys.platform != "win32":
            raise
        # Non-admin Windows environments may disallow symlinks in tests; track active tag marker.
        (install_dir / ".current-release").write_text(target_release.name, encoding="utf-8")


def prune_old_releases(releases_dir: Path, keep_names: set[str], keep_previous: int = 1) -> None:
    """Delete old release directories, preserving current and up to keep_previous older ones."""
    if not releases_dir.is_dir():
        return
    candidates = [
        p
        for p in releases_dir.iterdir()
        if p.is_dir() and not p.name.endswith(".tmp") and p.name not in keep_names
    ]
    candidates.sort(key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    for stale in candidates[keep_previous:]:
        shutil.rmtree(stale, ignore_errors=True)


def stage_and_install_release(
    *,
    install_dir: Path,
    tag: str,
    download_url: str,
    expected_sha256: str,
    keep_previous: int = 1,
    progress_cb: Callable[[int, int | None], None] | None = None,
    phase_cb: Callable[[str, str], None] | None = None,
    log_cb: Callable[[str], None] | None = None,
) -> Path:
    """Download, verify, extract, sync, and atomically activate a headless release."""
    safe_tag = validate_safe_segment(tag.strip(), "release tag")
    releases_dir = install_dir / "releases"
    releases_dir.mkdir(parents=True, exist_ok=True)
    final_dir = safe_subpath(releases_dir, safe_tag)
    stage_dir = safe_subpath(releases_dir, f"{safe_tag}.tmp")
    if stage_dir.exists():
        shutil.rmtree(stage_dir, ignore_errors=True)

    with tempfile.TemporaryDirectory(prefix="lora_studio_update_") as tmp_dir:
        tar_file = Path(tmp_dir) / "bundle.tar.gz"
        if phase_cb is not None:
            phase_cb("downloading", f"Downloading LoRA Studio {safe_tag}...")
        download_archive_with_progress(download_url, tar_file, progress_cb)
        verify_sha256(tar_file, expected_sha256)

        if phase_cb is not None:
            phase_cb("syncing", f"Extracting and syncing {safe_tag} environment...")
        safe_extract_tar_gz(tar_file, stage_dir)

    uv_bin = stage_dir / "bin" / "uv"
    backend_dir = stage_dir / "backend"
    if not uv_bin.is_file() or not (backend_dir / "pyproject.toml").is_file():
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise RuntimeError(
            "Downloaded headless bundle is missing bin/uv or backend/pyproject.toml."
        )

    try:
        run_uv_sync_for_release(uv_bin, backend_dir, log_cb)
        if final_dir.exists():
            shutil.rmtree(final_dir, ignore_errors=True)
        stage_dir.replace(final_dir)
        atomic_switch_current(install_dir, final_dir)
        prune_old_releases(releases_dir, {final_dir.name}, keep_previous=keep_previous)
    except Exception:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise
    return final_dir
