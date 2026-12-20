"""Remote headless GPU proxy for post-training checkpoint comparison."""

from __future__ import annotations

import contextlib
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.path_safety import safe_subpath, validate_safe_segment
from backend.runners.compare.schemas import ComparisonItem, TrainingComparisonStartRequest
from backend.runners.remote.client import (
    RemoteApiError,
    download_remote_file,
    iter_remote_sse,
    remote_request_json,
)
from backend.runners.remote.config import get_remote_server_credentials


def read_remote_meta(work_dir: Path) -> dict[str, str] | None:
    meta_path = work_dir / "remote_meta.json"
    if not meta_path.is_file():
        return None
    try:
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and raw.get("remote_job_id"):
            return {
                "remote_job_id": str(raw["remote_job_id"]),
                "base_url": str(raw.get("base_url") or ""),
            }
    except OSError, json.JSONDecodeError:
        return None
    return None


def stop_remote_comparison(remote_job_id: str) -> None:
    enabled, base_url, token, _ = get_remote_server_credentials()
    if not enabled or not base_url:
        return
    with contextlib.suppress(RemoteApiError):
        remote_request_json(
            base_url,
            token,
            "POST",
            f"/api/training/jobs/{remote_job_id}/compare/stop",
            timeout=15.0,
        )


def run_remote_comparison(
    *,
    job_id: str,
    run_id: str,
    remote_job_id: str,
    run_dir: Path,
    request: TrainingComparisonStartRequest,
    is_cancelled: Callable[[], bool],
    on_item_update: Callable[[ComparisonItem], None],
    on_log: Callable[[str], None],
) -> tuple[str, str | None]:
    """Trigger remote checkpoint comparison, relay SSE updates, and pull generated media."""
    enabled, base_url, token, _ = get_remote_server_credentials()
    if not enabled or not base_url:
        return ("failed", "Remote GPU server is not enabled or configured.")

    try:
        remote_request_json(
            base_url,
            token,
            "POST",
            f"/api/training/jobs/{remote_job_id}/compare",
            payload=request.model_dump(mode="json"),
            timeout=30.0,
        )
    except RemoteApiError as exc:
        return ("failed", f"Failed to start remote comparison: {exc.detail}")

    run_dir.mkdir(parents=True, exist_ok=True)
    downloaded: set[str] = set()
    terminal_status = "completed"
    terminal_error: str | None = None

    def _sync_item(item_obj: dict[str, Any]) -> None:
        item_id = str(item_obj.get("id") or "")
        if not item_id:
            return
        remote_url = str(item_obj.get("url") or "")
        raw_filename = str(item_obj.get("filename") or "")
        local_url: str | None = None
        local_filename: str | None = None

        if item_obj.get("status") == "ready" and remote_url and raw_filename:
            try:
                safe_name = validate_safe_segment(raw_filename, label="comparison media filename")
                dest = safe_subpath(run_dir, safe_name)
                if safe_name not in downloaded:
                    download_remote_file(base_url, token, remote_url, dest, timeout=120.0)
                    downloaded.add(safe_name)
                local_filename = safe_name
                local_url = f"/api/training/jobs/{job_id}/compare/media/{run_id}/{safe_name}"
            except (ValueError, RemoteApiError, OSError) as exc:
                on_log(f"[Remote] Failed downloading comparison media {raw_filename}: {exc}")

        parsed = ComparisonItem(
            id=item_id,
            checkpoint_filename=item_obj.get("checkpoint_filename"),
            checkpoint_label=str(item_obj.get("checkpoint_label") or ""),
            step=item_obj.get("step"),
            is_base=bool(item_obj.get("is_base", False)),
            prompt_index=int(item_obj.get("prompt_index", 0)),
            prompt=str(item_obj.get("prompt") or ""),
            seed=int(item_obj.get("seed", request.seed)),
            status=item_obj.get("status") or "pending",
            media_type="video" if item_obj.get("media_type") == "video" else "image",
            filename=local_filename,
            url=local_url,
            error=item_obj.get("error"),
        )
        on_item_update(parsed)

    try:
        for event in iter_remote_sse(
            base_url,
            token,
            f"/api/training/jobs/{remote_job_id}/compare/stream",
            stop_check=is_cancelled,
        ):
            ev_type = event.get("type")
            if ev_type == "snapshot":
                state_obj = event.get("state")
                if isinstance(state_obj, dict):
                    for raw_item in state_obj.get("items") or ():
                        if isinstance(raw_item, dict):
                            _sync_item(raw_item)
                    st = state_obj.get("status")
                    if st in ("completed", "stopped", "failed"):
                        terminal_status = str(st)
                        terminal_error = state_obj.get("error")
                        break
            elif ev_type == "item":
                raw_item = event.get("item")
                if isinstance(raw_item, dict):
                    _sync_item(raw_item)
            elif ev_type == "log":
                line = event.get("line")
                if isinstance(line, str) and line:
                    on_log(line)
            elif ev_type == "status":
                st = event.get("status")
                if st in ("completed", "stopped", "failed"):
                    terminal_status = str(st)
                    terminal_error = event.get("error")
                    break
    except RemoteApiError as exc:
        if is_cancelled():
            return ("stopped", None)
        return ("failed", f"Remote comparison stream interrupted: {exc.detail}")

    if is_cancelled():
        stop_remote_comparison(remote_job_id)
        return ("stopped", None)

    return (terminal_status, terminal_error)


__all__ = ["read_remote_meta", "run_remote_comparison", "stop_remote_comparison"]
