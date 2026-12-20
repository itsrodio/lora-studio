from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path
from typing import Literal

from PIL import Image

from backend.dataset.video_media import ffmpeg_subprocess_kwargs, resolve_ffmpeg_binaries

KeyframeStrategy = Literal["uniform", "scene"]

_PTS_TIME_RE = re.compile(r"pts_time:(\d+(?:\.\d+)?)")
_MIN_TRIM_DURATION_SEC = 0.1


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


def trim_video_file(source: Path, target: Path, start_sec: float, end_sec: float) -> None:
    """Trim a video clip into target using atomic temp write and codec fallback."""
    if start_sec < 0.0:
        raise ValueError("Trim start must be non-negative.")
    duration = end_sec - start_sec
    if duration < _MIN_TRIM_DURATION_SEC:
        raise ValueError(f"Trim range must be at least {_MIN_TRIM_DURATION_SEC:.1f}s long.")

    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        raise RuntimeError(
            "FFmpeg is not available. Install FFmpeg or repair backend dependencies "
            "to trim video clips."
        )

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.stem}.{uuid.uuid4().hex[:8]}.tmp{target.suffix}")

    fast_seek = max(0.0, start_sec - 2.0)
    accurate_seek = max(0.0, start_sec - fast_seek)

    last_error = "FFmpeg failed to trim video."
    try:
        for codec_name, video_args, audio_args in _video_codec_candidates(target.suffix):
            tmp_path.unlink(missing_ok=True)
            cmd = [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                *(["-ss", f"{fast_seek:.3f}"] if fast_seek > 0.0 else []),
                "-i",
                str(source),
                *(["-ss", f"{accurate_seek:.3f}"] if accurate_seek > 0.0 else []),
                "-t",
                f"{duration:.3f}",
                *video_args,
                *audio_args,
                str(tmp_path),
            ]
            proc = subprocess.run(cmd, timeout=180, **ffmpeg_subprocess_kwargs())
            if proc.returncode == 0 and tmp_path.is_file() and tmp_path.stat().st_size > 0:
                tmp_path.replace(target)
                return
            stderr = (proc.stderr or "").strip()
            last_error = (
                f"{codec_name}: {stderr}" if stderr else f"{codec_name} exit {proc.returncode}"
            )
        raise RuntimeError(f"Failed to trim video clip ({last_error})")
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _uniform_timestamps(start_sec: float, end_sec: float, count: int) -> list[float]:
    span = max(0.05, end_sec - start_sec)
    if count <= 1:
        return [start_sec + span / 2.0]
    margin = min(0.05, span * 0.02)
    usable = max(0.0, span - 2.0 * margin)
    if usable <= 0.0:
        return [start_sec + span * (i / max(1, count - 1)) for i in range(count)]
    return [start_sec + margin + usable * (i / (count - 1)) for i in range(count)]


def _detect_scene_timestamps(
    ffmpeg_exe: str,
    video_path: Path,
    start_sec: float,
    end_sec: float,
) -> list[float]:
    span = max(0.05, end_sec - start_sec)
    cmd = [
        ffmpeg_exe,
        "-hide_banner",
        "-loglevel",
        "info",
        *(["-ss", f"{start_sec:.3f}"] if start_sec > 0.0 else []),
        "-t",
        f"{span:.3f}",
        "-i",
        str(video_path),
        "-vf",
        "select='gt(scene,0.2)',showinfo",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, timeout=60, **ffmpeg_subprocess_kwargs())
    stderr = proc.stderr or ""
    detected: list[float] = []
    for match in _PTS_TIME_RE.finditer(stderr):
        try:
            rel_ts = float(match.group(1))
        except ValueError:
            continue
        abs_ts = start_sec + rel_ts
        if start_sec <= abs_ts <= end_sec:
            detected.append(abs_ts)
    return detected


