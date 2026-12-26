from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

VramTier = Literal["cpu", "8gb", "12gb", "16gb", "24gb_plus"]
GpuVendor = Literal["nvidia", "amd", "apple", "intel", "cpu"]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    version: str
    uptime_seconds: float
    data_dir: str
    auth_required: bool = False


class AuthSessionLoginRequest(BaseModel):
    token: str | None = None


class AuthSessionResponse(BaseModel):
    auth_required: bool = False
    authenticated: bool = True
    cookie_active: bool = False


class GpuInfo(BaseModel):
    index: int
    vendor: GpuVendor = "nvidia"
    name: str
    vram_total_mb: int
    vram_used_mb: int
    vram_free_mb: int
    utilization_pct: int | None = None
    temperature_c: int | None = None
    power_watts: float | None = None
    compute_capability: str | None = None
    rocm_version: str | None = None
    architecture: str | None = None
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
    torch_rocm_available: bool = False
    torch_mps_available: bool = False
    transformers_installed: bool = False
    bitsandbytes_installed: bool = False
    mlx_vlm_installed: bool = False
    spandrel_installed: bool = False
    onnxruntime_installed: bool = False
    ml_venv_path: str | None = None
    ai_toolkit_installed: bool = False
    ai_toolkit_ready: bool = False
    ai_toolkit_path: str | None = None
    mflux_installed: bool = False
    mflux_ready: bool = False
    mflux_path: str | None = None
    ffmpeg_available: bool = False
    ffmpeg_source: Literal["system", "bundled"] | None = None


class RuntimeInstallStatus(BaseModel):
    status: Literal["idle", "installing", "ready", "failed"] = "idle"
    progress: int = 0
    message: str = ""
    error: str | None = None


HeadlessUpdatePhase = Literal[
    "idle",
    "unsupported",
    "checking",
    "up-to-date",
    "available",
    "downloading",
    "syncing",
    "ready-to-restart",
    "restarting",
    "error",
]


class HeadlessUpdateStatus(BaseModel):
    supported: bool = False
    can_install: bool = False
    unsupported_reason: str | None = None
    current_version: str = ""
    status: HeadlessUpdatePhase = "idle"
    available_version: str | None = None
    release_date: str | None = None
    release_notes: str | None = None
    download_size_bytes: int | None = None
    downloaded_bytes: int = 0
    total_bytes: int | None = None
    progress_pct: int | None = None
    message: str = ""
    error: str | None = None
    last_checked_at: str | None = None


class ReleaseInfoResponse(BaseModel):
    tag: str
    version: str
    html_url: str
    published_at: str | None = None
    body: str | None = None
    asset_name: str | None = None
    asset_size_bytes: int | None = None


class HeadlessRestartResponse(BaseModel):
    restarting: bool
    message: str


class SystemInfoResponse(BaseModel):
    gpus: list[GpuInfo] = Field(default_factory=list)
    gpu_error: str | None = None
    cpu: CpuInfo
    memory: MemoryInfo
    environment: EnvironmentInfo
    recommended_vram_tier: VramTier
    timestamp: str


DEFAULT_MODEL_REGISTRY_URL = "https://lora-studio.github.io/lora-studio-registry/index.json"


class AppSettingsResponse(BaseModel):
    hf_token_configured: bool = False
    hf_token_source: Literal["settings", "env", "none"] = "none"
    hf_token_preview: str | None = None
    hf_offline_first: bool = True
    hf_disable_hub_kernels: bool = True
    hide_unsupported_options: bool = True
    model_registry_url: str = DEFAULT_MODEL_REGISTRY_URL
    model_registry_sync_enabled: bool = True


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
    hide_unsupported_options: bool | None = None
    model_registry_url: str | None = None
    model_registry_sync_enabled: bool | None = None


