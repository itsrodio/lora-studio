"""Auto-detect reachable host URLs for cloud GPUs, Tailscale, LAN, and proxy overrides."""

from __future__ import annotations

import contextlib
import ipaddress
import json
import os
import shutil
import socket
import subprocess
import sys
from urllib.parse import urlsplit

import psutil

from backend.process_utils import apply_no_color_env
from backend.runners.remote.schemas import DetectedHostUrl, HostUrlSource

_TAILSCALE_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_TAILSCALE_TIMEOUT_SEC = 1.5
PUBLIC_URL_ENV_VAR = "LORA_STUDIO_PUBLIC_URL"


def _normalize_public_url(raw: str) -> str | None:
    trimmed = raw.strip()
    if not trimmed or any(ch.isspace() or ord(ch) < 32 for ch in trimmed):
        return None
    parsed = urlsplit(trimmed)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if parsed.query or parsed.fragment:
        return None
    return f"{scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"


def _format_host_for_url(host: str) -> str:
    try:
        ip_obj = ipaddress.ip_address(host.strip())
        return f"[{ip_obj}]" if ip_obj.version == 6 else str(ip_obj)
    except ValueError:
        return host.strip()


def _detect_vastai_url(port: int) -> DetectedHostUrl | None:
    public_ip = os.environ.get("PUBLIC_IPADDR", "").strip()
    mapped_raw = os.environ.get(f"VAST_TCP_PORT_{port}", "").strip()
    if not public_ip or not mapped_raw:
        return None
    try:
        mapped_port = int(mapped_raw)
    except ValueError:
        return None
    if not 1 <= mapped_port <= 65535:
        return None
    formatted_host = _format_host_for_url(public_ip)
    return DetectedHostUrl(
        url=f"http://{formatted_host}:{mapped_port}",
        source="vastai",
        label="Vast.ai TCP",
    )


def _detect_hf_spaces_url() -> DetectedHostUrl | None:
    raw = os.environ.get("SPACE_HOST", "").strip()
    if not raw:
        return None
    if raw.startswith(("http://", "https://")):
        cleaned = _normalize_public_url(raw)
        if not cleaned:
            return None
        return DetectedHostUrl(url=cleaned, source="hf_spaces", label="HF Spaces")
    host = raw.strip("/ ")
    if not host or any(ch.isspace() for ch in host):
        return None
    return DetectedHostUrl(url=f"https://{host}", source="hf_spaces", label="HF Spaces")


def _detect_tailscale_endpoints(port: int) -> list[DetectedHostUrl]:
    endpoints: list[DetectedHostUrl] = []
    tailscale_bin = shutil.which("tailscale")
    if tailscale_bin:
        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        with contextlib.suppress(
            OSError, subprocess.SubprocessError, ValueError, json.JSONDecodeError
        ):
            proc = subprocess.run(
                [tailscale_bin, "status", "--json"],
                capture_output=True,
                text=True,
                timeout=_TAILSCALE_TIMEOUT_SEC,
                env=apply_no_color_env(os.environ.copy()),
                creationflags=creationflags,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                data = json.loads(proc.stdout)
                self_node = data.get("Self") if isinstance(data, dict) else None
                if isinstance(self_node, dict):
                    dns_name = str(self_node.get("DNSName") or "").strip().rstrip(".")
                    if dns_name:
                        endpoints.append(
                            DetectedHostUrl(
                                url=f"http://{dns_name}:{port}",
                                source="tailscale",
                                label="Tailscale (MagicDNS)",
                            )
                        )
                    for raw_ip in self_node.get("TailscaleIPs") or ():
                        with contextlib.suppress(ValueError):
                            ip_obj = ipaddress.ip_address(str(raw_ip).strip())
                            if ip_obj.version == 4:
                                endpoints.append(
                                    DetectedHostUrl(
                                        url=f"http://{ip_obj}:{port}",
                                        source="tailscale",
                                        label="Tailscale IP",
                                    )
                                )
                                break

    # Fallback: scan local network interfaces for Tailscale CGNAT (100.64.0.0/10)
    with contextlib.suppress(OSError):
        for addrs in psutil.net_if_addrs().values():
            for addr in addrs:
                if addr.family != socket.AF_INET:
                    continue
                with contextlib.suppress(ValueError):
                    ip_obj = ipaddress.ip_address(addr.address)
                    if ip_obj in _TAILSCALE_CGNAT_NET:
                        endpoints.append(
                            DetectedHostUrl(
                                url=f"http://{ip_obj}:{port}",
                                source="tailscale",
                                label="Tailscale IP",
                            )
                        )
    return endpoints


def _detect_lan_ipv4() -> str | None:
    """Return the primary non-loopback, non-Tailscale local IPv4 without sending packets."""
    with contextlib.suppress(OSError):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("192.0.2.1", 80))
            ip_str = str(sock.getsockname()[0])
            ip_obj = ipaddress.ip_address(ip_str)
            if (
                ip_obj.version == 4
                and not ip_obj.is_loopback
                and not ip_obj.is_unspecified
                and ip_obj not in _TAILSCALE_CGNAT_NET
            ):
                return ip_str
        finally:
            sock.close()
    return None


def discover_host_urls(port: int) -> list[DetectedHostUrl]:
    """Return prioritized, deduplicated reachable endpoints for client pairing."""
    candidates: list[DetectedHostUrl] = []

    raw_public = os.environ.get(PUBLIC_URL_ENV_VAR, "").strip()
    if raw_public:
        normalized = _normalize_public_url(raw_public)
        if normalized:
            candidates.append(
                DetectedHostUrl(url=normalized, source="env", label="Public URL (env)")
            )

    pod_id = os.environ.get("RUNPOD_POD_ID", "").strip()
    if pod_id:
        candidates.append(
            DetectedHostUrl(
                url=f"https://{pod_id}-{port}.proxy.runpod.net",
                source="runpod",
                label="RunPod Proxy",
            )
        )

    vast = _detect_vastai_url(port)
    if vast is not None:
        candidates.append(vast)

    hf_space = _detect_hf_spaces_url()
    if hf_space is not None:
        candidates.append(hf_space)

    candidates.extend(_detect_tailscale_endpoints(port))

    lan_ip = _detect_lan_ipv4()
    if lan_ip:
        candidates.append(
            DetectedHostUrl(url=f"http://{lan_ip}:{port}", source="lan", label="LAN IPv4")
        )

    if not candidates:
        candidates.append(
            DetectedHostUrl(url=f"http://127.0.0.1:{port}", source="loopback", label="Localhost")
        )

    seen_urls: set[str] = set()
    unique: list[DetectedHostUrl] = []
    for item in candidates:
        if item.url not in seen_urls:
            seen_urls.add(item.url)
            unique.append(item)
    return unique


def resolve_primary_host_url(port: int) -> tuple[str, HostUrlSource, list[DetectedHostUrl]]:
    """Return `(primary_url, primary_source, all_detected_urls)` for host access status."""
    urls = discover_host_urls(port)
    primary = urls[0]
    return primary.url, primary.source, urls


__all__ = [
    "PUBLIC_URL_ENV_VAR",
    "discover_host_urls",
    "resolve_primary_host_url",
]
