from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from backend.runners.compare.schemas import (
    CheckpointExportZipRequest,
    ComparisonItem,
    ComparisonItemStatus,
    ComparisonStatusKind,
    TrainingCheckpoint,
    TrainingComparisonStartRequest,
    TrainingComparisonState,
)
from backend.system.schemas import GpuVendor

BaseModelId = str
BaseModelModality = Literal["image", "video", "both"]
BaseModelGroup = str
BaseModelMemoryClass = Literal["light", "medium", "heavy", "video"]
BaseModelDomain = Literal["general", "photorealism", "anime", "video", "custom"]
RecommendedCaptioner = Literal["vlm", "wd14"]
OptimizerType = Literal["adamw8bit", "prodigy", "adamw"]
PrecisionType = Literal["bf16", "fp16"]
TrainingPreviewMode = Literal["during", "post_training", "off"]
TrainingEngineKind = Literal["ai-toolkit", "mflux", "remote"]
TrainingJobStatus = Literal["pending", "exporting", "running", "completed", "stopped", "failed"]
TrainingPhase = Literal[
    "exporting",
    "starting",
    "downloading",
    "loading_model",
    "caching",
    "training",
    "sampling",
    "saving",
]

_MODEL_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
_GROUP_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_SCHEDULER_RE = re.compile(r"^[a-zA-Z0-9_.-]{1,64}$")
_CUSTOM_ARCH_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


class ToolkitModelTemplate(BaseModel):
    model_kwargs: dict[str, Any] = Field(default_factory=dict)
    train_kwargs: dict[str, Any] = Field(default_factory=dict)
    network_kwargs: dict[str, Any] = Field(default_factory=dict)
    dataset_kwargs: dict[str, Any] = Field(default_factory=dict)
    sample_kwargs: dict[str, Any] = Field(default_factory=dict)
    qtype: str | None = None
    quantize_te: bool = False
    qtype_te: str | None = None
    noise_scheduler: str = "ddpm"
    sampler: str = "euler_a"
    guidance_scale: float = 7.0
    sample_steps: int = 20
    supports_layer_offloading: bool = False
    supports_text_embedding_cache: bool = True
    supports_text_embedding_cache_when_sampling_disabled: bool = False
    default_sample_prompts: list[str] = Field(default_factory=list)
    default_num_frames: int | None = None
    default_fps: int | None = None
    default_sample_num_frames: int | None = None
    default_sample_fps: int | None = None
    default_sample_width: int | None = None
    default_sample_height: int | None = None

    @field_validator("noise_scheduler", "sampler")
    @classmethod
    def _validate_scheduler_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not _SCHEDULER_RE.match(cleaned):
            raise ValueError(
                "Scheduler/sampler name may only contain letters, digits, dots, underscores, "
                "and hyphens."
            )
        return cleaned


