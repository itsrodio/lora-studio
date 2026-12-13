from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

VramTier = Literal["cpu", "8gb", "12gb", "16gb", "24gb_plus"]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    version: str
    uptime_seconds: float
    data_dir: str


class GpuInfo(BaseModel):
    index: int
    name: str
    vram_total_mb: int
    vram_used_mb: int
    vram_free_mb: int
    utilization_pct: int | None = None
    temperature_c: int | None = None
    power_watts: float | None = None
    compute_capability: str | None = None
    supports_bf16: bool = False
    supports_fp8: bool = False
    driver_version: str | None = None
    cuda_version: str | None = None


class CpuInfo(BaseModel):
    physical_cores: int
    logical_cores: int
    usage_pct: float


class MemoryInfo(BaseModel):
    total_mb: int
    used_mb: int
    available_mb: int
    usage_pct: float


class EnvironmentInfo(BaseModel):
    os_name: str
    os_version: str
    python_version: str
    torch_installed: bool = False
    torch_version: str | None = None
    torch_cuda_available: bool = False
    transformers_installed: bool = False
    bitsandbytes_installed: bool = False
    ml_venv_path: str | None = None
    ai_toolkit_installed: bool = False
    ai_toolkit_path: str | None = None


class RuntimeInstallStatus(BaseModel):
    status: Literal["idle", "installing", "ready", "failed"] = "idle"
    progress: int = 0
    message: str = ""
    error: str | None = None


class SystemInfoResponse(BaseModel):
    gpus: list[GpuInfo] = Field(default_factory=list)
    gpu_error: str | None = None
    cpu: CpuInfo
    memory: MemoryInfo
    environment: EnvironmentInfo
    recommended_vram_tier: VramTier
    timestamp: str


class AppSettingsResponse(BaseModel):
    hf_token_configured: bool = False
    hf_token_source: Literal["settings", "env", "none"] = "none"
    hf_token_preview: str | None = None
    hf_offline_first: bool = True
    hf_disable_hub_kernels: bool = True


class HfTokenRevealResponse(BaseModel):
    hf_token: str | None = None
    hf_token_source: Literal["settings", "env", "none"] = "none"


HfTokenValidationStatus = Literal[
    "valid",
    "invalid_format",
    "unauthorized",
    "forbidden",
    "network_error",
    "missing",
]


class HfTokenValidationRequest(BaseModel):
    hf_token: str | None = None


class HfTokenValidationResponse(BaseModel):
    valid: bool
    status: HfTokenValidationStatus
    message: str
    username: str | None = None
    token_type: str | None = None


class AppSettingsUpdate(BaseModel):
    hf_token: str | None = None
    clear_hf_token: bool = False
    hf_offline_first: bool | None = None
    hf_disable_hub_kernels: bool | None = None


ActiveTaskKind = Literal["training", "autotag", "runtime_install"]


class ActiveTaskInfo(BaseModel):
    kind: ActiveTaskKind
    id: str
    label: str
    detail: str = ""


class ActiveTasksResponse(BaseModel):
    has_active_tasks: bool
    tasks: list[ActiveTaskInfo] = Field(default_factory=list)
