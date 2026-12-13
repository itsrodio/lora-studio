from __future__ import annotations

import io
import json
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _make_image(path: Path, size: tuple[int, int], color: tuple[int, int, int]) -> None:
    Image.new("RGB", size, color=color).save(path)


def test_dataset_export_zip_and_folder(client: TestClient, tmp_path: Path) -> None:
    res = client.post(
        "/api/datasets",
        json={"name": "Arina Portrait", "trigger_word": "arina_b", "target_resolution": 1024},
    )
    assert res.status_code == 201
    ds_id = res.json()["id"]

    src_dir = tmp_path / "src_photos"
    src_dir.mkdir()
    _make_image(src_dir / "shot_a.png", (800, 600), (200, 100, 80))
    (src_dir / "shot_a.txt").write_text("arina_b, studio portrait", encoding="utf-8")
    _make_image(src_dir / "shot_b.jpg", (1000, 1000), (50, 90, 160))
    (src_dir / "shot_b.txt").write_text("arina_b, outdoor candid", encoding="utf-8")

    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    items = client.get(f"/api/datasets/{ds_id}/items").json()
    by_name = {it["filename"]: it for it in items}

    # Save a 50% crop on shot_a and exclude shot_b
    crop_res = client.patch(
        f"/api/datasets/{ds_id}/items/{by_name['shot_a.png']['id']}",
        json={
            "crop": {"x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "aspect_label": "4:3"},
            "clear_crop": False,
        },
    )
    assert crop_res.status_code == 200

    excl_res = client.patch(
        f"/api/datasets/{ds_id}/items/{by_name['shot_b.jpg']['id']}",
        json={"status": "excluded", "clear_crop": False},
    )
    assert excl_res.status_code == 200

    # 1. Flat ZIP export: skips excluded, bakes crop, includes manifest by default
    zip_res = client.post(
        f"/api/datasets/{ds_id}/export/zip",
        json={"format": "flat", "image_format": "png", "apply_crops": True},
    )
    assert zip_res.status_code == 200
    assert zip_res.headers["content-type"] == "application/zip"
    assert "Arina_Portrait" in zip_res.headers["content-disposition"]
    assert "1img_flat_" in zip_res.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(zip_res.content)) as zf:
        names = set(zf.namelist())
        assert names == {"shot_a.png", "shot_a.txt", "lora_studio_manifest.json"}
        assert zf.read("shot_a.txt").decode("utf-8") == "arina_b, studio portrait"
        manifest = json.loads(zf.read("lora_studio_manifest.json").decode("utf-8"))
        assert manifest["dataset"]["name"] == "Arina Portrait"
        assert manifest["dataset"]["trigger_word"] == "arina_b"
        with Image.open(io.BytesIO(zf.read("shot_a.png"))) as exported_img:
            assert exported_img.size == (400, 300)

    # 2. Kohya_ss ZIP export including excluded + sequential naming (manifest disabled)
    kohya_res = client.post(
        f"/api/datasets/{ds_id}/export/zip",
        json={
            "format": "kohya",
            "image_format": "jpg",
            "apply_crops": False,
            "include_excluded": True,
            "rename_sequential": True,
            "include_manifest": False,
            "kohya_repeats": 12,
        },
    )
    assert kohya_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(kohya_res.content)) as zf:
        names = set(zf.namelist())
        assert names == {
            "12_arina_b/0001.jpg",
            "12_arina_b/0001.txt",
            "12_arina_b/0002.jpg",
            "12_arina_b/0002.txt",
        }

    # 3. HuggingFace folder export with metadata.jsonl
    out_dir = tmp_path / "hf_export"
    folder_res = client.post(
        f"/api/datasets/{ds_id}/export/folder",
        json={
            "format": "huggingface",
            "image_format": "original",
            "apply_crops": False,
            "include_excluded": True,
            "destination_path": str(out_dir),
        },
    )
    assert folder_res.status_code == 200
    body = folder_res.json()
    assert body["exported_count"] == 2
    assert body["format"] == "huggingface"
    assert (out_dir / "metadata.jsonl").is_file()
    lines = [
        json.loads(line)
        for line in (out_dir / "metadata.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    assert len(lines) == 2
    assert {row["file_name"] for row in lines} == {"shot_a.png", "shot_b.jpg"}
