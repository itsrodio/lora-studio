"""Stdlib HTTP/multipart/SSE client for communicating with a remote LoRA Studio server."""

from __future__ import annotations

import contextlib
import http.client
import json
import os
import tempfile
import urllib.error
import urllib.request
import uuid
import zipfile
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from backend.config import APP_VERSION
from backend.dataset.thumbnails import is_supported_image
from backend.runners.remote.config import get_remote_server_credentials, normalize_remote_url
from backend.runners.remote.schemas import (
    RemoteServerProbeResponse,
    RemoteServerUpdateResponse,
)
from backend.runners.schemas import TrainingEngineHealth
from backend.system.schemas import GpuInfo, HeadlessUpdateStatus, VramTier


class RemoteApiError(RuntimeError):
    """Error raised when a remote headless server request fails."""

    def __init__(self, detail: str, *, status_code: int | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _auth_headers(token: str | None) -> dict[str, str]:
    headers = {"User-Agent": f"LoRA-Studio/{APP_VERSION}", "Accept": "application/json"}
    if token and token.strip():
        headers["Authorization"] = f"Bearer {token.strip()}"
    return headers


def _extract_http_error_detail(raw_body: bytes, code: int) -> str:
    text = raw_body.decode("utf-8", errors="replace").strip()
    if text:
        with contextlib.suppress(json.JSONDecodeError, TypeError):
            parsed = json.loads(text)
            if isinstance(parsed, dict) and parsed.get("detail"):
                return str(parsed["detail"])
        return text[:400]
    return f"HTTP {code}"


def remote_request_json(
    base_url: str,
    token: str | None,
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
    *,
    timeout: float = 15.0,
) -> Any:
    """Perform a JSON HTTP request against the remote LoRA Studio server."""
    url = f"{base_url.rstrip('/')}{path}"
    headers = _auth_headers(token)
    data: bytes | None = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            if not raw:
                return None
            return json.loads(raw.decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        detail = _extract_http_error_detail(exc.read(), exc.code)
        raise RemoteApiError(detail, status_code=exc.code) from exc
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        raise RemoteApiError(f"Could not reach remote server ({exc}).") from exc


def resolve_probe_target(
    url_override: str | None = None,
    token_override: str | None = None,
) -> tuple[str, str | None]:
    """Resolve effective target `(url, token)` from explicit overrides or saved settings."""
    _, saved_url, saved_token, _ = get_remote_server_credentials()
    if url_override is not None and url_override.strip():
        target_url = normalize_remote_url(url_override)
    elif saved_url:
        target_url = saved_url
    else:
        raise ValueError("Remote server URL is not configured.")

    if token_override is not None:
        cleaned = token_override.strip()
        target_token = cleaned or None
    elif saved_url and target_url == saved_url:
        target_token = saved_token
    else:
        target_token = None
    return target_url, target_token


def probe_remote_server(
    url_override: str | None = None,
    token_override: str | None = None,
) -> RemoteServerProbeResponse:
    """Inspect remote connectivity, API token auth, version, GPUs, engine, and update status."""
    target_url, target_token = resolve_probe_target(url_override, token_override)
    base_res = RemoteServerProbeResponse(
        reachable=False,
        url=target_url,
        local_version=APP_VERSION,
    )

    try:
        health_raw = remote_request_json(target_url, None, "GET", "/api/health", timeout=8.0)
    except RemoteApiError as exc:
        base_res.error = exc.detail
        return base_res

    remote_version = str(health_raw.get("version") or "") if isinstance(health_raw, dict) else ""
    auth_required = bool(health_raw.get("auth_required")) if isinstance(health_raw, dict) else False
    version_mismatch = bool(remote_version and remote_version != APP_VERSION)

    try:
        sys_raw = remote_request_json(
            target_url, target_token, "GET", "/api/system/info", timeout=10.0
        )
    except RemoteApiError as exc:
        return RemoteServerProbeResponse(
            reachable=True,
            auth_required=auth_required,
            auth_ok=False if exc.status_code == 401 else not auth_required,
            url=target_url,
            remote_version=remote_version or None,
            local_version=APP_VERSION,
            version_mismatch=version_mismatch,
            error=(
                "Remote server rejected the API token (401 Unauthorized)."
                if exc.status_code == 401
                else exc.detail
            ),
        )

    gpus = [GpuInfo.model_validate(item) for item in (sys_raw.get("gpus") or [])]
    vram_tier: VramTier | None = sys_raw.get("recommended_vram_tier")

    engine_health: TrainingEngineHealth | None = None
    with contextlib.suppress(RemoteApiError, Exception):
        presets_raw = remote_request_json(
            target_url, target_token, "GET", "/api/training/presets", timeout=10.0
        )
        if isinstance(presets_raw, dict) and presets_raw.get("engine_health"):
            engine_health = TrainingEngineHealth.model_validate(presets_raw["engine_health"])

    update_status: HeadlessUpdateStatus | None = None
    with contextlib.suppress(RemoteApiError, Exception):
        update_raw = remote_request_json(
            target_url, target_token, "GET", "/api/system/update/status", timeout=8.0
        )
        if isinstance(update_raw, dict):
            update_status = HeadlessUpdateStatus.model_validate(update_raw)

    return RemoteServerProbeResponse(
        reachable=True,
        auth_required=auth_required,
        auth_ok=True,
        url=target_url,
        remote_version=remote_version or None,
        local_version=APP_VERSION,
        version_mismatch=version_mismatch,
        gpus=gpus,
        recommended_vram_tier=vram_tier,
        engine_health=engine_health,
        can_remote_update=bool(
            update_status and update_status.supported and update_status.can_install
        ),
        remote_update_status=update_status,
    )


def trigger_remote_server_update(
    action: Literal["install", "restart"] = "install",
    url_override: str | None = None,
    token_override: str | None = None,
) -> RemoteServerUpdateResponse:
    """Trigger self-update install or process restart on the remote headless server."""
    target_url, target_token = resolve_probe_target(url_override, token_override)
    if action == "restart":
        raw = remote_request_json(
            target_url, target_token, "POST", "/api/system/update/restart", timeout=15.0
        )
        restarting = bool(raw.get("restarting")) if isinstance(raw, dict) else False
        raw_msg = raw.get("message") if isinstance(raw, dict) else None
        message = str(raw_msg or "Restart requested on remote server.")
        return RemoteServerUpdateResponse(triggered=True, restarting=restarting, message=message)

    checked_raw = remote_request_json(
        target_url, target_token, "POST", "/api/system/update/check", timeout=20.0
    )
    status = HeadlessUpdateStatus.model_validate(checked_raw)
    if not status.supported:
        return RemoteServerUpdateResponse(
            triggered=False,
            status=status,
            message=status.unsupported_reason or "Remote server does not support self-update.",
        )
    if status.status == "available":
        install_raw = remote_request_json(
            target_url, target_token, "POST", "/api/system/update/install", timeout=20.0
        )
        install_status = HeadlessUpdateStatus.model_validate(install_raw)
        return RemoteServerUpdateResponse(
            triggered=True,
            status=install_status,
            message=install_status.message
            or "Downloading and installing update on remote server...",
        )
    if status.status == "ready-to-restart":
        return RemoteServerUpdateResponse(
            triggered=False,
            status=status,
            message="Remote update is already staged and ready to restart.",
        )
    return RemoteServerUpdateResponse(
        triggered=False,
        status=status,
        message=status.message or "Remote server is already up to date.",
    )


def _open_http_connection(
    base_url: str, *, timeout: float
) -> tuple[http.client.HTTPConnection, str]:
    parsed = urlsplit(base_url.rstrip("/"))
    if parsed.scheme == "https":
        conn: http.client.HTTPConnection = http.client.HTTPSConnection(
            parsed.netloc, timeout=timeout
        )
    else:
        conn = http.client.HTTPConnection(parsed.netloc, timeout=timeout)
    return conn, parsed.path.rstrip("/")


def _upload_multipart_file(
    base_url: str,
    token: str | None,
    path: str,
    field_name: str,
    file_path: Path,
    *,
    timeout: float = 300.0,
) -> Any:
    """Stream a single file as multipart/form-data without buffering the whole archive in RAM."""
    boundary = f"----LoRAStudioBoundary{uuid.uuid4().hex}"
    preamble = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field_name}"; filename="{file_path.name}"\r\n'
        "Content-Type: application/zip\r\n\r\n"
    ).encode()
    epilogue = f"\r\n--{boundary}--\r\n".encode()
    total_len = len(preamble) + file_path.stat().st_size + len(epilogue)

    conn, base_prefix = _open_http_connection(base_url, timeout=timeout)
    try:
        headers = {
            **_auth_headers(token),
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(total_len),
        }
        conn.putrequest("POST", f"{base_prefix}{path}")
        for key, value in headers.items():
            conn.putheader(key, value)
        conn.endheaders()

        conn.send(preamble)
        with file_path.open("rb") as fh:
            while True:
                chunk = fh.read(1024 * 1024)
                if not chunk:
                    break
                conn.send(chunk)
        conn.send(epilogue)

        resp = conn.getresponse()
        body = resp.read()
        if resp.status >= 400:
            raise RemoteApiError(
                _extract_http_error_detail(body, resp.status),
                status_code=resp.status,
            )
        return json.loads(body.decode("utf-8", errors="replace")) if body else None
    except RemoteApiError:
        raise
    except (OSError, http.client.HTTPException, json.JSONDecodeError) as exc:
        raise RemoteApiError(f"Failed uploading dataset to remote server ({exc}).") from exc
    finally:
        conn.close()


