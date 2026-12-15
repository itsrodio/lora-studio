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
    spandrel_installed: bool = False
    ml_venv_path: str | None = None
    ai_toolkit_installed: bool = False
    ai_toolkit_ready: bool = False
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


ActiveTaskKind = Literal[
    "training", "autotag", "autocrop", "upscale", "runtime_install", "engine_install"
]


class ActiveTaskInfo(BaseModel):
    kind: ActiveTaskKind
    id: str
    label: str
    subtitle: str | None = None
    detail: str = ""
    progress: int | None = None
    current: int | None = None
    total: int | None = None
    dataset_id: str | None = None


class ActiveTasksResponse(BaseModel):
    has_active_tasks: bool
    tasks: list[ActiveTaskInfo] = Field(default_factory=list)


ModelPathSource = Literal[
    "manual",
    "hf_cache",
    "comfyui",
    "stability_matrix",
    "a1111",
    "forge",
]
ModelFormat = Literal["single_file", "diffusers", "transformers"]
ModelArchitecture = Literal["flux", "sdxl", "sd35", "sd15", "wan", "qwen", "vlm", "unknown"]
ModelComponent = Literal[
    "checkpoint",
    "transformer",
    "unet",
    "vae",
    "text_encoder",
    "lora",
    "diffusers_pipeline",
    "vlm",
    "unknown",
]
ModelPrecision = Literal["fp8", "bf16", "fp16", "fp32", "mixed", "unknown"]


class ModelSearchPath(BaseModel):
    id: str
    path: str
    label: str
    source: ModelPathSource = "manual"
    enabled: bool = True
    exists: bool = True
    model_count: int = 0
    created_at: str


class IndexedModelInfo(BaseModel):
    id: str
    path: str
    filename: str
    source_path_id: str
    format: ModelFormat
    architecture: ModelArchitecture
    component: ModelComponent
    precision: ModelPrecision
    size_bytes: int
    hf_repo: str | None = None
    indexed_at: str


class ModelStorageResponse(BaseModel):
    managed_models_dir: str | None = None
    effective_hf_home: str
    paths: list[ModelSearchPath] = Field(default_factory=list)
    models: list[IndexedModelInfo] = Field(default_factory=list)
    total_models: int = 0
    total_size_bytes: int = 0


class ModelStorageUpdateRequest(BaseModel):
    managed_models_dir: str | None = None


class ModelPathCreateRequest(BaseModel):
    path: str
    label: str | None = None
    source: ModelPathSource = "manual"


class ModelPathToggleRequest(BaseModel):
    enabled: bool


class ModelDiscoveryResponse(BaseModel):
    added_paths: int = 0
    scanned_models: int = 0
    storage: ModelStorageResponse
