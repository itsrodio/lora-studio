from __future__ import annotations

import contextlib
import hashlib
import json
import re
import shutil
import subprocess
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from PIL import Image

from backend.config import get_thumbs_dir
from backend.path_safety import safe_subpath

SUPPORTED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}

VIDEO_MIME_TYPES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm",
    ".avi": "video/x-msvideo",
}

SPRITE_FRAME_COUNT = 10
SPRITE_TILE_WIDTH = 320
SPRITE_TILE_HEIGHT = 180
POSTER_MAX_WIDTH = 480

_VIDEO_MEDIA_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="video-media")

_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
_VIDEO_STREAM_RE = re.compile(r"Stream\s+#[^\n]*Video:[^\n]*")
_RESOLUTION_RE = re.compile(r"\b(\d{2,5})x(\d{2,5})\b")
_FPS_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:fps|tbr)\b")


@dataclass(frozen=True)
class VideoProbeInfo:
    width: int
    height: int
    duration_sec: float
    fps: float
    frame_count: int
    sha256: str


def is_supported_video(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in SUPPORTED_VIDEO_EXTENSIONS


def guess_video_mime_type(path: Path) -> str:
    return VIDEO_MIME_TYPES.get(path.suffix.lower(), "video/mp4")


def get_sprite_path(dataset_id: str, item_id: str) -> Path:
    ds_dir = safe_subpath(get_thumbs_dir(), dataset_id)
    ds_dir.mkdir(parents=True, exist_ok=True)
    return safe_subpath(ds_dir, f"{item_id}_sprite.webp")


def resolve_ffmpeg_binaries() -> tuple[str | None, str | None, Literal["system", "bundled"] | None]:
    """Locate ffmpeg/ffprobe on PATH, falling back to bundled imageio-ffmpeg."""
    system_ffmpeg = shutil.which("ffmpeg")
    system_ffprobe = shutil.which("ffprobe")
    if system_ffmpeg:
        return system_ffmpeg, system_ffprobe, "system"

    with contextlib.suppress(Exception):
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe, None, "bundled"

    return None, None, None


def ffmpeg_subprocess_kwargs() -> dict[str, Any]:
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


_subprocess_kwargs = ffmpeg_subprocess_kwargs


def _parse_fraction(raw: str | None) -> float:
    if not raw:
        return 0.0
    text = str(raw).strip()
    if "/" in text:
        num_s, den_s = text.split("/", 1)
        try:
            num = float(num_s)
            den = float(den_s)
        except ValueError:
            return 0.0
        return (num / den) if den > 0 else 0.0
    try:
        return float(text)
    except ValueError:
        return 0.0


def _extract_rotation_deg(stream: dict[str, Any]) -> int:
    tags = stream.get("tags")
    if isinstance(tags, dict) and tags.get("rotate") is not None:
        with contextlib.suppress(TypeError, ValueError):
            return int(round(float(tags["rotate"])))

    side_data_list = stream.get("side_data_list")
    if isinstance(side_data_list, list):
        for entry in side_data_list:
            if isinstance(entry, dict) and entry.get("rotation") is not None:
                with contextlib.suppress(TypeError, ValueError):
                    return int(round(float(entry["rotation"])))
    return 0


def parse_ffprobe_json(payload: dict[str, Any]) -> tuple[int, int, float, float, int]:
    """Extract (width, height, duration_sec, fps, frame_count) from ffprobe JSON."""
    streams = payload.get("streams")
    video_stream: dict[str, Any] | None = None
    if isinstance(streams, list):
        for stream in streams:
            if isinstance(stream, dict) and stream.get("codec_type") == "video":
                video_stream = stream
                break
    if video_stream is None:
        raise ValueError("No video stream found in media file.")

    width = int(video_stream.get("width") or 0)
    height = int(video_stream.get("height") or 0)
    rotation = abs(_extract_rotation_deg(video_stream)) % 360
    if rotation in (90, 270):
        width, height = height, width

    fps = _parse_fraction(video_stream.get("avg_frame_rate"))
    if fps <= 0.0:
        fps = _parse_fraction(video_stream.get("r_frame_rate"))

    duration_sec = 0.0
    fmt = payload.get("format") if isinstance(payload.get("format"), dict) else {}
    for candidate in (video_stream.get("duration"), fmt.get("duration")):
        if candidate is None:
            continue
        with contextlib.suppress(TypeError, ValueError):
            parsed = float(candidate)
            if parsed > 0.0:
                duration_sec = parsed
                break

    frame_count = 0
    raw_frames = video_stream.get("nb_frames")
    if raw_frames is not None:
        with contextlib.suppress(TypeError, ValueError):
            parsed_frames = int(raw_frames)
            if parsed_frames > 0:
                frame_count = parsed_frames
    if frame_count <= 0 and duration_sec > 0.0 and fps > 0.0:
        frame_count = max(1, int(round(duration_sec * fps)))

    return width, height, round(duration_sec, 3), round(fps, 3), frame_count


def parse_ffmpeg_stderr(stderr_text: str) -> tuple[int, int, float, float, int]:
    """Extract (width, height, duration_sec, fps, frame_count) from `ffmpeg -i` stderr."""
    duration_sec = 0.0
    dur_match = _DURATION_RE.search(stderr_text)
    if dur_match:
        hours = int(dur_match.group(1))
        minutes = int(dur_match.group(2))
        seconds = float(dur_match.group(3))
        duration_sec = hours * 3600.0 + minutes * 60.0 + seconds

    stream_match = _VIDEO_STREAM_RE.search(stderr_text)
    if not stream_match:
        raise ValueError("No video stream found in media file.")
    line = stream_match.group(0)

    res_match = _RESOLUTION_RE.search(line)
    if not res_match:
        raise ValueError("Could not parse video resolution.")
    width = int(res_match.group(1))
    height = int(res_match.group(2))

    fps = 0.0
    fps_match = _FPS_RE.search(line)
    if fps_match:
        with contextlib.suppress(ValueError):
            fps = float(fps_match.group(1))

    frame_count = max(1, int(round(duration_sec * fps))) if duration_sec > 0 and fps > 0 else 0
    return width, height, round(duration_sec, 3), round(fps, 3), frame_count


def compute_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def probe_video_file(video_path: Path) -> VideoProbeInfo:
    ffmpeg_exe, ffprobe_exe, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        raise RuntimeError(
            "FFmpeg is not available. Install FFmpeg or repair backend dependencies "
            "to import video clips."
        )

    sha256 = compute_sha256(video_path)
    if ffprobe_exe:
        proc = subprocess.run(
            [
                ffprobe_exe,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(video_path),
            ],
            timeout=20,
            **_subprocess_kwargs(),
        )
        if proc.returncode != 0:
            detail = proc.stderr.strip() or f"ffprobe exited with code {proc.returncode}"
            raise ValueError(f"Failed to probe video: {detail}")
        payload = json.loads(proc.stdout)
        width, height, duration_sec, fps, frame_count = parse_ffprobe_json(payload)
    else:
        proc = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-i", str(video_path)],
            timeout=20,
            **_subprocess_kwargs(),
        )
        width, height, duration_sec, fps, frame_count = parse_ffmpeg_stderr(proc.stderr)

    if width <= 0 or height <= 0 or duration_sec < 0.0:
        raise ValueError("Invalid video dimensions or duration.")

    return VideoProbeInfo(
        width=width,
        height=height,
        duration_sec=duration_sec,
        fps=fps,
        frame_count=frame_count,
        sha256=sha256,
    )