def upload_dataset_zip(
    base_url: str,
    token: str | None,
    dataset_dir: Path,
    dataset_name: str,
    trigger_word: str = "",
    target_resolution: int = 1024,
) -> str:
    """Create a remote dataset record and upload exported images + captions as a zip archive."""
    created = remote_request_json(
        base_url,
        token,
        "POST",
        "/api/datasets",
        payload={
            "name": dataset_name[:100] or "Remote Training Dataset",
            "trigger_word": trigger_word,
            "target_resolution": target_resolution,
        },
        timeout=20.0,
    )
    remote_dataset_id = str(created["id"])

    with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp:
        zip_path = Path(tmp.name)

    try:
        file_count = 0
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for entry in sorted(dataset_dir.iterdir()):
                if not entry.is_file():
                    continue
                if is_supported_image(entry) or entry.suffix.lower() == ".txt":
                    zf.write(entry, arcname=entry.name)
                    file_count += 1
        if file_count == 0:
            raise RemoteApiError("Exported dataset folder contains no images to upload.")

        result = _upload_multipart_file(
            base_url,
            token,
            f"/api/datasets/{remote_dataset_id}/upload",
            "files",
            zip_path,
            timeout=600.0,
        )
        imported_count = int(result.get("imported_count", 0)) if isinstance(result, dict) else 0
        if imported_count <= 0:
            raise RemoteApiError("Remote server imported 0 images from uploaded dataset archive.")
        return remote_dataset_id
    finally:
        zip_path.unlink(missing_ok=True)


