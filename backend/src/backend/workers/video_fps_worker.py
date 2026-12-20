"""Isolated CLI worker for FFmpeg frame-rate resampling.

Runs as a separate subprocess spawned by FastAPI and emits JSON Lines over stdout.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

try:
    from backend.dataset.video_ops import resample_video_fps
    from backend.workers._common import emit
except ImportError:
    _SRC_ROOT = Path(__file__).resolve().parents[2]
    if str(_SRC_ROOT) not in sys.path:
        sys.path.insert(0, str(_SRC_ROOT))
    from backend.dataset.video_ops import resample_video_fps
    from backend.workers._common import emit


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio FFmpeg FPS resample worker")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = manifest.get("items", [])
    target_fps = float(manifest.get("target_fps", 16.0))
    ffmpeg_exe = manifest.get("ffmpeg_exe") or None

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No clips to resample."})
        return 0

    total = len(items)
    try:
        for idx, item in enumerate(items, start=1):
            item_id = str(item["id"])
            filename = str(item.get("filename") or item_id)
            source = Path(str(item["source_path"])).resolve(strict=True)
            target = Path(str(item["target_path"])).resolve()
            raw_start = item.get("start_sec")
            raw_end = item.get("end_sec")
            start_sec = float(raw_start) if raw_start is not None else None
            end_sec = float(raw_end) if raw_end is not None else None

            emit(
                {
                    "type": "status",
                    "message": (f"Resampling {filename} to {target_fps:g} fps ({idx}/{total})..."),
                }
            )
            resample_video_fps(
                source,
                target,
                target_fps=target_fps,
                start_sec=start_sec,
                end_sec=end_sec,
                ffmpeg_exe_override=ffmpeg_exe,
            )
            emit(
                {
                    "type": "item",
                    "item_id": item_id,
                    "processed": idx,
                    "total": total,
                }
            )

        emit(
            {
                "type": "done",
                "processed": total,
                "total": total,
                "message": f"Resampled {total} clip(s) to {target_fps:g} fps.",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": f"FPS resampling failed: {exc}"})
        return 1


if __name__ == "__main__":
    sys.exit(main())
