from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from backend.dataset.schemas.core import ItemStatus, ProjectModality

TriggerWordAction = Literal["prepend", "append", "remove"]
TagFrequencyMode = Literal["tags", "words", "bigrams"]
WarningSeverity = Literal["error", "warning", "info"]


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


class FpsBucketStat(BaseModel):
    label: str
    fps: float
    count: int
    percentage: float


class VideoHealthStats(BaseModel):
    total_duration_sec: float
    min_duration_sec: float
    median_duration_sec: float
    max_duration_sec: float
    total_frames: int
    trimmed_count: int
    too_short_count: int
    too_long_count: int
    too_short_item_ids: list[str] = Field(default_factory=list)
    too_long_item_ids: list[str] = Field(default_factory=list)
    dominant_fps: float | None = None
    fps_mismatch_count: int = 0
    fps_mismatch_item_ids: list[str] = Field(default_factory=list)
    fps_distribution: list[FpsBucketStat] = Field(default_factory=list)


class DatasetAnalyticsResponse(BaseModel):
    dataset_id: str
    modality: ProjectModality = "image"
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
    video: VideoHealthStats | None = None
    warnings: list[HealthWarning]
