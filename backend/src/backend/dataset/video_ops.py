"""Backwards-compatible re-exports of standalone video FFmpeg/keyframe helpers."""

from __future__ import annotations

from pathlib import Path

from backend.workers._video_ffmpeg import resample_video_fps, trim_video_file
from backend.workers._video_keyframes import (
    KeyframeStrategy,
    compute_scene_segments,
    detect_scene_cuts,
    extract_video_keyframes,
)


def export_video_clip_for_training(
    source: Path,
    target: Path,
    *,
    start_sec: float | None = None,
    end_sec: float | None = None,
    target_fps: float | None = None,
    ffmpeg_exe_override: str | None = None,
) -> None:
    """Export a video clip with optional trim range and FPS resampling into target."""
    has_trim = start_sec is not None and end_sec is not None
    if target_fps is not None:
        resample_video_fps(
            source,
            target,
            target_fps=float(target_fps),
            start_sec=start_sec if has_trim else None,
            end_sec=end_sec if has_trim else None,
            ffmpeg_exe_override=ffmpeg_exe_override,
        )
        return
    if has_trim:
        assert start_sec is not None and end_sec is not None
        trim_video_file(
            source,
            target,
            start_sec,
            end_sec,
            ffmpeg_exe_override=ffmpeg_exe_override,
        )
        return
    # Container transcode without trim/fps change -> re-encode via safe trim over full clip
    resample_video_fps(
        source,
        target,
        target_fps=24.0,
        ffmpeg_exe_override=ffmpeg_exe_override,
    )


__all__ = [
    "KeyframeStrategy",
    "compute_scene_segments",
    "detect_scene_cuts",
    "export_video_clip_for_training",
    "extract_video_keyframes",
    "resample_video_fps",
    "trim_video_file",
]
