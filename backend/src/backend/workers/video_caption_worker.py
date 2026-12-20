"""Isolated CLI worker for multi-frame video captioning.

Runs as a separate subprocess spawned by FastAPI so GPU VRAM is completely
released back to the OS as soon as captioning finishes or is cancelled.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
from pathlib import Path
from typing import Any

try:
    from backend.workers._autotag_utils import _format_worker_error
    from backend.workers._common import emit
    from backend.workers._video_caption_vlm import (
        _run_video_florence2,
        _run_video_heuristic,
        _run_video_qwen25vl,
        _run_video_qwen25vl_mlx,
    )
except ImportError:
    _SRC_ROOT = Path(__file__).resolve().parents[2]
    if str(_SRC_ROOT) not in sys.path:
        sys.path.insert(0, str(_SRC_ROOT))
    from backend.workers._autotag_utils import _format_worker_error
    from backend.workers._common import emit
    from backend.workers._video_caption_vlm import (
        _run_video_florence2,
        _run_video_heuristic,
        _run_video_qwen25vl,
        _run_video_qwen25vl_mlx,
    )

os.environ.setdefault("USE_HUB_KERNELS", "0")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio isolated video captioner")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_name = str(manifest.get("model") or "heuristic")
    items: list[dict[str, Any]] = manifest.get("items", [])

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No clips to caption."})
        return 0

    try:
        if model_name == "heuristic":
            _run_video_heuristic(items, manifest)
        elif (
            model_name in ("qwen25vl3b", "qwen25vl")
            and str(manifest.get("quantization") or "4bit") == "4bit"
            and sys.platform == "darwin"
        ):
            if importlib.util.find_spec("mlx_vlm") is None:
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"4-bit '{model_name}' on Apple Silicon requires mlx-vlm in ml-venv. "
                            "Install/update ML Runtime or switch quantization to bf16."
                        ),
                    }
                )
                return 2
            default_repo = (
                "Qwen/Qwen2.5-VL-3B-Instruct"
                if model_name == "qwen25vl3b"
                else "Qwen/Qwen2.5-VL-7B-Instruct"
            )
            _run_video_qwen25vl_mlx(items, manifest, default_model_id=default_repo)
        else:
            has_torch = importlib.util.find_spec("torch") is not None
            has_transformers = importlib.util.find_spec("transformers") is not None
            if not (has_torch and has_transformers):
                missing = [
                    pkg
                    for pkg, ok in (("torch", has_torch), ("transformers", has_transformers))
                    if not ok
                ]
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"Video VLM '{model_name}' requires {', '.join(missing)} in the "
                            "Python ML environment. Install PyTorch + transformers, or use "
                            "'heuristic' mode for quick offline testing."
                        ),
                    }
                )
                return 2

            if model_name == "florence2":
                _run_video_florence2(items, manifest)
            elif model_name == "qwen25vl3b":
                _run_video_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-3B-Instruct")
            elif model_name == "qwen25vl":
                _run_video_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-7B-Instruct")
            else:
                emit({"type": "error", "message": f"Unknown video caption model: {model_name}"})
                return 2

        emit(
            {
                "type": "done",
                "processed": len(items),
                "total": len(items),
                "message": f"Completed captioning {len(items)} video clip(s). VRAM released.",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": _format_worker_error(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
