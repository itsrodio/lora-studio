"""SQLite-backed remote headless GPU server profile & URL normalization."""

from __future__ import annotations

import contextlib
import os
import socket
from urllib.parse import urlsplit, urlunsplit

from backend.runners.remote.schemas import (
    HostAccessStatusResponse,
    HostAccessTokenRevealResponse,
    RemoteServerConfigResponse,
    RemoteServerConfigUpdate,
    RemoteTokenRevealResponse,
)
from backend.system.auth import get_api_token_with_source
from backend.system.settings import (
    _delete_setting,
    _mask_token,
    _parse_bool,
    _read_raw_settings,
    _upsert_setting,
)

_KEY_REMOTE_ENABLED = "remote_server_enabled"
_KEY_REMOTE_URL = "remote_server_url"
_KEY_REMOTE_TOKEN = "remote_server_token"
_KEY_REMOTE_NAME = "remote_server_name"


def normalize_remote_url(raw: str) -> str:
    """Validate and canonicalize an HTTP(S) base URL for a remote LoRA Studio server."""
    trimmed = raw.strip()
    if not trimmed:
        raise ValueError("Remote server URL cannot be empty.")
    if any(ch.isspace() or ord(ch) < 32 for ch in trimmed):
        raise ValueError("Remote server URL cannot contain whitespace or control characters.")

    parsed = urlsplit(trimmed)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"}:
        raise ValueError("Remote server URL must start with http:// or https://.")
    if not parsed.netloc or not parsed.hostname:
        raise ValueError("Remote server URL must include a valid host.")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("Remote server URL cannot embed username or password credentials.")
    if parsed.query or parsed.fragment:
        raise ValueError("Remote server URL cannot contain query parameters or fragments.")

    path = parsed.path.rstrip("/")
    return urlunsplit((scheme, parsed.netloc, path, "", ""))


def get_remote_server_credentials() -> tuple[bool, str | None, str | None, str | None]:
    """Return internal `(enabled, url, raw_token, name)` tuple from app_settings."""
    raw = _read_raw_settings()
    enabled = _parse_bool(raw.get(_KEY_REMOTE_ENABLED), default=False)
    url = raw.get(_KEY_REMOTE_URL, "").strip() or None
    token = raw.get(_KEY_REMOTE_TOKEN, "").strip() or None
    name = raw.get(_KEY_REMOTE_NAME, "").strip() or None
    return enabled, url, token, name


def get_remote_server_config() -> RemoteServerConfigResponse:
    """Return masked remote server profile safe for API responses."""
    enabled, url, token, name = get_remote_server_credentials()
    return RemoteServerConfigResponse(
        enabled=enabled,
        url=url,
        name=name,
        token_configured=bool(token),
        token_preview=_mask_token(token) if token else None,
    )


def update_remote_server_config(patch: RemoteServerConfigUpdate) -> RemoteServerConfigResponse:
    """Validate and persist updates to the remote headless GPU server profile."""
    if patch.url is not None:
        cleaned_url = patch.url.strip()
        if cleaned_url:
            _upsert_setting(_KEY_REMOTE_URL, normalize_remote_url(cleaned_url))
        else:
            _delete_setting(_KEY_REMOTE_URL)

    if patch.name is not None:
        cleaned_name = patch.name.strip()
        if cleaned_name:
            _upsert_setting(_KEY_REMOTE_NAME, cleaned_name[:80])
        else:
            _delete_setting(_KEY_REMOTE_NAME)

    if patch.clear_token:
        _delete_setting(_KEY_REMOTE_TOKEN)
    elif patch.token is not None:
        cleaned_token = patch.token.strip()
        if cleaned_token:
            if any(ord(ch) < 32 for ch in cleaned_token):
                raise ValueError("API token cannot contain control characters.")
            _upsert_setting(_KEY_REMOTE_TOKEN, cleaned_token)
        else:
            _delete_setting(_KEY_REMOTE_TOKEN)

    if patch.enabled is not None:
        _upsert_setting(_KEY_REMOTE_ENABLED, "1" if patch.enabled else "0")

    return get_remote_server_config()


def reveal_remote_server_token() -> RemoteTokenRevealResponse:
    """Return the saved remote client API token for click-to-reveal UI."""
    _, _, token, _ = get_remote_server_credentials()
    return RemoteTokenRevealResponse(token=token)


def _detect_lan_ipv4() -> str | None:
    """Return the primary non-loopback local IPv4 address without sending packets."""
    with contextlib.suppress(OSError):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("192.0.2.1", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127.") and ip != "0.0.0.0":
                return str(ip)
        finally:
            sock.close()
    return None


def _build_suggested_host_url(port: int) -> str:
    """Build a best-effort reachable client pairing URL for RunPod, LAN, or loopback hosts."""
    pod_id = os.environ.get("RUNPOD_POD_ID", "").strip()
    if pod_id:
        return f"https://{pod_id}-{port}.proxy.runpod.net"
    lan_ip = _detect_lan_ipv4()
    if lan_ip:
        return f"http://{lan_ip}:{port}"
    return f"http://127.0.0.1:{port}"


def get_host_access_status() -> HostAccessStatusResponse:
    """Return status and masked preview of this server's incoming Headless API key."""
    token, source = get_api_token_with_source()
    raw_port = (
        os.environ.get("LORA_STUDIO_ACTIVE_PORT") or os.environ.get("LORA_STUDIO_PORT") or ""
    ).strip()
    try:
        default_port = int(raw_port) if raw_port else 8420
    except ValueError:
        default_port = 8420
    return HostAccessStatusResponse(
        token_configured=bool(token),
        token_source=source,
        token_preview=_mask_token(token) if token else None,
        server_name=socket.gethostname(),
        default_port=default_port,
        suggested_url=_build_suggested_host_url(default_port),
    )


def reveal_host_access_token() -> HostAccessTokenRevealResponse:
    """Return this server's raw incoming API token for pairing / click-to-reveal UI."""
    token, source = get_api_token_with_source()
    return HostAccessTokenRevealResponse(token=token, token_source=source)


__all__ = [
    "get_host_access_status",
    "get_remote_server_config",
    "get_remote_server_credentials",
    "normalize_remote_url",
    "reveal_host_access_token",
    "reveal_remote_server_token",
    "update_remote_server_config",
]