class BaseModelOption(BaseModel):
    schema_version: int = Field(default=1, ge=1)
    id: str
    name: str
    hf_repo: str = ""
    arch: str
    modality: BaseModelModality = "image"
    group: BaseModelGroup = "sdxl"
    domain: BaseModelDomain = "general"
    memory_class: BaseModelMemoryClass = "medium"
    supports_in_training_sampling: bool = True
    default_quantize: bool = True
    min_ai_toolkit_commit: str | None = None
    recommended_captioner: RecommendedCaptioner = "vlm"
    captioner_hint: str = ""
    min_vram_gb: int
    min_ram_gb: int = 16
    approx_size_gb: float = 0.0
    gated: bool = False
    default_steps: int
    default_lr: float
    default_resolution: list[int]
    description: str
    toolkit: ToolkitModelTemplate = Field(default_factory=ToolkitModelTemplate)

    @field_validator("id")
    @classmethod
    def _validate_model_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not _MODEL_ID_RE.match(cleaned):
            raise ValueError(
                "Model id may only contain letters, digits, dots, underscores, and hyphens."
            )
        return cleaned

    @field_validator("arch")
    @classmethod
    def _validate_arch(cls, value: str) -> str:
        cleaned = value.strip()
        if not _CUSTOM_ARCH_RE.match(cleaned):
            raise ValueError(
                "Model arch may only contain letters, digits, underscores, and hyphens."
            )
        return cleaned

    @field_validator("group")
    @classmethod
    def _validate_group(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not _GROUP_RE.match(cleaned):
            raise ValueError(
                "Model group may only contain lowercase letters, digits, underscores, and hyphens."
            )
        return cleaned


class TrainingConfig(BaseModel):
    dataset_id: str
    name: str = Field(min_length=1, max_length=120)
    base_model: BaseModelId = "flux-dev"
    custom_model_path: str | None = None
    custom_model_arch: str | None = Field(default=None, max_length=64)
    trigger_word: str = ""
    lora_rank: int = Field(default=16, ge=4, le=128)
    lora_alpha: int = Field(default=16, ge=4, le=128)
    steps: int = Field(default=1000, ge=10, le=50000)
    learning_rate: float = Field(default=1e-4, ge=1e-5, le=1.0)
    batch_size: int = Field(default=1, ge=1, le=16)
    gradient_accumulation: int = Field(default=1, ge=1, le=32)
    resolution: list[int] = Field(default_factory=lambda: [512, 768, 1024])
    optimizer: OptimizerType = "adamw8bit"
    dtype: PrecisionType = "bf16"
    quantize: bool = True
    low_vram: bool = True
    gradient_checkpointing: bool = True
    cache_text_embeddings: bool = True
    preview_mode: TrainingPreviewMode = "during"
    checkpoint_count: int | None = Field(default=None, ge=1, le=20)
    sample_every: int = Field(default=250, ge=10, le=10000)
    save_every: int = Field(default=250, ge=10, le=10000)
    sample_prompts: list[str] = Field(
        default_factory=lambda: [
            "studio portrait photo, natural lighting, sharp focus",
            "candid outdoor photograph, golden hour, 85mm lens",
        ]
    )
    seed: int = 42
    video_num_frames: int = Field(default=49, ge=1, le=257)
    video_fps: int = Field(default=16, ge=1, le=60)
    shrink_video_to_frames: bool = True
    video_cache_latents: bool = True
    sample_num_frames: int = Field(default=41, ge=1, le=257)
    sample_fps: int = Field(default=16, ge=1, le=60)
    engine: TrainingEngineKind | None = None
    ai_toolkit_path: str | None = None
    dry_run: bool = False

    @field_validator("base_model")
    @classmethod
    def _validate_base_model(cls, value: str) -> str:
        from backend.runners.registry import get_base_models

        models = get_base_models()
        if value not in models:
            known = ", ".join(models)
            raise ValueError(f"Unsupported base_model '{value}'. Expected one of: {known}.")
        return value

    @field_validator("custom_model_arch")
    @classmethod
    def _validate_custom_model_arch(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not _CUSTOM_ARCH_RE.match(cleaned):
            raise ValueError(
                "custom_model_arch may only contain letters, digits, underscores, and hyphens."
            )
        return cleaned


class VramPresetOverrides(BaseModel):
    lora_rank: int
    lora_alpha: int
    batch_size: int
    gradient_accumulation: int
    resolution: list[int]
    optimizer: OptimizerType
    dtype: PrecisionType
    quantize: bool
    low_vram: bool
    gradient_checkpointing: bool
    cache_text_embeddings: bool
    preview_mode: TrainingPreviewMode = "during"


class VramPreset(BaseModel):
    id: str
    label: str
    vram_gb: int
    recommended: bool
    description: str
    overrides: VramPresetOverrides


class TrainingEngineHealth(BaseModel):
    engine: TrainingEngineKind = "ai-toolkit"
    installed: bool = False
    ready: bool = False
    is_managed: bool = False
    engine_path: str | None = None
    python_path: str | None = None
    uses_dedicated_venv: bool = False
    git_commit: str | None = None
    git_available: bool = False
    uv_available: bool = False
    torch_installed: bool = False
    torch_version: str | None = None
    torch_cuda_available: bool = False
    torch_rocm_available: bool = False
    diffusers_installed: bool = False
    transformers_installed: bool = False
    peft_installed: bool = False
    accelerate_installed: bool = False
    bitsandbytes_installed: bool = False
    mflux_version: str | None = None
    missing_packages: list[str] = Field(default_factory=list)


class TrainingEngineInstallRequest(BaseModel):
    update: bool = False


class TrainingEngineInstallStatus(BaseModel):
    status: Literal["idle", "installing", "ready", "failed"] = "idle"
    stage: str = ""
    progress: int = 0
    message: str = ""
    error: str | None = None


class TrainingEngineStatusResponse(BaseModel):
    health: TrainingEngineHealth
    install: TrainingEngineInstallStatus


class TrainingPresetsResponse(BaseModel):
    gpu_vendor: GpuVendor = "cpu"
    detected_gpu: str | None
    detected_vram_mb: int
    recommended_tier: str
    supports_bf16: bool
    supports_fp8: bool
    ai_toolkit_installed: bool
    ai_toolkit_path: str | None
    engine_health: TrainingEngineHealth
    models: list[BaseModelOption]
    presets: list[VramPreset]


class YamlPreviewResponse(BaseModel):
    yaml_content: str
    warnings: list[str] = Field(default_factory=list)


class TrainingMetricPoint(BaseModel):
    step: int
    loss: float
    learning_rate: float | None = None
    steps_per_sec: float | None = None
    timestamp: str


class SampleImage(BaseModel):
    filename: str
    step: int | None = None
    url: str
    media_type: Literal["image", "video"] = "image"
    created_at: str


PreflightStatus = Literal["ok", "warning", "blocker"]
PreflightActionKind = Literal[
    "open_dataset",
    "open_hf_settings",
    "open_models_settings",
    "open_remote_settings",
    "open_hf_repo",
    "install_engine",
    "switch_sdxl",
    "enable_low_vram",
]


class TrainingPreflightCheck(BaseModel):
    id: str
    status: PreflightStatus
    title: str
    detail: str
    action: PreflightActionKind | None = None
    action_label: str | None = None
    action_url: str | None = None


class BaseModelCacheStatus(BaseModel):
    hf_repo: str
    gated: bool = False
    approx_size_gb: float = 0.0
    local_path: str | None = None
    cached_locally: bool = False
    hf_token_configured: bool = False


class TrainingPreflightResponse(BaseModel):
    can_start: bool
    model_status: BaseModelCacheStatus
    active_dataset_images: int = 0
    captioned_dataset_images: int = 0
    free_disk_gb: float = 0.0
    checks: list[TrainingPreflightCheck] = Field(default_factory=list)


DiagnosisCode = Literal[
    "cuda_oom",
    "system_ram_oom",
    "hf_gated_repo",
    "hf_rate_limit",
    "disk_full",
    "missing_cuda",
    "missing_dependency",
    "engine_not_ready",
    "network_error",
    "dataset_error",
    "interrupted",
    "unknown",
]
DiagnosisActionKind = Literal[
    "open_hf_settings",
    "open_models_settings",
    "open_hf_repo",
    "apply_lower_vram",
    "switch_sdxl",
    "repair_engine",
    "retry_run",
]


class DiagnosisAction(BaseModel):
    kind: DiagnosisActionKind
    label: str
    url: str | None = None


class TrainingDiagnosis(BaseModel):
    code: DiagnosisCode
    title: str
    summary: str
    steps: list[str] = Field(default_factory=list)
    actions: list[DiagnosisAction] = Field(default_factory=list)
    matched_line: str | None = None


HardwareReportVendor = Literal["nvidia", "amd", "apple", "cpu"]
HardwareReportOs = Literal["windows", "linux", "macos"]
HardwareReportBackend = Literal["ai-toolkit", "mflux", "remote"]
HardwareReportStatus = Literal["verified", "partial", "oom", "unsupported"]


class HardwareReportResponse(BaseModel):
    job_id: str
    github_issue_url: str
    title: str
    gpu_name: str = ""
    gpu_vendor: HardwareReportVendor | None = None
    vram_gb: str = ""
    os: HardwareReportOs | None = None
    backend: HardwareReportBackend
    model_id: str
    status: HardwareReportStatus
    details: str
    is_remote: bool = False


class TrainingJob(BaseModel):
    id: str
    dataset_id: str
    name: str
    engine: str = "ai-toolkit"
    base_model: str
    status: TrainingJobStatus
    config: TrainingConfig
    yaml_config: str
    work_dir: str
    current_step: int = 0
    total_steps: int = 0
    last_loss: float | None = None
    steps_per_sec: float | None = None
    eta_seconds: int | None = None
    phase: TrainingPhase | None = None
    phase_message: str | None = None
    phase_progress: int | None = None
    has_artifact: bool = False
    artifact_filename: str | None = None
    has_log: bool = False
    error_message: str | None = None
    diagnosis: TrainingDiagnosis | None = None
    metrics: list[TrainingMetricPoint] = Field(default_factory=list)
    samples: list[SampleImage] = Field(default_factory=list)
    checkpoints: list[TrainingCheckpoint] = Field(default_factory=list)
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None


CatalogSyncStatus = Literal["updated", "not_modified", "offline_fallback", "disabled"]


class CatalogCustomPackInfo(BaseModel):
    filename: str
    model_ids: list[str] = Field(default_factory=list)
    model_count: int = 0
    updated_at: str


class CatalogCustomImportRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=2, max_length=1_048_576)


class CatalogCustomImportResponse(BaseModel):
    filename: str
    imported_models: int
    skipped_models: int = 0
    model_ids: list[str] = Field(default_factory=list)
    total_models: int


class CatalogStatusResponse(BaseModel):
    schema_version: int
    registry_url: str
    sync_enabled: bool
    bundled_count: int
    remote_count: int
    custom_count: int
    total_count: int
    custom_dir: str
    custom_packs: list[CatalogCustomPackInfo] = Field(default_factory=list)
    etag: str | None = None
    last_synced_at: str | None = None


class CatalogSyncResponse(BaseModel):
    status: CatalogSyncStatus
    message: str
    registry_url: str
    etag: str | None = None
    synced_models: int = 0
    skipped_models: int = 0
    total_models: int = 0
    last_synced_at: str | None = None


__all__ = [
    "BaseModelCacheStatus",
    "BaseModelDomain",
    "BaseModelGroup",
    "BaseModelId",
    "BaseModelMemoryClass",
    "BaseModelModality",
    "BaseModelOption",
    "CatalogCustomImportRequest",
    "CatalogCustomImportResponse",
    "CatalogCustomPackInfo",
    "CatalogStatusResponse",
    "CatalogSyncResponse",
    "CatalogSyncStatus",
    "CheckpointExportZipRequest",
    "ComparisonItem",
    "ComparisonItemStatus",
    "ComparisonStatusKind",
    "DiagnosisAction",
    "DiagnosisActionKind",
    "DiagnosisCode",
    "HardwareReportBackend",
    "HardwareReportOs",
    "HardwareReportResponse",
    "HardwareReportStatus",
    "HardwareReportVendor",
    "OptimizerType",
    "PrecisionType",
    "PreflightActionKind",
    "PreflightStatus",
    "RecommendedCaptioner",
    "SampleImage",
    "ToolkitModelTemplate",
    "TrainingCheckpoint",
    "TrainingComparisonStartRequest",
    "TrainingComparisonState",
    "TrainingConfig",
    "TrainingDiagnosis",
    "TrainingEngineHealth",
    "TrainingEngineInstallRequest",
    "TrainingEngineInstallStatus",
    "TrainingEngineKind",
    "TrainingEngineStatusResponse",
    "TrainingJob",
    "TrainingJobStatus",
    "TrainingMetricPoint",
    "TrainingPhase",
    "TrainingPreflightCheck",
    "TrainingPreflightResponse",
    "TrainingPresetsResponse",
    "TrainingPreviewMode",
    "VramPreset",
    "VramPresetOverrides",
    "YamlPreviewResponse",
]