def _convert_image_to_webp(src_img: Path, dst_webp: Path, *, quality: int) -> bool:
    tmp_webp = dst_webp.with_name(f".{dst_webp.stem}.{uuid.uuid4().hex[:8]}.tmp.webp")
    try:
        with Image.open(src_img) as img:
            rgb = img.convert("RGB") if img.mode not in ("RGB", "RGBA") else img
            rgb.save(tmp_webp, format="WEBP", quality=quality, method=4)
        tmp_webp.replace(dst_webp)
        return True
    except Exception:
        tmp_webp.unlink(missing_ok=True)
        return False


def _run_ffmpeg_frame_extract(
    ffmpeg_exe: str,
    *,
    video_path: Path,
    tmp_jpg: Path,
    vf: str,
    quality: int,
    seek_sec: float | None = None,
) -> bool:
    try:
        resolved_video = video_path.resolve(strict=True)
    except OSError:
        return False
    if not resolved_video.is_file():
        return False

    resolved_tmp = tmp_jpg.resolve()
    if seek_sec is not None and seek_sec > 0.0:
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                f"{seek_sec:.3f}",
                "-i",
                str(resolved_video),
                "-frames:v",
                "1",
                "-vf",
                vf,
                "-q:v",
                str(quality),
                str(resolved_tmp),
            ],
            shell=False,
            timeout=30,
            **_subprocess_kwargs(),
        )
    else:
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(resolved_video),
                "-frames:v",
                "1",
                "-vf",
                vf,
                "-q:v",
                str(quality),
                str(resolved_tmp),
            ],
            shell=False,
            timeout=30,
            **_subprocess_kwargs(),
        )
    return proc.returncode == 0 and resolved_tmp.is_file() and resolved_tmp.stat().st_size > 0


