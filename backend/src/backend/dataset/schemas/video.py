from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from backend.dataset.schemas.core import DatasetSummary

KeyframeStrategy = Literal["uniform", "scene"]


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
    trigger_word: str = Field(default="", max_length=120)
    target_resolution: int = Field(default=1024, ge=256, le=2048)
    copy_clip_caption: bool = False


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
