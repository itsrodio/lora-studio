from __future__ import annotations

from pathlib import Path

from PIL import Image

from backend.dataset.autotag_manager import _format_tqdm_status
from backend.workers.autotag_worker import _heuristic_caption, _load_item_image


def test_format_tqdm_status_strips_ascii_bar() -> None:
    raw = "Loading weights:  16%|█▌        | 130/824 [00:03<00:12, 57.00it/s]"
    formatted = _format_tqdm_status(raw)
    assert formatted == "Loading weights: 16% (130/824 · ETA 00:12)"
    assert "|" not in formatted
    assert "█" not in formatted

    raw_no_eta = "Loading checkpoint shards: 100%|██████████| 2/2 [00:04<00:00, 2.01s/it]"
    assert _format_tqdm_status(raw_no_eta) == "Loading checkpoint shards: 100% (2/2 · ETA 00:00)"


def test_load_item_image_applies_saved_crop(tmp_path: Path) -> None:
    # Left half pure black (0, 0, 0), right half pure white (255, 255, 255)
    img = Image.new("RGB", (200, 100), (0, 0, 0))
    for x in range(100, 200):
        for y in range(100):
            img.putpixel((x, y), (255, 255, 255))
    img_path = tmp_path / "split_scene.png"
    img.save(img_path)

    full = _load_item_image({"id": "1", "source_path": str(img_path), "crop": None})
    assert full.size == (200, 100)

    right_crop = {
        "x": 0.5,
        "y": 0.0,
        "width": 0.5,
        "height": 1.0,
        "aspect_label": "1:1",
    }
    cropped_right = _load_item_image({"id": "1", "source_path": str(img_path), "crop": right_crop})
    assert cropped_right.size == (100, 100)
    assert cropped_right.getpixel((50, 50)) == (255, 255, 255)

    left_crop = {
        "x": 0.0,
        "y": 0.0,
        "width": 0.5,
        "height": 1.0,
        "aspect_label": "1:1",
    }
    caption_left = _heuristic_caption(
        {"id": "1", "source_path": str(img_path), "crop": left_crop}, "detailed"
    )
    caption_right = _heuristic_caption(
        {"id": "1", "source_path": str(img_path), "crop": right_crop}, "detailed"
    )

    assert "low-key dark lighting" in caption_left
    assert "bright high-key lighting" in caption_right
    assert "square composition" in caption_right
