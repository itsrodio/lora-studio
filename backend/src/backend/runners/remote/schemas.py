"""Pydantic schemas for Remote Headless GPU server configuration, probing, and updates."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from backend.runners.schemas import TrainingEngineHealth
from backend.system.schemas import GpuInfo, HeadlessUpdateStatus, VramTier


class RemoteServerConfigResponse(BaseModel):
    enabled: bool = False
    url: str | None = None
    name: str | None = None
    token_configured: bool = False
    token_preview: str | None = None


class RemoteServerConfigUpdate(BaseModel):
    enabled: bool | None = None
    url: str | None = None
    name: str | None = None
    token: str | None = None
    clear_token: bool = False


class RemoteServerProbeRequest(BaseModel):
    url: str | None = None
    token: str | None = None


class RemoteServerProbeResponse(BaseModel):
    reachable: bool
    auth_required: bool = False
    auth_ok: bool = False
    url: str
    remote_version: str | None = None
    local_version: str = ""
    version_mismatch: bool = False
    gpus: list[GpuInfo] = Field(default_factory=list)
    recommended_vram_tier: VramTier | None = None
    engine_health: TrainingEngineHealth | None = None
    can_remote_update: bool = False
    remote_update_status: HeadlessUpdateStatus | None = None
    error: str | None = None


class RemoteServerUpdateRequest(BaseModel):
    action: Literal["install", "restart"] = "install"
    url: str | None = None
    token: str | None = None


class RemoteServerUpdateResponse(BaseModel):
    triggered: bool
    restarting: bool = False
    status: HeadlessUpdateStatus | None = None
    message: str = ""


class RemoteTokenRevealResponse(BaseModel):
    token: str | None = None


HostUrlSource = Literal[
    "env",
    "runpod",
    "vastai",
    "hf_spaces",
    "tailscale",
    "lan",
    "loopback",
]


class DetectedHostUrl(BaseModel):
    url: str
    source: HostUrlSource
    label: str


class HostAccessStatusResponse(BaseModel):
    token_configured: bool = False
    token_source: Literal["settings", "env", "none"] = "none"
    token_preview: str | None = None
    server_name: str = ""
    default_port: int = 8420
    suggested_url: str = ""
    suggested_url_source: HostUrlSource = "loopback"
    detected_urls: list[DetectedHostUrl] = Field(default_factory=list)


class HostAccessTokenRevealResponse(BaseModel):
    token: str | None = None
    token_source: Literal["settings", "env", "none"] = "none"


class HostAccessRotateResponse(BaseModel):
    status: HostAccessStatusResponse
    token: str
