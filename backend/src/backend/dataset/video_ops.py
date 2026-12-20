from __future__ import annotations

import math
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


def _resolve_ffmpeg_exe(ffmpeg_exe_override: str | None = None) -> str:
    if ffmpeg_exe_override:
        return ffmpeg_exe_override
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        raise RuntimeError(
            "FFmpeg is not available. Install FFmpeg or repair backend dependencies "
            "to process video clips."
        )
    return ffmpeg_exe


def _require_resolved_file(path: Path) -> Path:
    resolved = path.resolve(strict=True)
    if not resolved.is_file():
        raise FileNotFoundError(f"Video file not found: {resolved}")
    return resolved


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
                **ffmpeg_subprocess_kwargs(),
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


def detect_scene_cuts(
    source: Path,
    *,
    threshold: float = 0.3,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    ffmpeg_exe_override: str | None = None,
) -> list[float]:
    """Detect scene cut timestamps (seconds) in a video clip via FFmpeg scene filter."""
    if not (0.05 <= threshold <= 0.95):
        raise ValueError("Scene threshold must be between 0.05 and 0.95.")
    safe_start = max(0.0, float(start_sec))
    if end_sec is not None and end_sec <= safe_start + _MIN_TRIM_DURATION_SEC:
        return []

    ffmpeg_exe = _resolve_ffmpeg_exe(ffmpeg_exe_override)
    resolved_src = _require_resolved_file(source)
    vf = f"select='gt(scene,{threshold:.3f})',showinfo"
    seek_args = ["-ss", f"{safe_start:.3f}"] if safe_start > 0.0 else []
    dur_args = (
        ["-t", f"{max(0.05, float(end_sec) - safe_start):.3f}"] if end_sec is not None else []
    )
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-hide_banner",
            "-loglevel",
            "info",
            *seek_args,
            *dur_args,
            "-i",
            str(resolved_src),
            "-vf",
            vf,
            "-f",
            "null",
            "-",
        ],
        shell=False,
        timeout=120,
        **ffmpeg_subprocess_kwargs(),
    )

    stderr = proc.stderr or ""
    detected: list[float] = []
    for match in _PTS_TIME_RE.finditer(stderr):
        try:
            rel_ts = float(match.group(1))
        except ValueError:
            continue
        abs_ts = safe_start + rel_ts
        if abs_ts <= safe_start + 0.05:
            continue
        if end_sec is not None and abs_ts >= end_sec - 0.05:
            continue
        detected.append(abs_ts)
    return sorted(detected)


def compute_scene_segments(
    start_sec: float,
    end_sec: float,
    cut_timestamps: list[float],
    *,
    min_clip_sec: float = 1.5,
    max_clip_sec: float | None = 8.0,
) -> list[tuple[float, float]]:
    """Compute bounded (start, end) segments from detected cut timestamps."""
    safe_start = max(0.0, float(start_sec))
    safe_end = float(end_sec)
    if safe_end - safe_start < _MIN_TRIM_DURATION_SEC:
        return []

    valid_cuts = sorted(t for t in cut_timestamps if safe_start + 0.05 < t < safe_end - 0.05)
    boundaries: list[float] = [safe_start]
    for cut in valid_cuts:
        if cut - boundaries[-1] >= min_clip_sec:
            boundaries.append(cut)
    boundaries.append(safe_end)

    # Merge a too-short trailing segment into the previous segment.
    if len(boundaries) >= 3 and (boundaries[-1] - boundaries[-2]) < min_clip_sec:
        boundaries.pop(-2)

    raw_segments = [(boundaries[i], boundaries[i + 1]) for i in range(len(boundaries) - 1)]
    bounded: list[tuple[float, float]] = []
    for seg_start, seg_end in raw_segments:
        span = seg_end - seg_start
        if max_clip_sec is not None and span > max_clip_sec + 0.05:
            chunks = max(1, math.ceil(span / max_clip_sec))
            if min_clip_sec > 0.0:
                max_chunks_by_min = max(1, int(span // min_clip_sec))
                chunks = max(1, min(chunks, max_chunks_by_min))
            step = span / chunks
            for idx in range(chunks):
                c_start = seg_start + idx * step
                c_end = seg_end if idx == chunks - 1 else seg_start + (idx + 1) * step
                bounded.append((round(c_start, 3), round(c_end, 3)))
        else:
            bounded.append((round(seg_start, 3), round(seg_end, 3)))
    return bounded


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
                **ffmpeg_subprocess_kwargs(),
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
    return detect_scene_cuts(
        video_path,
        threshold=0.2,
        start_sec=start_sec,
        end_sec=end_sec,
        ffmpeg_exe_override=ffmpeg_exe,
    )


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
    resolved_src = _require_resolved_file(video_path)
    resolved_out = out_png.resolve()
    seek_args = ["-ss", f"{ts:.3f}"] if ts > 0.0 else []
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
            "-frames:v",
            "1",
            str(resolved_out),
        ],
        shell=False,
        timeout=30,
        **ffmpeg_subprocess_kwargs(),
    )
    ok = proc.returncode == 0 and resolved_out.is_file() and resolved_out.stat().st_size > 0
    if not ok and ts > 0.0:
        resolved_out.unlink(missing_ok=True)
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(resolved_src),
                "-ss",
                f"{ts:.3f}",
                "-frames:v",
                "1",
                str(resolved_out),
            ],
            shell=False,
            timeout=30,
            **ffmpeg_subprocess_kwargs(),
        )
        ok = proc.returncode == 0 and resolved_out.is_file() and resolved_out.stat().st_size > 0
    if not ok:
        resolved_out.unlink(missing_ok=True)
        return None
    try:
        with Image.open(resolved_out) as img:
            return img.width, img.height
    except Exception:
        resolved_out.unlink(missing_ok=True)
        return None


def extract_video_keyframes(
    video_path: Path,
    out_dir: Path,
    *,
    count: int,
    strategy: KeyframeStrategy,
    start_sec: float,
    end_sec: float,
    ffmpeg_exe_override: str | None = None,
) -> list[tuple[Path, float, int, int]]:
    """Extract keyframe PNGs from video_path into out_dir.

    Returns list of (png_path, timestamp_sec, width, height).
    """
    ffmpeg_exe = _resolve_ffmpeg_exe(ffmpeg_exe_override)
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