def generate_video_poster(
    video_path: Path,
    thumb_path: Path,
    duration_sec: float | None = None,
) -> bool:
    """Extract a representative poster frame as WebP (via temp JPEG + Pillow)."""
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        return False

    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_jpg = thumb_path.with_name(f".{thumb_path.stem}.{uuid.uuid4().hex[:8]}.tmp.jpg")
    seek = min(1.0, duration_sec * 0.1) if duration_sec and duration_sec > 0.2 else 0.0
    vf = f"scale='min({POSTER_MAX_WIDTH},iw)':-2"

    try:
        ok = _run_ffmpeg_frame_extract(
            ffmpeg_exe,
            video_path=video_path,
            tmp_jpg=tmp_jpg,
            vf=vf,
            quality=3,
            seek_sec=seek if seek > 0.0 else None,
        )
        if not ok and seek > 0.0:
            tmp_jpg.unlink(missing_ok=True)
            ok = _run_ffmpeg_frame_extract(
                ffmpeg_exe,
                video_path=video_path,
                tmp_jpg=tmp_jpg,
                vf=vf,
                quality=3,
            )
        if not ok:
            return False
        return _convert_image_to_webp(tmp_jpg, thumb_path, quality=80)
    except Exception:
        return False
    finally:
        tmp_jpg.unlink(missing_ok=True)


def generate_video_sprite(
    video_path: Path,
    sprite_path: Path,
    duration_sec: float | None = None,
) -> bool:
    """Generate a 10x1 horizontal hover-scrubbing sprite sheet as WebP."""
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    if not ffmpeg_exe:
        return False

    sprite_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_jpg = sprite_path.with_name(f".{sprite_path.stem}.{uuid.uuid4().hex[:8]}.tmp.jpg")
    dur = max(duration_sec or 1.0, 0.2)
    sample_fps = SPRITE_FRAME_COUNT / dur
    vf = (
        f"fps={sample_fps:.4f},"
        f"scale={SPRITE_TILE_WIDTH}:{SPRITE_TILE_HEIGHT}:force_original_aspect_ratio=increase,"
        f"crop={SPRITE_TILE_WIDTH}:{SPRITE_TILE_HEIGHT},"
        f"tile={SPRITE_FRAME_COUNT}x1"
    )

    try:
        ok = _run_ffmpeg_frame_extract(
            ffmpeg_exe,
            video_path=video_path,
            tmp_jpg=tmp_jpg,
            vf=vf,
            quality=4,
        )
        if not ok:
            return False
        return _convert_image_to_webp(tmp_jpg, sprite_path, quality=75)
    except Exception:
        return False
    finally:
        tmp_jpg.unlink(missing_ok=True)


def _generate_video_previews_task(
    video_path: Path,
    thumb_path: Path,
    sprite_path: Path,
    duration_sec: float | None,
) -> None:
    if not thumb_path.is_file():
        generate_video_poster(video_path, thumb_path, duration_sec)
    if not sprite_path.is_file():
        generate_video_sprite(video_path, sprite_path, duration_sec)


def schedule_video_previews(
    video_path: Path,
    thumb_path: Path,
    sprite_path: Path,
    duration_sec: float | None = None,
) -> None:
    with contextlib.suppress(RuntimeError):
        _VIDEO_MEDIA_EXECUTOR.submit(
            _generate_video_previews_task, video_path, thumb_path, sprite_path, duration_sec
        )


def shutdown_video_media_executor() -> None:
    _VIDEO_MEDIA_EXECUTOR.shutdown(wait=False, cancel_futures=True)
