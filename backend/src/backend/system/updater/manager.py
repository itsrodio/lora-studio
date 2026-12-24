"""Lifecycle manager, SSE stream, and CLI helper for Headless Self-Update."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import signal
import threading
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from backend.config import APP_VERSION
from backend.system.schemas import (
    HeadlessRestartResponse,
    HeadlessUpdatePhase,
    HeadlessUpdateStatus,
)
from backend.system.updater.core import (
    detect_platform_key,
    fetch_headless_manifest,
    is_newer_version,
    is_self_update_supported,
    resolve_install_dir,
    stage_and_install_release,
)

_RESTART_REQUESTED = False
_RESTART_LOCK = threading.Lock()
_RESTART_SIGNAL_DELAY_SECONDS = 0.3


def is_restart_requested() -> bool:
    with _RESTART_LOCK:
        return _RESTART_REQUESTED


def reset_restart_requested_for_tests() -> None:
    global _RESTART_REQUESTED
    with _RESTART_LOCK:
        _RESTART_REQUESTED = False


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


@dataclass
class _UpdateState:
    status: HeadlessUpdateStatus
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    thread: threading.Thread | None = None
    loop: asyncio.AbstractEventLoop | None = None
    pending_tag: str | None = None
    pending_url: str | None = None
    pending_sha256: str | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)


@dataclass(frozen=True)
class CliUpdateResult:
    exit_code: int
    message: str


class HeadlessUpdateManager:
    """Manages headless self-update checks, downloads, SSE progress, and restarts."""

    def __init__(self) -> None:
        self._state = _UpdateState(status=self._build_initial_status())

    def _build_initial_status(self) -> HeadlessUpdateStatus:
        can_check, can_install, reason = is_self_update_supported()
        phase: HeadlessUpdatePhase = "idle" if can_check else "unsupported"
        return HeadlessUpdateStatus(
            supported=can_check,
            can_install=can_install,
            unsupported_reason=reason,
            current_version=APP_VERSION,
            status=phase,
        )

    def get_status(self) -> HeadlessUpdateStatus:
        can_check, can_install, reason = is_self_update_supported()
        with self._state.lock:
            self._state.status.supported = can_check
            self._state.status.can_install = can_install
            self._state.status.unsupported_reason = reason
            self._state.status.current_version = APP_VERSION
            if not can_check:
                self._state.status.status = "unsupported"
            elif self._state.status.status == "unsupported":
                self._state.status.status = "idle"
            return self._state.status.model_copy()

    def _emit(self, loop: asyncio.AbstractEventLoop | None, event: dict[str, Any]) -> None:
        if loop is None:
            return

        def _deliver() -> None:
            for q in list(self._state.subscribers):
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(event)

        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_deliver)

    def _update_status(
        self,
        loop: asyncio.AbstractEventLoop | None,
        *,
        status: HeadlessUpdatePhase | None = None,
        downloaded_bytes: int | None = None,
        total_bytes: int | None = None,
        progress_pct: int | None = None,
        message: str | None = None,
        error: str | None = None,
    ) -> dict[str, Any]:
        with self._state.lock:
            if status is not None:
                self._state.status.status = status
            if downloaded_bytes is not None:
                self._state.status.downloaded_bytes = downloaded_bytes
            if total_bytes is not None:
                self._state.status.total_bytes = total_bytes
            if progress_pct is not None:
                self._state.status.progress_pct = progress_pct
            if message is not None:
                self._state.status.message = message
            self._state.status.error = error
            snap = self._state.status.model_dump()
        self._emit(loop, {"type": "status", "status": snap})
        return snap

    def check_for_updates_sync(self) -> HeadlessUpdateStatus:
        can_check, can_install, reason = is_self_update_supported()
        if not can_check:
            return self.get_status()

        with self._state.lock:
            self._state.status.status = "checking"
            self._state.status.error = None
            self._state.status.message = "Checking GitHub Releases..."

        try:
            manifest = fetch_headless_manifest()
            remote_ver = str(manifest["version"]).lstrip("vV")
            tag = str(manifest.get("tag") or f"v{remote_ver}")
            published_at = manifest.get("published_at")
            notes = manifest.get("release_notes")

            plat_key = detect_platform_key()
            platforms = manifest.get("platforms") or {}
            platform_entry = (
                platforms.get(plat_key) if plat_key and isinstance(platforms, dict) else None
            )

            newer = is_newer_version(remote_ver, APP_VERSION)
            checked_at = _now_iso()

            with self._state.lock:
                self._state.status.supported = True
                self._state.status.can_install = can_install
                self._state.status.unsupported_reason = reason
                self._state.status.last_checked_at = checked_at
                self._state.status.error = None
                if newer:
                    self._state.status.status = "available"
                    self._state.status.available_version = remote_ver
                    self._state.status.release_date = str(published_at) if published_at else None
                    self._state.status.release_notes = str(notes) if notes else None
                    self._state.status.message = f"Version v{remote_ver} is available."
                    if isinstance(platform_entry, dict):
                        raw_size = platform_entry.get("size_bytes")
                        self._state.status.download_size_bytes = (
                            raw_size
                            if isinstance(raw_size, int)
                            and not isinstance(raw_size, bool)
                            and raw_size > 0
                            else None
                        )
                        self._state.pending_tag = tag
                        self._state.pending_url = str(platform_entry.get("url") or "")
                        self._state.pending_sha256 = str(platform_entry.get("sha256") or "")
                    else:
                        self._state.status.download_size_bytes = None
                        self._state.pending_tag = None
                        self._state.pending_url = None
                        self._state.pending_sha256 = None
                else:
                    self._state.status.status = "up-to-date"
                    self._state.status.available_version = None
                    self._state.status.release_date = None
                    self._state.status.release_notes = None
                    self._state.status.download_size_bytes = None
                    self._state.status.message = "LoRA Studio is up to date."
                    self._state.pending_tag = None
                    self._state.pending_url = None
                    self._state.pending_sha256 = None
                return self._state.status.model_copy()
        except Exception as exc:
            err = f"{type(exc).__name__}: {exc}"
            with self._state.lock:
                self._state.status.status = "error"
                self._state.status.error = err
                self._state.status.message = "Update check failed."
                return self._state.status.model_copy()

    async def start_install(self) -> HeadlessUpdateStatus:
        can_check, can_install, reason = is_self_update_supported()
        if not can_check or not can_install:
            raise RuntimeError(reason or "Self-update installation is not available here.")

        install_dir = resolve_install_dir()
        if install_dir is None:
            raise RuntimeError("LORA_STUDIO_INSTALL_DIR is not configured.")

        loop = asyncio.get_running_loop()
        with self._state.lock:
            if self._state.status.status in ("downloading", "syncing") or (
                self._state.thread is not None and self._state.thread.is_alive()
            ):
                return self._state.status.model_copy()

            tag = self._state.pending_tag
            url = self._state.pending_url
            sha256 = self._state.pending_sha256
            if not tag or not url or not sha256:
                raise RuntimeError("No downloadable update package is available. Run check first.")

            self._state.loop = loop
            self._state.status.status = "downloading"
            self._state.status.downloaded_bytes = 0
            self._state.status.total_bytes = None
            self._state.status.progress_pct = 0
            self._state.status.error = None
            self._state.status.message = f"Downloading LoRA Studio {tag}..."

            thread = threading.Thread(
                target=self._run_install_thread,
                args=(loop, install_dir, tag, url, sha256),
                daemon=True,
                name="headless-updater",
            )
            self._state.thread = thread
            initial = self._state.status.model_copy()

        thread.start()
        return initial

    def _run_install_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        install_dir: Any,
        tag: str,
        url: str,
        sha256: str,
    ) -> None:
        try:

            def _on_progress(downloaded: int, total: int | None) -> None:
                pct = min(100, int((downloaded / total) * 100)) if total and total > 0 else None
                self._update_status(
                    loop,
                    status="downloading",
                    downloaded_bytes=downloaded,
                    total_bytes=total,
                    progress_pct=pct,
                )

            def _on_phase(phase: str, msg: str) -> None:
                mapped: HeadlessUpdatePhase = "syncing" if phase == "syncing" else "downloading"
                self._update_status(
                    loop,
                    status=mapped,
                    progress_pct=100 if mapped == "syncing" else None,
                    message=msg,
                )

            stage_and_install_release(
                install_dir=install_dir,
                tag=tag,
                download_url=url,
                expected_sha256=sha256,
                progress_cb=_on_progress,
                phase_cb=_on_phase,
            )
            snap = self._update_status(
                loop,
                status="ready-to-restart",
                progress_pct=100,
                message=f"Update {tag} installed. Restart LoRA Studio to apply it.",
            )
            self._emit(loop, {"type": "done", "status": snap})
        except Exception as exc:
            err = f"{type(exc).__name__}: {exc}"
            snap = self._update_status(
                loop,
                status="error",
                message="Headless update installation failed.",
                error=err,
            )
            self._emit(loop, {"type": "error", "status": snap})
        finally:
            with self._state.lock:
                self._state.thread = None

    def request_restart(self) -> HeadlessRestartResponse:
        global _RESTART_REQUESTED
        with _RESTART_LOCK:
            _RESTART_REQUESTED = True
        with self._state.lock:
            self._state.status.status = "restarting"
            self._state.status.message = "Restarting LoRA Studio server..."

        def _trigger_shutdown() -> None:
            with contextlib.suppress(OSError):
                os.kill(os.getpid(), signal.SIGTERM)

        timer = threading.Timer(_RESTART_SIGNAL_DELAY_SECONDS, _trigger_shutdown)
        timer.daemon = True
        timer.start()
        return HeadlessRestartResponse(
            restarting=True,
            message="Restarting LoRA Studio server to apply the update...",
        )

    async def subscribe(self) -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
        self._state.subscribers.add(queue)
        try:
            snap = self.get_status().model_dump()
            payload = json.dumps({"type": "snapshot", "status": snap}, ensure_ascii=False)
            yield f"data: {payload}\n\n"
            if snap["status"] in ("idle", "unsupported", "up-to-date", "ready-to-restart", "error"):
                return
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") in ("done", "error"):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self._state.subscribers.discard(queue)

    def reset_for_tests(self) -> None:
        with self._state.lock:
            self._state.status = self._build_initial_status()
            self._state.pending_tag = None
            self._state.pending_url = None
            self._state.pending_sha256 = None
            self._state.thread = None
            self._state.loop = None


headless_update_manager = HeadlessUpdateManager()


def run_cli_update(*, check_only: bool = False) -> CliUpdateResult:
    """Execute headless update check/install synchronously for `lora-studio update`."""
    status = headless_update_manager.check_for_updates_sync()
    if status.status == "error":
        return CliUpdateResult(1, f"Update check failed: {status.error}")
    if status.status == "unsupported":
        return CliUpdateResult(1, status.unsupported_reason or "Self-update is unsupported.")
    if status.status != "available" or not status.available_version:
        return CliUpdateResult(0, f"LoRA Studio v{APP_VERSION} is already up to date.")
    if check_only:
        return CliUpdateResult(
            0, f"Update available: v{APP_VERSION} -> v{status.available_version}."
        )
    if not status.can_install:
        return CliUpdateResult(1, status.unsupported_reason or "Cannot install in-place.")

    install_dir = resolve_install_dir()
    with headless_update_manager._state.lock:
        tag = headless_update_manager._state.pending_tag
        url = headless_update_manager._state.pending_url
        sha256 = headless_update_manager._state.pending_sha256
    if install_dir is None or not tag or not url or not sha256:
        return CliUpdateResult(1, "No compatible Linux headless package found in release manifest.")

    try:
        stage_and_install_release(
            install_dir=install_dir,
            tag=tag,
            download_url=url,
            expected_sha256=sha256,
        )
    except Exception as exc:
        return CliUpdateResult(1, f"Update install failed: {exc}")
    return CliUpdateResult(
        0, f"Updated LoRA Studio from v{APP_VERSION} to {tag}. Restart the server to use it."
    )
