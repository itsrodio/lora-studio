from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

AutotagModel = Literal[
    "florence2",
    "qwen25vl3b",
    "qwen25vl",
    "joycaption",
    "joycaption_beta1",
    "wd14_swinv2",
    "wd14_eva02",
    "heuristic",
]
AutotagQuantization = Literal["4bit", "bf16", "fp16", "none"]
AutotagPromptStyle = Literal["detailed", "booru_tags", "concise"]
AutotagStatusType = Literal["idle", "running", "completed", "cancelled", "failed"]
AutoCropModel = Literal[
    "florence2",
    "yolo_face",
    "yolo_person",
    "yolo_anime_face",
    "yolo_anime_person",
    "heuristic",
]
AutoCropFramingPreset = Literal["auto", "headshot", "upper_body", "full_body"]
AutoCropAspect = Literal[
    "auto_bucket",
    "1:1",
    "4:5",
    "5:4",
    "3:4",
    "4:3",
    "2:3",
    "3:2",
    "9:16",
    "16:9",
]
UpscaleModel = Literal[
    "realesrgan_x2",
    "realesrgan_x4",
    "ultrasharp_x4",
    "nomos8k_sc_x4",
    "lsdir_x4",
    "animesharp_x4",
    "realesrgan_anime_x4",
    "nomos8k_dat_x4",
    "nomos8k_hat_x4",
    "lanczos",
]
ExportFormat = Literal["flat", "kohya", "huggingface"]
ExportImageFormat = Literal["original", "png", "jpg", "webp"]


class AutotagStartRequest(BaseModel):
    model: AutotagModel = "florence2"
    quantization: AutotagQuantization = "4bit"
    prompt_style: AutotagPromptStyle = "detailed"
    overwrite_existing: bool = False
    trigger_word: str | None = None
    clean_vlm_filler: bool = True
    custom_prompt: str | None = Field(default=None, max_length=1000)
    ignore_traits: str | None = Field(default=None, max_length=500)
    strip_phrases: list[str] = Field(default_factory=list)
    item_ids: list[str] | None = None
    wd14_general_threshold: float = Field(default=0.35, ge=0.05, le=0.95)
    wd14_character_threshold: float = Field(default=0.85, ge=0.05, le=0.99)
    wd14_replace_underscores: bool = True
    wd14_include_character_tags: bool = True
    wd14_include_rating_tags: bool = False


class WorkerJobStatus(BaseModel):
    job_id: str | None = None
    dataset_id: str
    status: AutotagStatusType = "idle"
    model: str | None = None
    processed: int = 0
    total: int = 0
    message: str = ""
    error: str | None = None


class AutotagJobStatus(WorkerJobStatus):
    pass


class AutoCropStartRequest(BaseModel):
    model: AutoCropModel = "florence2"
    aspect: AutoCropAspect = "auto_bucket"
    framing_preset: AutoCropFramingPreset = "auto"
    confidence_threshold: float = Field(default=0.35, ge=0.1, le=0.9)
    subject_prompt: str = Field(default="person, face", max_length=200)
    padding: float = Field(default=0.18, ge=0.0, le=0.5)
    overwrite_existing: bool = False
    item_ids: list[str] | None = None


class AutoCropJobStatus(WorkerJobStatus):
    pass


class UpscaleStartRequest(BaseModel):
    model: UpscaleModel = "realesrgan_x2"
    scale: int = Field(default=2, ge=2, le=4)
    only_low_res: bool = True
    min_short_side: int | None = Field(default=None, ge=256, le=2048)
    item_ids: list[str] | None = None


class UpscaleJobStatus(WorkerJobStatus):
    pass


UpscalePreviewCandidateStatus = Literal["queued", "running", "completed", "failed", "cancelled"]


class UpscalePreviewCandidate(BaseModel):
    model: UpscaleModel
    status: UpscalePreviewCandidateStatus = "queued"
    width: int | None = None
    height: int | None = None
    file_size: int | None = None
    elapsed_ms: int | None = None
    preview_url: str | None = None
    message: str = ""
    error: str | None = None


class UpscalePreviewStartRequest(BaseModel):
    models: list[UpscaleModel] = Field(min_length=1, max_length=4)
    scale: int = Field(default=2, ge=2, le=4)

    @field_validator("models")
    @classmethod
    def _dedupe_models(cls, value: list[UpscaleModel]) -> list[UpscaleModel]:
        deduped = list(dict.fromkeys(value))
        if not deduped:
            raise ValueError("At least one upscale model is required")
        return deduped


class UpscalePreviewSessionStatus(BaseModel):
    session_id: str
    dataset_id: str
    item_id: str
    scale: int
    status: AutotagStatusType = "idle"
    original_width: int
    original_height: int
    original_file_size: int
    message: str = ""
    error: str | None = None
    candidates: list[UpscalePreviewCandidate] = Field(default_factory=list)


class UpscalePreviewApplyRequest(BaseModel):
    model: UpscaleModel


class DatasetExportRequest(BaseModel):
    format: ExportFormat = "flat"
    image_format: ExportImageFormat = "original"
    apply_crops: bool = True
    include_excluded: bool = False
    only_tagged: bool = False
    rename_sequential: bool = False
    kohya_repeats: int = Field(default=10, ge=1, le=500)
    max_resolution: int | None = Field(default=None, ge=256, le=4096)
    include_manifest: bool = True
    custom_filename: str | None = Field(default=None, max_length=120)
    item_ids: list[str] | None = None


class DatasetExportFolderRequest(DatasetExportRequest):
    destination_path: str = Field(min_length=1)


class DatasetExportResult(BaseModel):
    exported_count: int
    skipped_count: int
    output_path: str
    format: ExportFormat
    total_bytes: int
