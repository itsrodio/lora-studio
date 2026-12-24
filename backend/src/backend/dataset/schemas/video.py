from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from backend.dataset.schemas.core import (
    TRIGGER_WORD_MAX_LENGTH,
    DatasetSummary,
    validate_trigger_word,
)
from backend.dataset.schemas.jobs import AutotagQuantization, WorkerJobStatus

KeyframeStrategy = Literal["uniform", "scene"]
VideoSplitSourceAction = Literal["exclude", "keep", "delete"]
VideoCaptionModel = Literal["qwen25vl3b", "qwen25vl", "florence2", "heuristic"]
VideoCaptionPromptStyle = Literal["detailed", "concise", "motion_focus"]


class VideoTrimApplyRequest(BaseModel):
    trim_start_sec: float | None = Field(default=None, ge=0.0)
    trim_end_sec: float | None = Field(default=None, gt=0.0)


class KeyframeExtractPreviewRequest(BaseModel):
    count: int = Field(default=8, ge=1, le=24)
    strategy: KeyframeStrategy = "uniform"
    use_trim_range: bool = True


class ExtractedKeyframeInfo(BaseModel):
    index: int
    timestamp_sec: float
    width: int
    height: int
    preview_url: str


class KeyframePreviewResponse(BaseModel):
    session_id: str
    item_id: str
    strategy: KeyframeStrategy
    trim_start_sec: float
    trim_end_sec: float
    frames: list[ExtractedKeyframeInfo]


class KeyframeCommitToDatasetRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=64)
    selected_indices: list[int] | None = None
    target_dataset_id: str | None = None
    new_dataset_name: str | None = Field(default=None, min_length=1, max_length=120)
    trigger_word: str = Field(default="", max_length=TRIGGER_WORD_MAX_LENGTH)
    target_resolution: int = Field(default=1024, ge=256, le=2048)
    copy_clip_caption: bool = False

    @field_validator("trigger_word")
    @classmethod
    def _validate_trigger_word(cls, v: str) -> str:
        return validate_trigger_word(v)


class KeyframeCommitToDatasetResponse(BaseModel):
    dataset: DatasetSummary
    imported_count: int
    skipped_count: int


class KeyframeExportFolderRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=64)
    selected_indices: list[int] | None = None
    destination_path: str = Field(min_length=1)


class KeyframeExportFolderResponse(BaseModel):
    output_path: str
    exported_count: int


class KeyframeExportZipRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=64)
    selected_indices: list[int] | None = None
    filename: str | None = Field(default=None, max_length=120)


class VideoSceneSplitStartRequest(BaseModel):
    threshold: float = Field(default=0.3, ge=0.05, le=0.95)
    min_clip_sec: float = Field(default=1.5, ge=0.5, le=10.0)
    max_clip_sec: float | None = Field(default=8.0, ge=2.0, le=60.0)
    only_long_clips: bool = True
    min_source_duration_sec: float = Field(default=10.0, ge=2.0, le=300.0)
    source_action: VideoSplitSourceAction = "exclude"
    copy_caption: bool = False
    item_ids: list[str] | None = None


class VideoSceneSplitJobStatus(WorkerJobStatus):
    pass


class VideoResampleFpsStartRequest(BaseModel):
    target_fps: float = Field(default=16.0, ge=4.0, le=60.0)
    only_mismatched: bool = True
    apply_trim: bool = True
    item_ids: list[str] | None = None


class VideoResampleFpsJobStatus(WorkerJobStatus):
    pass


class VideoCaptionStartRequest(BaseModel):
    model: VideoCaptionModel = "qwen25vl3b"
    quantization: AutotagQuantization = "4bit"
    prompt_style: VideoCaptionPromptStyle = "detailed"
    frame_count: int = Field(default=6, ge=2, le=12)
    sampling_strategy: KeyframeStrategy = "uniform"
    use_trim_range: bool = True
    overwrite_existing: bool = False
    trigger_word: str | None = None
    clean_vlm_filler: bool = True
    custom_prompt: str | None = Field(default=None, max_length=1000)
    ignore_traits: str | None = Field(default=None, max_length=500)
    strip_phrases: list[str] = Field(default_factory=list)
    item_ids: list[str] | None = None


class VideoCaptionJobStatus(WorkerJobStatus):
    pass
