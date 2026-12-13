from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ItemStatus = Literal["ready", "tagged", "excluded"]
TriggerWordAction = Literal["prepend", "append", "remove"]
AutotagModel = Literal["florence2", "qwen25vl3b", "qwen25vl", "joycaption", "heuristic"]
AutotagQuantization = Literal["4bit", "bf16", "fp16", "none"]
AutotagPromptStyle = Literal["detailed", "booru_tags", "concise"]
AutotagStatusType = Literal["idle", "running", "completed", "cancelled", "failed"]
ImageTransformOperation = Literal[
    "rotate_cw",
    "rotate_ccw",
    "flip_horizontal",
    "flip_vertical",
    "apply_crop",
]


class CropBox(BaseModel):
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    width: float = Field(gt=0.0, le=1.0)
    height: float = Field(gt=0.0, le=1.0)
    aspect_label: str | None = None


class DatasetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    trigger_word: str = Field(default="", max_length=120)
    target_resolution: int = Field(default=1024, ge=256, le=2048)


class DatasetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    trigger_word: str | None = Field(default=None, max_length=120)
    target_resolution: int | None = Field(default=None, ge=256, le=2048)


class DatasetSummary(BaseModel):
    id: str
    name: str
    description: str
    trigger_word: str
    target_resolution: int
    item_count: int
    tagged_count: int
    excluded_count: int
    created_at: str
    updated_at: str


class DatasetItem(BaseModel):
    id: str
    dataset_id: str
    source_path: str
    filename: str
    width: int
    height: int
    aspect_ratio: float
    bucket_label: str
    caption: str
    tags: list[str]
    crop: CropBox | None = None
    has_thumb: bool = False
    thumb_url: str
    image_url: str
    status: ItemStatus
    file_size: int
    crop_loss_pct: float = 0.0
    created_at: str


class DatasetItemUpdate(BaseModel):
    caption: str | None = None
    tags: list[str] | None = None
    crop: CropBox | None = None
    clear_crop: bool = False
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


class ImportResult(BaseModel):
    imported_count: int
    skipped_count: int
    errors: list[str] = Field(default_factory=list)
    items: list[DatasetItem] = Field(default_factory=list)


class DeleteItemsRequest(BaseModel):
    item_ids: list[str] = Field(min_length=1)


class BatchTriggerWordRequest(BaseModel):
    action: TriggerWordAction
    trigger_word: str = Field(min_length=1, max_length=120)
    separator: str = ", "
    item_ids: list[str] | None = None


class BatchReplaceRequest(BaseModel):
    find: str = Field(min_length=1)
    replace: str = ""
    case_sensitive: bool = False
    item_ids: list[str] | None = None


class BatchResult(BaseModel):
    updated_count: int


class TagFrequency(BaseModel):
    tag: str
    count: int
    percentage: float


class BucketStat(BaseModel):
    label: str
    width: int
    height: int
    aspect_ratio: float
    count: int
    avg_crop_loss_pct: float


class ItemBucketAssignment(BaseModel):
    item_id: str
    filename: str
    bucket_label: str
    bucket_width: int
    bucket_height: int
    crop_loss_pct: float


class BucketDistributionResponse(BaseModel):
    target_resolution: int
    total_items: int
    high_crop_loss_count: int
    buckets: list[BucketStat]
    assignments: list[ItemBucketAssignment]


class AutotagStartRequest(BaseModel):
    model: AutotagModel = "florence2"
    quantization: AutotagQuantization = "4bit"
    prompt_style: AutotagPromptStyle = "detailed"
    overwrite_existing: bool = False
    trigger_word: str | None = None
    item_ids: list[str] | None = None


class AutotagJobStatus(BaseModel):
    job_id: str | None = None
    dataset_id: str
    status: AutotagStatusType = "idle"
    model: str | None = None
    processed: int = 0
    total: int = 0
    message: str = ""
    error: str | None = None
