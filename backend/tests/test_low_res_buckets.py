from __future__ import annotations

import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.app import create_app
from backend.dataset.buckets import bucket_low_res_threshold, get_buckets_for_resolution


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _make_image(path: Path, size: tuple[int, int], seed: int) -> None:
    img = Image.new("RGB", size, color=(30 + seed * 20, 40, 60))
    draw = ImageDraw.Draw(img)
    w, h = size
    for i in range(0, w, max(16, w // 12)):
        draw.line([(i, 0), (w - i, h)], fill=(230, 180 - seed * 20, 90), width=3)
    img.save(path)


def test_bucket_low_res_threshold_caps_at_bucket_short_side() -> None:
    buckets = {(b.width, b.height): b for b in get_buckets_for_resolution(1024)}
    assert bucket_low_res_threshold(buckets[(1536, 640)], 768) == 640
    assert bucket_low_res_threshold(buckets[(1024, 1024)], 768) == 768
    assert bucket_low_res_threshold(buckets[(1344, 768)], 768) == 768


def _setup_dataset(client: TestClient, tmp_path: Path) -> tuple[str, dict[str, dict]]:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Wide Buckets", "trigger_word": "obj", "target_resolution": 1024},
    ).json()["id"]
    src = tmp_path / "wide"
    src.mkdir()
    _make_image(src / "native_21x9.png", (1536, 640), seed=1)
    _make_image(src / "small_21x9.png", (1200, 500), seed=2)
    _make_image(src / "square.png", (1024, 1024), seed=3)
    _make_image(src / "tiny.png", (320, 240), seed=4)
    client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})
    items = client.get(f"/api/datasets/{ds_id}/items").json()
    return ds_id, {it["filename"]: it for it in items}


def test_native_wide_bucket_image_is_not_low_res(client: TestClient, tmp_path: Path) -> None:
    ds_id, by_name = _setup_dataset(client, tmp_path)

    assert by_name["native_21x9.png"]["is_low_res"] is False
    assert by_name["small_21x9.png"]["is_low_res"] is True
    assert by_name["square.png"]["is_low_res"] is False
    assert by_name["tiny.png"]["is_low_res"] is True

    analytics = client.get(f"/api/datasets/{ds_id}/analytics").json()
    assert analytics["resolution"]["low_res_count"] == 2


def test_upscale_low_res_skips_native_wide_bucket_image(client: TestClient, tmp_path: Path) -> None:
    ds_id, by_name = _setup_dataset(client, tmp_path)

    # The upscale modal always sends the dataset-wide threshold explicitly.
    start = client.post(
        f"/api/datasets/{ds_id}/upscale/start",
        json={"model": "lanczos", "scale": 2, "only_low_res": True, "min_short_side": 768},
    )
    assert start.status_code == 200
    for _ in range(60):
        st = client.get(f"/api/datasets/{ds_id}/upscale/status").json()
        if st["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)
    assert st["status"] == "completed"

    after = {it["filename"]: it for it in client.get(f"/api/datasets/{ds_id}/items").json()}
    assert (after["native_21x9.png"]["width"], after["native_21x9.png"]["height"]) == (1536, 640)
    assert after["native_21x9.png"]["has_original_backup"] is False
    assert (after["tiny.png"]["width"], after["tiny.png"]["height"]) == (640, 480)
    assert (after["small_21x9.png"]["width"], after["small_21x9.png"]["height"]) == (2400, 1000)


def test_upscale_custom_threshold_above_default_is_honored(
    client: TestClient, tmp_path: Path
) -> None:
    ds_id, by_name = _setup_dataset(client, tmp_path)

    start = client.post(
        f"/api/datasets/{ds_id}/upscale/start",
        json={
            "model": "lanczos",
            "scale": 2,
            "only_low_res": True,
            "min_short_side": 1200,
            "item_ids": [by_name["square.png"]["id"]],
        },
    )
    assert start.status_code == 200
    st = start.json()
    for _ in range(60):
        st = client.get(f"/api/datasets/{ds_id}/upscale/status").json()
        if st["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)
    assert st["status"] == "completed"
    assert st["total"] == 1
    assert st["processed"] == 1

    after = {it["filename"]: it for it in client.get(f"/api/datasets/{ds_id}/items").json()}
    assert (after["square.png"]["width"], after["square.png"]["height"]) == (2048, 2048)