def _choose_keyframe_timestamps(
    ffmpeg_exe: str,
    video_path: Path,
    *,
    count: int,
    strategy: KeyframeStrategy,
    start_sec: float,
    end_sec: float,
) -> list[float]:
    uniform = _uniform_timestamps(start_sec, end_sec, count)
    if strategy == "uniform":
        return uniform

    span = max(0.05, end_sec - start_sec)
    min_gap = max(0.15, span / (count * 2.5))

    raw_scene = sorted(_detect_scene_timestamps(ffmpeg_exe, video_path, start_sec, end_sec))
    deduped: list[float] = []
    for ts in raw_scene:
        if not deduped or (ts - deduped[-1]) >= min_gap:
            deduped.append(ts)

    if len(deduped) > count:
        if count == 1:
            return [deduped[len(deduped) // 2]]
        picked = [deduped[round(i * (len(deduped) - 1) / (count - 1))] for i in range(count)]
        return sorted(picked)

    chosen = list(deduped)
    for candidate in uniform:
        if len(chosen) >= count:
            break
        if all(abs(candidate - existing) >= min_gap for existing in chosen):
            chosen.append(candidate)

    # Guarantee requested count if gaps were slightly tight
    for candidate in uniform:
        if len(chosen) >= count:
            break
        if all(abs(candidate - existing) > 0.02 for existing in chosen):
            chosen.append(candidate)

    return sorted(chosen[:count])


def _extract_single_png(
    ffmpeg_exe: str,
    video_path: Path,
    ts: float,
    out_png: Path,
) -> tuple[int, int] | None:
    fast_cmd = [
        ffmpeg_exe,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        *(["-ss", f"{ts:.3f}"] if ts > 0.0 else []),
        "-i",
        str(video_path),
        "-frames:v",
        "1",
        str(out_png),
    ]
    proc = subprocess.run(fast_cmd, timeout=30, **ffmpeg_subprocess_kwargs())
    ok = proc.returncode == 0 and out_png.is_file() and out_png.stat().st_size > 0
    if not ok and ts > 0.0:
        out_png.unlink(missing_ok=True)
        accurate_cmd = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(video_path),
            "-ss",
            f"{ts:.3f}",
            "-frames:v",
            "1",
            str(out_png),
        ]
        proc = subprocess.run(accurate_cmd, timeout=30, **ffmpeg_subprocess_kwargs())
        ok = proc.returncode == 0 and out_png.is_file() and out_png.stat().st_size > 0
    if not ok:
        out_png.unlink(missing_ok=True)
        return None
    try:
        with Image.open(out_png) as img:
            return img.width, img.height
    except Exception:
        out_png.unlink(missing_ok=True)
        return None


def extract_video_keyframes(
    video_path: Path,
    out_dir: Path,
    *,
    count: int,
    strategy: KeyframeStrategy,
    start_sec: float,
    end_sec: float,
) -> list[tuple[Path, float, int, int]]:
    """Extract keyframe PNGs from video_path into out_dir.

    Returns list of (png_path, timestamp_sec, width, height).
    """
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        raise RuntimeError(
            "FFmpeg is not available. Install FFmpeg or repair backend dependencies "
            "to extract keyframes."
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    safe_start = max(0.0, start_sec)
    safe_end = max(safe_start + 0.05, end_sec)
    timestamps = _choose_keyframe_timestamps(
        ffmpeg_exe,
        video_path,
        count=max(1, count),
        strategy=strategy,
        start_sec=safe_start,
        end_sec=safe_end,
    )

    results: list[tuple[Path, float, int, int]] = []
    for idx, ts in enumerate(timestamps, start=1):
        out_png = out_dir / f"frame_{idx:03d}.png"
        dims = _extract_single_png(ffmpeg_exe, video_path, ts, out_png)
        if dims is not None:
            results.append((out_png, round(ts, 3), dims[0], dims[1]))

    if not results:
        raise RuntimeError("Failed to extract any keyframes from the video clip.")
    return results
