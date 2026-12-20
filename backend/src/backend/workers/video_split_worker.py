"""Isolated CLI worker for FFmpeg scene-cut detection and clip splitting.

Runs as a separate subprocess spawned by FastAPI and emits JSON Lines over stdout.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

try:
    from backend.dataset.video_ops import (
        compute_scene_segments,
        detect_scene_cuts,
        trim_video_file,
    )
    from backend.workers._common import emit
except ImportError:
    _SRC_ROOT = Path(__file__).resolve().parents[2]
    if str(_SRC_ROOT) not in sys.path:
        sys.path.insert(0, str(_SRC_ROOT))
    from backend.dataset.video_ops import (
        compute_scene_segments,
        detect_scene_cuts,
        trim_video_file,
    )
    from backend.workers._common import emit

_SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _safe_stem(name: str) -> str:
    cleaned = _SAFE_STEM_RE.sub("_", Path(name).stem).strip("._-")
    return cleaned[:48] if cleaned else "clip"


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio FFmpeg scene split worker")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = manifest.get("items", [])
    output_dir = Path(str(manifest["output_dir"])).resolve()
    threshold = float(manifest.get("threshold", 0.3))
    min_clip_sec = float(manifest.get("min_clip_sec", 1.5))
    raw_max = manifest.get("max_clip_sec")
    max_clip_sec = float(raw_max) if raw_max is not None else None
    ffmpeg_exe = manifest.get("ffmpeg_exe") or None

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No clips to split."})
        return 0

    output_dir.mkdir(parents=True, exist_ok=True)
    total = len(items)
    split_clips = 0
    scenes_created = 0

    try:
        for idx, item in enumerate(items, start=1):
            item_id = str(item["id"])
            filename = str(item.get("filename") or item_id)
            source = Path(str(item["source_path"])).resolve(strict=True)
            start_sec = float(item.get("start_sec", 0.0))
            end_sec = float(item.get("end_sec", 0.0))

            emit(
                {
                    "type": "status",
                    "message": f"Detecting scenes in {filename} ({idx}/{total})...",
                }
            )
            cuts = detect_scene_cuts(
                source,
                threshold=threshold,
                start_sec=start_sec,
                end_sec=end_sec,
                ffmpeg_exe_override=ffmpeg_exe,
            )
            segments = compute_scene_segments(
                start_sec,
                end_sec,
                cuts,
                min_clip_sec=min_clip_sec,
                max_clip_sec=max_clip_sec,
            )

            created_paths: list[str] = []
            if len(segments) > 1:
                stem = _safe_stem(filename)
                suffix = source.suffix.lower() or ".mp4"
                for seg_idx, (seg_start, seg_end) in enumerate(segments, start=1):
                    emit(
                        {
                            "type": "status",
                            "message": (
                                f"Exporting scene {seg_idx}/{len(segments)} "
                                f"from {filename} ({idx}/{total})..."
                            ),
                        }
                    )
                    out_path = output_dir / f"{stem}_{item_id[:6]}_s{seg_idx:03d}{suffix}"
                    trim_video_file(
                        source,
                        out_path,
                        seg_start,
                        seg_end,
                        ffmpeg_exe_override=ffmpeg_exe,
                    )
                    created_paths.append(str(out_path))
                split_clips += 1
                scenes_created += len(created_paths)

            emit(
                {
                    "type": "item",
                    "item_id": item_id,
                    "created_paths": created_paths,
                    "processed": idx,
                    "total": total,
                }
            )

        emit(
            {
                "type": "done",
                "processed": total,
                "total": total,
                "message": (
                    f"Split {split_clips}/{total} clip(s) into {scenes_created} scene clip(s)."
                ),
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": f"Scene split failed: {exc}"})
        return 1


if __name__ == "__main__":
    sys.exit(main())
