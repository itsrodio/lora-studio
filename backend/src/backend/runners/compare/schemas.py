"""Pydantic schemas for post-training checkpoint comparison and export."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ComparisonStatusKind = Literal["idle", "running", "completed", "stopped", "failed"]
ComparisonItemStatus = Literal["pending", "running", "ready", "failed"]


class TrainingCheckpoint(BaseModel):
    id: str
    filename: str
    step: int | None = None
    is_final: bool = False
    size_bytes: int = 0
    created_at: str
    download_url: str


class CheckpointExportZipRequest(BaseModel):
    filenames: list[str] = Field(min_length=1, max_length=50)


class TrainingComparisonStartRequest(BaseModel):
    prompts: list[str] = Field(min_length=1, max_length=12)
    checkpoint_filenames: list[str] = Field(default_factory=list, max_length=30)
    include_base: bool = False
    seed: int = 42
    sample_steps: int | None = Field(default=None, ge=1, le=100)
    guidance_scale: float | None = Field(default=None, ge=0.0, le=30.0)
    width: int | None = Field(default=None, ge=256, le=2048)
    height: int | None = Field(default=None, ge=256, le=2048)
    num_frames: int | None = Field(default=None, ge=1, le=257)
    fps: int | None = Field(default=None, ge=1, le=60)


class ComparisonItem(BaseModel):
    id: str
    checkpoint_filename: str | None = None
    checkpoint_label: str
    step: int | None = None
    is_base: bool = False
    prompt_index: int
    prompt: str
    seed: int
    status: ComparisonItemStatus = "pending"
    media_type: Literal["image", "video"] = "image"
    filename: str | None = None
    url: str | None = None
    error: str | None = None


class TrainingComparisonState(BaseModel):
    job_id: str
    run_id: str | None = None
    status: ComparisonStatusKind = "idle"
    progress: int = 0
    completed_items: int = 0
    total_items: int = 0
    message: str = ""
    error: str | None = None
    prompts: list[str] = Field(default_factory=list)
    checkpoint_filenames: list[str] = Field(default_factory=list)
    include_base: bool = False
    seed: int = 42
    sample_steps: int | None = None
    guidance_scale: float | None = None
    width: int | None = None
    height: int | None = None
    num_frames: int | None = None
    fps: int | None = None
    items: list[ComparisonItem] = Field(default_factory=list)
    updated_at: str | None = None


__all__ = [
    "CheckpointExportZipRequest",
    "ComparisonItem",
    "ComparisonItemStatus",
    "ComparisonStatusKind",
    "TrainingCheckpoint",
    "TrainingComparisonStartRequest",
    "TrainingComparisonState",
]
