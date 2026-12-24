from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

TRIGGER_WORD_MAX_LENGTH = 60
_TRIGGER_WORD_FORBIDDEN_CHARS = frozenset('/\\:*?"<>|')
_TRIGGER_WORD_BAD_COMMA_RE = re.compile(r"^\s*,|,\s*$|,\s*,")


def validate_trigger_word(v: str) -> str:
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in v):
        raise ValueError("Trigger word cannot contain line breaks, tabs, or control characters")
    stripped = v.strip()
    if not stripped:
        return ""
    if any(ch in _TRIGGER_WORD_FORBIDDEN_CHARS for ch in stripped):
        raise ValueError(
            'Trigger word cannot contain path or delimiter characters (/ \\ : * ? " < > |)'
        )
    if _TRIGGER_WORD_BAD_COMMA_RE.search(stripped):
        raise ValueError("Trigger word cannot have leading, trailing, or repeated commas")
    if len(stripped) > TRIGGER_WORD_MAX_LENGTH:
        raise ValueError(f"Trigger word must be {TRIGGER_WORD_MAX_LENGTH} characters or fewer")
    return stripped


ProjectModality = Literal["image", "video"]
MediaType = Literal["image", "video"]
ItemStatus = Literal["ready", "tagged", "excluded"]
ImageTransformOperation = Literal[
    "rotate_cw",
    "rotate_ccw",
    "flip_horizontal",
    "flip_vertical",
    "apply_crop",
    "revert_original",
]


class CropBox(BaseModel):
    x: float = Field(ge=0.0, lt=1.0)
    y: float = Field(ge=0.0, lt=1.0)
    width: float = Field(gt=0.0, le=1.0)
    height: float = Field(gt=0.0, le=1.0)
    aspect_label: str | None = None

    @model_validator(mode="after")
    def _validate_bounds(self) -> CropBox:
        if self.x + self.width > 1.001 or self.y + self.height > 1.001:
            raise ValueError("CropBox exceeds normalized image bounds (x+width and y+height <= 1)")
        return self


class DatasetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    trigger_word: str = Field(default="", max_length=TRIGGER_WORD_MAX_LENGTH)
    target_resolution: int = Field(default=1024, ge=256, le=2048)
    modality: ProjectModality = "image"

    @field_validator("name")
    @classmethod
    def _non_blank_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Dataset name cannot be blank")
        return stripped

    @field_validator("trigger_word")
    @classmethod
    def _validate_trigger_word(cls, v: str) -> str:
        return validate_trigger_word(v)


class DatasetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    trigger_word: str | None = Field(default=None, max_length=TRIGGER_WORD_MAX_LENGTH)
    target_resolution: int | None = Field(default=None, ge=256, le=2048)
    pinned: bool | None = None

    @field_validator("name")
    @classmethod
    def _non_blank_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            raise ValueError("Dataset name cannot be blank")
        return stripped

    @field_validator("trigger_word")
    @classmethod
    def _validate_trigger_word(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return validate_trigger_word(v)


class DatasetSummary(BaseModel):
    id: str
    name: str
    description: str
    trigger_word: str
    target_resolution: int
    modality: ProjectModality = "image"
    item_count: int
    tagged_count: int
    excluded_count: int
    run_count: int = 0
    artifact_count: int = 0
    active_run_count: int = 0
    pinned: bool = False
    pinned_at: str | None = None
    created_at: str
    updated_at: str


class DatasetItem(BaseModel):
    id: str
    dataset_id: str
    source_path: str
    original_path: str | None = None
    has_original_backup: bool = False
    filename: str
    width: int
    height: int
    effective_width: int = 0
    effective_height: int = 0
    aspect_ratio: float
    bucket_label: str
    caption: str
    tags: list[str]
    crop: CropBox | None = None
    has_thumb: bool = False
    thumb_url: str
    image_url: str
    original_url: str | None = None
    media_type: MediaType = "image"
    duration_sec: float | None = None
    fps: float | None = None
    frame_count: int | None = None
    trim_start_sec: float | None = None
    trim_end_sec: float | None = None
    effective_duration_sec: float | None = None
    effective_frame_count: int | None = None
    is_trimmed: bool = False
    has_sprite: bool = False
    sprite_url: str | None = None
    media_url: str | None = None
    status: ItemStatus
    file_size: int
    crop_loss_pct: float = 0.0
    is_low_res: bool = False
    blur_score: float | None = None
    is_blurry: bool = False
    dhash: str | None = None
    sha256: str | None = None
    created_at: str


class DatasetItemUpdate(BaseModel):
    caption: str | None = None
    tags: list[str] | None = None
    crop: CropBox | None = None
    clear_crop: bool = False
    trim_start_sec: float | None = Field(default=None, ge=0.0)
    trim_end_sec: float | None = Field(default=None, gt=0.0)
    reset_trim: bool = False
    status: ItemStatus | None = None


class ImageTransformRequest(BaseModel):
    operation: ImageTransformOperation
    crop: CropBox | None = None


class ImportFolderRequest(BaseModel):
    folder_path: str = Field(min_length=1)
    recursive: bool = False


class ImportPathsRequest(BaseModel):
    paths: list[str] = Field(min_length=1)
    recursive: bool = True


class CollectionImportPathsRequest(BaseModel):
    paths: list[str] = Field(min_length=1)
    name: str | None = Field(default=None, max_length=120)


class ImportResult(BaseModel):
    imported_count: int
    skipped_count: int
    errors: list[str] = Field(default_factory=list)
    items: list[DatasetItem] = Field(default_factory=list)


class CollectionImportResult(BaseModel):
    dataset: DatasetSummary
    import_result: ImportResult
    from_manifest: bool = False
    inferred_source: str = "archive"
    needs_metadata_setup: bool = False


class DeleteItemsRequest(BaseModel):
    item_ids: list[str] = Field(min_length=1)


class BatchStatusRequest(BaseModel):
    status: ItemStatus
    item_ids: list[str] = Field(min_length=1)
