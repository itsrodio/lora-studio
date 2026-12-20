"""Backwards-compatible re-exports of standalone video FFmpeg/keyframe helpers."""

from __future__ import annotations

from backend.workers._video_ffmpeg import resample_video_fps, trim_video_file
from backend.workers._video_keyframes import (
    KeyframeStrategy,
    compute_scene_segments,
    detect_scene_cuts,
    extract_video_keyframes,
)

__all__ = [
    "KeyframeStrategy",
    "compute_scene_segments",
    "detect_scene_cuts",
    "extract_video_keyframes",
    "resample_video_fps",
    "trim_video_file",
]