def start_remote_training_job(
    base_url: str, token: str | None, remote_config: dict[str, Any]
) -> dict[str, Any]:
    return remote_request_json(
        base_url, token, "POST", "/api/training/jobs", payload=remote_config, timeout=30.0
    )


def get_remote_training_job(base_url: str, token: str | None, remote_job_id: str) -> dict[str, Any]:
    return remote_request_json(
        base_url, token, "GET", f"/api/training/jobs/{remote_job_id}", timeout=15.0
    )


def stop_remote_training_job(base_url: str, token: str | None, remote_job_id: str) -> None:
    remote_request_json(
        base_url, token, "POST", f"/api/training/jobs/{remote_job_id}/stop", timeout=15.0
    )


def download_remote_file(
    base_url: str,
    token: str | None,
    path: str,
    dest: Path,
    *,
    timeout: float = 300.0,
) -> Path:
    """Download a binary artifact or sample preview atomically from the remote server."""
    url = f"{base_url.rstrip('/')}{path}"
    req = urllib.request.Request(
        url,
        headers={**_auth_headers(token), "Accept": "*/*"},
        method="GET",
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest.with_name(f".{dest.name}.{uuid.uuid4().hex[:6]}.tmp")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, tmp_path.open("wb") as fh:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
        os.replace(tmp_path, dest)
        return dest
    except urllib.error.HTTPError as exc:
        tmp_path.unlink(missing_ok=True)
        detail = _extract_http_error_detail(exc.read(), exc.code)
        raise RemoteApiError(detail, status_code=exc.code) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        tmp_path.unlink(missing_ok=True)
        raise RemoteApiError(f"Failed downloading file from remote server ({exc}).") from exc


def iter_remote_sse(
    base_url: str,
    token: str | None,
    path: str,
    stop_check: Callable[[], bool],
    *,
    socket_timeout: float = 20.0,
) -> Iterator[dict[str, Any]]:
    """Stream JSON events from a remote Server-Sent Events endpoint."""
    conn, base_prefix = _open_http_connection(base_url, timeout=socket_timeout)
    try:
        headers = {**_auth_headers(token), "Accept": "text/event-stream"}
        conn.request("GET", f"{base_prefix}{path}", headers=headers)
        resp = conn.getresponse()
        if resp.status >= 400:
            body = resp.read()
            raise RemoteApiError(
                _extract_http_error_detail(body, resp.status),
                status_code=resp.status,
            )

        while not stop_check():
            try:
                raw_line = resp.fp.readline()
            except TimeoutError:
                continue
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
            if not line or line.startswith(":"):
                continue
            if line.startswith("data:"):
                payload_str = line[5:].lstrip()
                if not payload_str:
                    continue
                with contextlib.suppress(json.JSONDecodeError):
                    parsed = json.loads(payload_str)
                    if isinstance(parsed, dict):
                        yield parsed
    except RemoteApiError:
        raise
    except (OSError, http.client.HTTPException) as exc:
        raise RemoteApiError(f"Lost SSE connection to remote server ({exc}).") from exc
    finally:
        conn.close()


__all__ = [
    "RemoteApiError",
    "download_remote_file",
    "get_remote_training_job",
    "iter_remote_sse",
    "probe_remote_server",
    "remote_request_json",
    "resolve_probe_target",
    "start_remote_training_job",
    "stop_remote_training_job",
    "trigger_remote_server_update",
    "upload_dataset_zip",
]
