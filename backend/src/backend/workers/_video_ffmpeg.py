"""Standalone FFmpeg helpers for isolated video workers (no backend package imports)."""

from __future__ import annotations

import contextlib
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any

_MIN_TRIM_DURATION_SEC = 0.1


def _ffmpeg_subprocess_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    return kwargs


def _resolve_ffmpeg_exe(ffmpeg_exe_override: str | None = None) -> str:
    if ffmpeg_exe_override:
        return ffmpeg_exe_override
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    with contextlib.suppress(Exception):
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    raise RuntimeError(
        "FFmpeg is not available. Install FFmpeg or repair backend dependencies "
        "to process video clips."
    )


def _require_resolved_file(path: Path) -> Path:
    resolved = path.resolve(strict=True)
    if not resolved.is_file():
        raise FileNotFoundError(f"Video file not found: {resolved}")
    return resolved


def _video_codec_candidates(suffix: str) -> list[tuple[str, list[str], list[str]]]:
    """Return ordered (codec, video_args, audio_args) candidates for container suffix."""
    low = suffix.lower()
    if low == ".webm":
        return [
            ("libvpx-vp9", ["-c:v", "libvpx-vp9", "-crf", "24", "-b:v", "0"], ["-c:a", "libopus"]),
            ("libvpx", ["-c:v", "libvpx", "-crf", "18", "-b:v", "0"], ["-c:a", "libvorbis"]),
        ]
    movflags = ["-movflags", "+faststart"] if low in {".mp4", ".m4v", ".mov"} else []
    return [
        (
            "libx264",
            [
                "-c:v",
                "libx264",
                "-crf",
                "18",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                *movflags,
            ],
            ["-c:a", "aac", "-b:a", "192k"],
        ),
        (
            "mpeg4",
            ["-c:v", "mpeg4", "-q:v", "2", "-pix_fmt", "yuv420p", *movflags],
            ["-c:a", "aac", "-b:a", "192k"],
        ),
    ]


def trim_video_file(
    source: Path,
    target: Path,
    start_sec: float,
    end_sec: float,
    *,
    ffmpeg_exe_override: str | None = None,
) -> None:
    """Trim a video clip into target using atomic temp write and codec fallback."""
    if start_sec < 0.0:
        raise ValueError("Trim start must be non-negative.")
    duration = end_sec - start_sec
    if duration < _MIN_TRIM_DURATION_SEC:
        raise ValueError(f"Trim range must be at least {_MIN_TRIM_DURATION_SEC:.1f}s long.")

    ffmpeg_exe = _resolve_ffmpeg_exe(ffmpeg_exe_override)
    resolved_src = _require_resolved_file(source)
    resolved_target = target.resolve()
    resolved_target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = resolved_target.with_name(
        f".{resolved_target.stem}.{uuid.uuid4().hex[:8]}.tmp{resolved_target.suffix}"
    )

    fast_seek = max(0.0, start_sec - 2.0)
    accurate_seek = max(0.0, start_sec - fast_seek)

    last_error = "FFmpeg failed to trim video."
    try:
        for codec_name, video_args, audio_args in _video_codec_candidates(resolved_target.suffix):
            tmp_path.unlink(missing_ok=True)
            seek_args = ["-ss", f"{fast_seek:.3f}"] if fast_seek > 0.0 else []
            acc_args = ["-ss", f"{accurate_seek:.3f}"] if accurate_seek > 0.0 else []
            proc = subprocess.run(
                [
                    ffmpeg_exe,
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    *seek_args,
                    "-i",
                    str(resolved_src),
                    *acc_args,
                    "-t",
                    f"{duration:.3f}",
                    *video_args,
                    *audio_args,
                    str(tmp_path),
                ],
                shell=False,
                timeout=180,
                **_ffmpeg_subprocess_kwargs(),
            )
            if proc.returncode == 0 and tmp_path.is_file() and tmp_path.stat().st_size > 0:
                tmp_path.replace(resolved_target)
                return
            stderr = (proc.stderr or "").strip()
            last_error = (
                f"{codec_name}: {stderr}" if stderr else f"{codec_name} exit {proc.returncode}"
            )
        raise RuntimeError(f"Failed to trim video clip ({last_error})")
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def resample_video_fps(
    source: Path,
    target: Path,
    *,
    target_fps: float,
    start_sec: float | None = None,
    end_sec: float | None = None,
    ffmpeg_exe_override: str | None = None,
) -> None:
    """Re-encode video to a target FPS (with optional trim) via atomic temp write."""
    if not (4.0 <= target_fps <= 60.0):
        raise ValueError("Target FPS must be between 4 and 60.")
    has_trim = start_sec is not None and end_sec is not None
    duration = 0.0
    fast_seek = 0.0
    accurate_seek = 0.0
    if has_trim:
        assert start_sec is not None and end_sec is not None
        if start_sec < 0.0:
            raise ValueError("Trim start must be non-negative.")
        duration = end_sec - start_sec
        if duration < _MIN_TRIM_DURATION_SEC:
            raise ValueError(f"Trim range must be at least {_MIN_TRIM_DURATION_SEC:.1f}s long.")
        fast_seek = max(0.0, start_sec - 2.0)
        accurate_seek = max(0.0, start_sec - fast_seek)

    ffmpeg_exe = _resolve_ffmpeg_exe(ffmpeg_exe_override)
    resolved_src = _require_resolved_file(source)
    resolved_target = target.resolve()
    resolved_target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = resolved_target.with_name(
        f".{resolved_target.stem}.{uuid.uuid4().hex[:8]}.tmp{resolved_target.suffix}"
    )
    vf = f"fps={target_fps:.3f}"

    last_error = "FFmpeg failed to resample FPS."
    try:
        for codec_name, video_args, audio_args in _video_codec_candidates(resolved_target.suffix):
            tmp_path.unlink(missing_ok=True)
            pre_seek = ["-ss", f"{fast_seek:.3f}"] if has_trim and fast_seek > 0.0 else []
            post_seek = ["-ss", f"{accurate_seek:.3f}"] if has_trim and accurate_seek > 0.0 else []
            dur_args = ["-t", f"{duration:.3f}"] if has_trim else []
            proc = subprocess.run(
                [
                    ffmpeg_exe,
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    *pre_seek,
                    "-i",
                    str(resolved_src),
                    *post_seek,
                    *dur_args,
                    "-vf",
                    vf,
                    *video_args,
                    *audio_args,
                    str(tmp_path),
                ],
                shell=False,
                timeout=240,
                **_ffmpeg_subprocess_kwargs(),
            )
            if proc.returncode == 0 and tmp_path.is_file() and tmp_path.stat().st_size > 0:
                tmp_path.replace(resolved_target)
                return
            stderr = (proc.stderr or "").strip()
            last_error = (
                f"{codec_name}: {stderr}" if stderr else f"{codec_name} exit {proc.returncode}"
            )
        raise RuntimeError(f"Failed to resample video FPS ({last_error})")
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