ActiveTaskKind = Literal[
    "training",
    "comparison",
    "autotag",
    "autocrop",
    "upscale",
    "video_split",
    "video_fps",
    "video_caption",
    "runtime_install",
    "engine_install",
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
    item_id: str | None = None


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


class DiagnosticReportRequest(BaseModel):
    job_id: str | None = None
    title: str | None = None
    description: str | None = None
    include_job_logs: bool = True


class DiagnosticReportResponse(BaseModel):
    generated_at: str
    app_version: str
    os_label: str
    gpu_label: str
    suggested_title: str
    summary_markdown: str
    github_issue_url: str
    url_logs_truncated: bool = False
    included_job_id: str | None = None
    included_job_name: str | None = None
    bundle_files: list[str] = Field(default_factory=list)
    redacted_items: list[str] = Field(default_factory=list)


CapabilitySupport = Literal["supported", "warning", "unsupported"]
CapabilityReasonCode = Literal[
    "ok",
    "no_gpu",
    "insufficient_vram",
    "insufficient_ram",
    "no_bf16",
    "no_fp8",
    "no_cuda_quantization",
    "cpu_slow",
    "irrational",
]
QualitySpeedTier = Literal["fast", "balanced", "quality"]


class OptionCapability(BaseModel):
    id: str
    support: CapabilitySupport
    reason_code: CapabilityReasonCode = "ok"
    reason: str | None = None
    recommended: bool = False


class AutotagProfilePreset(BaseModel):
    tier: QualitySpeedTier
    label: str
    description: str
    model: str
    quantization: str


class AutocropProfilePreset(BaseModel):
    tier: QualitySpeedTier
    label: str
    description: str
    model: str


class UpscaleProfilePreset(BaseModel):
    tier: QualitySpeedTier
    label: str
    description: str
    model: str
    scale: int


class TrainingProfilePreset(BaseModel):
    tier: QualitySpeedTier
    label: str
    description: str
    base_model: str
    preset_id: str
    lora_rank: int
    lora_alpha: int
    steps: int
    batch_size: int
    gradient_accumulation: int
    resolution: list[int]
    optimizer: str
    dtype: str
    quantize: bool
    low_vram: bool
    gradient_checkpointing: bool
    cache_text_embeddings: bool
    preview_mode: Literal["during", "post_training", "off"] = "during"


class HardwareProfile(BaseModel):
    gpu_vendor: GpuVendor
    gpu_name: str | None = None
    vram_total_mb: int = 0
    ram_total_mb: int = 0
    recommended_vram_tier: VramTier
    has_cuda: bool = False
    has_rocm: bool = False
    has_mps: bool = False
    has_mlx: bool = False
    supports_bf16: bool = False
    supports_fp8: bool = False
    cuda_version: str | None = None
    rocm_version: str | None = None
    compute_capability: str | None = None
    gpu_architecture: str | None = None


class DatasetCapabilities(BaseModel):
    autotag_models: list[OptionCapability] = Field(default_factory=list)
    autotag_quantizations: list[OptionCapability] = Field(default_factory=list)
    autotag_model_quantizations: dict[str, list[OptionCapability]] = Field(default_factory=dict)
    autotag_profiles: list[AutotagProfilePreset] = Field(default_factory=list)
    autocrop_models: list[OptionCapability] = Field(default_factory=list)
    autocrop_profiles: list[AutocropProfilePreset] = Field(default_factory=list)
    upscale_models: list[OptionCapability] = Field(default_factory=list)
    upscale_profiles: list[UpscaleProfilePreset] = Field(default_factory=list)


class TrainingCapabilities(BaseModel):
    base_models: list[OptionCapability] = Field(default_factory=list)
    vram_presets: list[OptionCapability] = Field(default_factory=list)
    dtypes: list[OptionCapability] = Field(default_factory=list)
    optimizers: list[OptionCapability] = Field(default_factory=list)
    preview_modes: list[OptionCapability] = Field(default_factory=list)
    profiles: list[TrainingProfilePreset] = Field(default_factory=list)


class HardwareCapabilitiesResponse(BaseModel):
    hardware: HardwareProfile
    hide_unsupported_options: bool = True
    dataset: DatasetCapabilities
    training: TrainingCapabilities
