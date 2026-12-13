from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

ItemStatus = Literal["ready", "tagged", "excluded"]
TriggerWordAction = Literal["prepend", "append", "remove"]
TagFrequencyMode = Literal["tags", "words", "bigrams"]
AutotagModel = Literal["florence2", "qwen25vl3b", "qwen25vl", "joycaption", "heuristic"]
AutotagQuantization = Literal["4bit", "bf16", "fp16", "none"]
AutotagPromptStyle = Literal["detailed", "booru_tags", "concise"]
AutotagStatusType = Literal["idle", "running", "completed", "cancelled", "failed"]
AutoCropModel = Literal["florence2", "heuristic"]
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
UpscaleModel = Literal["realesrgan_x2", "realesrgan_x4", "ultrasharp_x4", "lanczos"]
ImageTransformOperation = Literal[
    "rotate_cw",
    "rotate_ccw",
    "flip_horizontal",
    "flip_vertical",
    "apply_crop",
    "revert_original",
]
ExportFormat = Literal["flat", "kohya", "huggingface"]
ExportImageFormat = Literal["original", "png", "jpg", "webp"]
WarningSeverity = Literal["error", "warning", "info"]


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
    trigger_word: str = Field(default="", max_length=120)
    target_resolution: int = Field(default=1024, ge=256, le=2048)

    @field_validator("name")
    @classmethod
    def _non_blank_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Dataset name cannot be blank")
        return stripped


class DatasetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    trigger_word: str | None = Field(default=None, max_length=120)
    target_resolution: int | None = Field(default=None, ge=256, le=2048)

    @field_validator("name")
    @classmethod
    def _non_blank_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            raise ValueError("Dataset name cannot be blank")
        return stripped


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


class DeleteItemsRequest(BaseModel):
    item_ids: list[str] = Field(min_length=1)


class BatchStatusRequest(BaseModel):
    status: ItemStatus
    item_ids: list[str] = Field(min_length=1)


class BatchTriggerWordRequest(BaseModel):
    action: TriggerWordAction
    trigger_word: str = Field(min_length=1, max_length=120)
    separator: str = ", "
    item_ids: list[str] | None = None

    @field_validator("trigger_word")
    @classmethod
    def _non_blank_trigger(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Trigger word cannot be blank")
        return stripped


class BatchReplaceRequest(BaseModel):
    find: str = Field(min_length=1)
    replace: str = ""
    case_sensitive: bool = False
    use_regex: bool = False
    dry_run: bool = False
    item_ids: list[str] | None = None


class BatchCleanRequest(BaseModel):
    use_default_blacklist: bool = True
    custom_phrases: list[str] = Field(default_factory=list)
    deduplicate_tags: bool = False
    normalize_whitespace: bool = True
    dry_run: bool = False
    item_ids: list[str] | None = None


class BatchPreviewSample(BaseModel):
    item_id: str
    filename: str
    before: str
    after: str


class BatchResult(BaseModel):
    updated_count: int
    matched_count: int = 0
    can_undo: bool = False
    preview_samples: list[BatchPreviewSample] = Field(default_factory=list)


class BatchUndoStatus(BaseModel):
    can_undo: bool = False
    label: str = ""
    affected_count: int = 0


class BlacklistPresetResponse(BaseModel):
    phrases: list[str]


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


class DuplicateItemInfo(BaseModel):
    item_id: str
    filename: str
    width: int
    height: int
    blur_score: float | None = None
    file_size: int
    status: ItemStatus
    thumb_url: str
    distance: int = 0
    is_exact: bool = False


class DuplicateGroup(BaseModel):
    group_id: str
    match_type: Literal["exact", "similar"]
    recommended_keep_id: str
    items: list[DuplicateItemInfo]


class DuplicatesResponse(BaseModel):
    threshold: int
    total_groups: int
    total_duplicate_items: int
    groups: list[DuplicateGroup]


class AnalyzeDatasetResult(BaseModel):
    analyzed_count: int
    skipped_count: int


class HealthWarning(BaseModel):
    code: str
    severity: WarningSeverity
    title: str
    detail: str
    count: int = 0


class OrientationStat(BaseModel):
    label: Literal["portrait", "square", "landscape"]
    count: int
    percentage: float


class FramingStat(BaseModel):
    label: Literal["close_up", "portrait", "upper_body", "full_body", "unclassified"]
    count: int
    percentage: float


class CaptionHealthStats(BaseModel):
    captioned_count: int
    uncaptioned_count: int
    missing_trigger_count: int
    filler_phrase_count: int
    over_clip_limit_count: int
    avg_words: float
    min_words: int
    max_words: int
    avg_clip_tokens: float


class ResolutionHealthStats(BaseModel):
    target_resolution: int
    low_res_threshold: int
    low_res_count: int
    min_short_side: int
    median_short_side: int
    max_short_side: int
    low_res_item_ids: list[str] = Field(default_factory=list)


class DatasetAnalyticsResponse(BaseModel):
    dataset_id: str
    total_items: int
    active_items: int
    excluded_items: int
    blur_threshold: float
    blurry_count: int
    blurry_item_ids: list[str] = Field(default_factory=list)
    high_crop_loss_count: int
    duplicate_groups_count: int
    duplicate_items_count: int
    orientations: list[OrientationStat]
    framings: list[FramingStat]
    captions: CaptionHealthStats
    resolution: ResolutionHealthStats
    warnings: list[HealthWarning]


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
