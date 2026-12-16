"""Isolated CLI worker for VLM auto-captioning.

Runs as a separate subprocess spawned by FastAPI so GPU VRAM is completely
released back to the OS as soon as captioning finishes or is cancelled.
Communicates structured JSON Lines over stdout.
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
    from backend.workers._autotag_utils import (
        _format_worker_error,
        _heuristic_caption,
        _load_item_image,
        _run_heuristic,
    )
    from backend.workers._autotag_vlm import _run_florence2, _run_joycaption, _run_qwen25vl
    from backend.workers._common import emit, from_pretrained_cached
except ImportError:
    from _autotag_utils import (  # type: ignore[no-redef]
        _format_worker_error,
        _heuristic_caption,
        _load_item_image,
        _run_heuristic,
    )
    from _autotag_vlm import (  # type: ignore[no-redef]
        _run_florence2,
        _run_joycaption,
        _run_qwen25vl,
    )
    from _common import emit, from_pretrained_cached  # type: ignore[no-redef]

# Backward-compatible alias for unit tests
_from_pretrained_cached = from_pretrained_cached

# Prevent transformers>=5 from hitting HF /api/kernels/... unless explicitly enabled.
os.environ.setdefault("USE_HUB_KERNELS", "0")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def main() -> int:
    parser = argparse.ArgumentParser(description="LoRA Studio isolated VLM auto-tagger")
    parser.add_argument("--manifest", required=True, help="Path to JSON task manifest")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_name = manifest.get("model", "heuristic")
    items: list[dict[str, Any]] = manifest.get("items", [])

    if not items:
        emit({"type": "done", "processed": 0, "total": 0, "message": "No images to tag."})
        return 0

    try:
        if model_name == "heuristic":
            _run_heuristic(items, manifest)
        else:
            has_torch = importlib.util.find_spec("torch") is not None
            has_transformers = importlib.util.find_spec("transformers") is not None
            if not (has_torch and has_transformers):
                missing = []
                if not has_torch:
                    missing.append("torch")
                if not has_transformers:
                    missing.append("transformers")
                emit(
                    {
                        "type": "error",
                        "message": (
                            f"VLM model '{model_name}' requires {', '.join(missing)} in the "
                            "backend Python environment. Install PyTorch + transformers "
                            "(and bitsandbytes for 4-bit), or use 'heuristic' mode for quick "
                            "offline testing."
                        ),
                    }
                )
                return 2

            if model_name == "florence2":
                _run_florence2(items, manifest)
            elif model_name == "qwen25vl3b":
                _run_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-3B-Instruct")
            elif model_name == "qwen25vl":
                _run_qwen25vl(items, manifest, default_model_id="Qwen/Qwen2.5-VL-7B-Instruct")
            elif model_name == "joycaption":
                _run_joycaption(items, manifest)
            else:
                emit({"type": "error", "message": f"Unknown model: {model_name}"})
                return 2

        emit(
            {
                "type": "done",
                "processed": len(items),
                "total": len(items),
                "message": f"Completed captioning {len(items)} image(s). VRAM released.",
            }
        )
        return 0
    except Exception as exc:
        emit({"type": "error", "message": _format_worker_error(exc)})
        return 1


__all__ = [
    "_format_worker_error",
    "_from_pretrained_cached",
    "_heuristic_caption",
    "_load_item_image",
    "main",
]

if __name__ == "__main__":
    sys.exit(main())
