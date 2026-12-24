from __future__ import annotations

import io
import json
import tarfile
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.app import create_app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _make_textured_image(path: Path, size: tuple[int, int], seed: int = 0) -> None:
    img = Image.new("RGB", size, color=(30 + seed * 10, 40, 60))
    draw = ImageDraw.Draw(img)
    w, h = size
    # Draw high-contrast shapes so blur_score is crisp and dHash varies with seed
    for i in range(0, w, max(16, w // 12)):
        draw.line([(i, 0), (w - i, h)], fill=(230, 180 - seed * 20, 90), width=3)
    draw.rectangle(
        [int(w * 0.25), int(h * 0.2), int(w * 0.75), int(h * 0.8)],
        outline=(255, 255, 255),
        width=4,
    )
    img.save(path)


def test_export_naming_cyrillic_and_manifest_collection_roundtrip(
    client: TestClient, tmp_path: Path
) -> None:
    res = client.post(
        "/api/datasets",
        json={
            "name": "Арина Портрет",
            "description": "Studio portrait pack",
            "trigger_word": "arina_v1",
            "target_resolution": 1024,
        },
    )
    assert res.status_code == 201
    ds_id = res.json()["id"]

    src_dir = tmp_path / "photos"
    src_dir.mkdir()
    _make_textured_image(src_dir / "hero.png", (1600, 1200), seed=1)
    (src_dir / "hero.txt").write_text("arina_v1, studio portrait, upper body", encoding="utf-8")
    _make_textured_image(src_dir / "extra.png", (900, 900), seed=2)
    (src_dir / "extra.txt").write_text("arina_v1, full body outdoor", encoding="utf-8")

    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    items = client.get(f"/api/datasets/{ds_id}/items").json()
    by_name = {it["filename"]: it for it in items}

    # Add non-destructive crop and exclude second photo
    client.patch(
        f"/api/datasets/{ds_id}/items/{by_name['hero.png']['id']}",
        json={
            "crop": {"x": 0.1, "y": 0.1, "width": 0.8, "height": 0.8, "aspect_label": "4:3"},
            "clear_crop": False,
        },
    )
    client.patch(
        f"/api/datasets/{ds_id}/items/{by_name['extra.png']['id']}",
        json={"status": "excluded", "clear_crop": False},
    )

    # Export with max_resolution=1024, apply_crops=False (keeps crop in manifest)
    zip_res = client.post(
        f"/api/datasets/{ds_id}/export/zip",
        json={
            "format": "flat",
            "image_format": "png",
            "apply_crops": False,
            "include_excluded": True,
            "max_resolution": 1024,
            "include_manifest": True,
        },
        headers={"Origin": "http://localhost:5173"},
    )
    assert zip_res.status_code == 200
    cd = zip_res.headers["content-disposition"]
    assert "Arina_Portret_arina_v1_2img_flat_" in cd
    assert "content-disposition" in zip_res.headers.get("access-control-expose-headers", "").lower()

    # Verify downscale worked
    with (
        zipfile.ZipFile(io.BytesIO(zip_res.content)) as zf,
        Image.open(io.BytesIO(zf.read("hero.png"))) as img,
    ):
        assert max(img.size) == 1024

    # Direct 1-click Collection Import into Studio (no empty dataset created manually!)
    col_res = client.post(
        "/api/datasets/import-collection",
        files=[("files", ("Arina_Portret_2img.zip", zip_res.content, "application/zip"))],
    )
    assert col_res.status_code == 201
    col = col_res.json()
    assert col["from_manifest"] is True
    assert col["dataset"]["name"] == "Арина Портрет (2)"
    assert col["dataset"]["trigger_word"] == "arina_v1"
    assert col["dataset"]["description"] == "Studio portrait pack"
    assert col["import_result"]["imported_count"] == 2

    restored_items = client.get(f"/api/datasets/{col['dataset']['id']}/items").json()
    restored_by_name = {it["filename"]: it for it in restored_items}
    assert restored_by_name["hero.png"]["crop"] is not None
    assert restored_by_name["hero.png"]["crop"]["aspect_label"] == "4:3"
    assert restored_by_name["extra.png"]["status"] == "excluded"


def test_batch_regex_blacklist_undo_and_tag_modes(client: TestClient, tmp_path: Path) -> None:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Caption Tools", "trigger_word": "ohwx", "target_resolution": 1024},
    ).json()["id"]

    src = tmp_path / "caps"
    src.mkdir()
    _make_textured_image(src / "a.png", (1024, 1024), seed=1)
    (src / "a.txt").write_text(
        "In this image, a woman with blue eyes, cinematic lighting, 8k", encoding="utf-8"
    )
    _make_textured_image(src / "b.png", (1024, 1024), seed=2)
    (src / "b.txt").write_text(
        "This photo shows a woman with blue eyes standing outdoors, masterpiece", encoding="utf-8"
    )
    client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})

    # Tag frequency bigrams mode on prose captions
    bigrams = client.get(f"/api/datasets/{ds_id}/tags?mode=bigrams").json()
    bigram_map = {t["tag"]: t["count"] for t in bigrams}
    assert bigram_map.get("blue eyes") == 2

    # Dry-run blacklist clean
    dry = client.post(
        f"/api/datasets/{ds_id}/batch/clean",
        json={"use_default_blacklist": True, "custom_phrases": ["blue eyes"], "dry_run": True},
    ).json()
    assert dry["updated_count"] == 0
    assert dry["matched_count"] == 2
    assert len(dry["preview_samples"]) == 2

    # Apply blacklist clean
    applied = client.post(
        f"/api/datasets/{ds_id}/batch/clean",
        json={"use_default_blacklist": True, "custom_phrases": ["blue eyes"], "dry_run": False},
    ).json()
    assert applied["updated_count"] == 2
    assert applied["can_undo"] is True

    items = client.get(f"/api/datasets/{ds_id}/items").json()
    for it in items:
        assert "in this image" not in it["caption"].lower()
        assert "blue eyes" not in it["caption"].lower()
        assert "cinematic lighting" not in it["caption"].lower()

    # Undo batch cleanup
    undo = client.post(f"/api/datasets/{ds_id}/batch/undo").json()
    assert undo["updated_count"] == 2
    restored = client.get(f"/api/datasets/{ds_id}/items").json()
    assert any("blue eyes" in it["caption"].lower() for it in restored)

    # Regex replace + invalid regex rejection
    bad_rx = client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": "[unclosed", "replace": "", "use_regex": True},
    )
    assert bad_rx.status_code == 400

    good_rx = client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": r"\bblue\s+eyes\b", "replace": "", "use_regex": True},
    )
    assert good_rx.status_code == 200
    assert good_rx.json()["updated_count"] == 2


def test_duplicates_blur_analytics_and_safe_revert(client: TestClient, tmp_path: Path) -> None:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Quality Check", "trigger_word": "hero_x", "target_resolution": 1024},
    ).json()["id"]

    src = tmp_path / "qual"
    src.mkdir()
    # Two exact duplicates + one low-res blurry image
    _make_textured_image(src / "sharp_1.png", (1024, 1024), seed=1)
    _make_textured_image(src / "sharp_copy.png", (1024, 1024), seed=1)
    Image.new("RGB", (400, 400), color=(120, 120, 120)).save(src / "tiny_blur.png")

    client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})

    dups = client.get(f"/api/datasets/{ds_id}/duplicates?threshold=8").json()
    assert dups["total_groups"] == 1
    assert dups["groups"][0]["match_type"] == "exact"

    analytics = client.get(f"/api/datasets/{ds_id}/analytics").json()
    assert analytics["resolution"]["low_res_count"] == 1
    assert analytics["blurry_count"] >= 1
    assert analytics["duplicate_groups_count"] == 1
    warning_codes = {w["code"] for w in analytics["warnings"]}
    assert {"low_res", "blurry", "duplicates", "uncaptioned"}.issubset(warning_codes)

    # Transform external image -> original file on disk MUST remain untouched and revertible
    items = client.get(f"/api/datasets/{ds_id}/items").json()
    sharp_item = next(it for it in items if it["filename"] == "sharp_1.png")
    orig_bytes = (src / "sharp_1.png").read_bytes()

    rotated = client.post(
        f"/api/datasets/{ds_id}/items/{sharp_item['id']}/transform",
        json={"operation": "flip_horizontal"},
    ).json()
    assert rotated["has_original_backup"] is True
    assert (src / "sharp_1.png").read_bytes() == orig_bytes  # External original untouched!

    reverted = client.post(
        f"/api/datasets/{ds_id}/items/{sharp_item['id']}/transform",
        json={"operation": "revert_original"},
    ).json()
    assert reverted["has_original_backup"] is False


def test_autocrop_and_upscale_offline_workers(client: TestClient, tmp_path: Path) -> None:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Workers Test", "trigger_word": "obj", "target_resolution": 1024},
    ).json()["id"]

    src = tmp_path / "workers"
    src.mkdir()
    _make_textured_image(src / "small.png", (480, 320), seed=3)
    client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})

    # 1. Heuristic Smart Auto-Crop
    crop_start = client.post(
        f"/api/datasets/{ds_id}/autocrop/start",
        json={"model": "heuristic", "aspect": "1:1", "padding": 0.15, "overwrite_existing": True},
    )
    assert crop_start.status_code == 200
    for _ in range(40):
        st = client.get(f"/api/datasets/{ds_id}/autocrop/status").json()
        if st["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)
    assert st["status"] == "completed"

    items = client.get(f"/api/datasets/{ds_id}/items").json()
    assert items[0]["crop"] is not None
    assert items[0]["crop"]["aspect_label"] == "1:1"

    # 2. Lanczos Upscale for low-res photo
    up_start = client.post(
        f"/api/datasets/{ds_id}/upscale/start",
        json={"model": "lanczos", "scale": 2, "only_low_res": True},
    )
    assert up_start.status_code == 200
    for _ in range(40):
        st = client.get(f"/api/datasets/{ds_id}/upscale/status").json()
        if st["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)
    assert st["status"] == "completed"

    after_items = client.get(f"/api/datasets/{ds_id}/items").json()
    assert after_items[0]["width"] == 960
    assert after_items[0]["height"] == 640
    assert after_items[0]["has_original_backup"] is True
    # Crop frame preserved across upscale
    assert after_items[0]["crop"] is not None


def test_demo_dataset_archive_imports_manifest_metadata(client: TestClient) -> None:
    demo_zip = Path(__file__).resolve().parents[2] / "examples" / "lora_studio_demo_dataset.zip"
    assert demo_zip.is_file()

    with demo_zip.open("rb") as fh:
        res = client.post(
            "/api/datasets/import-collection",
            files=[("files", (demo_zip.name, fh, "application/zip"))],
        )

    assert res.status_code == 201
    body = res.json()
    assert body["from_manifest"] is True
    assert body["needs_metadata_setup"] is False
    assert body["inferred_source"] == "lora_studio_manifest"
    assert body["dataset"]["name"] == "LoRA Studio Demo Dataset"
    assert body["dataset"]["trigger_word"] == "demo_subject"
    assert body["dataset"]["target_resolution"] == 1024
    assert body["import_result"]["imported_count"] == 14


def test_update_dataset_collection_metadata_and_resolution(
    client: TestClient,
    tmp_path: Path,
) -> None:
    created = client.post(
        "/api/datasets",
        json={"name": "Original Collection", "trigger_word": "orig_tw", "target_resolution": 1024},
    )
    assert created.status_code == 201
    ds_id = created.json()["id"]

    src = tmp_path / "edit_ds"
    src.mkdir()
    _make_textured_image(src / "shot.png", (768, 768), seed=5)
    (src / "shot.txt").write_text("studio portrait without trigger", encoding="utf-8")
    imp = client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})
    assert imp.status_code == 200

    # Update name, trigger_word, target_resolution, and description
    updated_res = client.patch(
        f"/api/datasets/{ds_id}",
        json={
            "name": "Renamed Collection",
            "trigger_word": "sks_person",
            "target_resolution": 512,
            "description": "Updated collection metadata",
        },
    )
    assert updated_res.status_code == 200
    updated = updated_res.json()
    assert updated["name"] == "Renamed Collection"
    assert updated["trigger_word"] == "sks_person"
    assert updated["target_resolution"] == 512
    assert updated["description"] == "Updated collection metadata"

    fetched = client.get(f"/api/datasets/{ds_id}").json()
    assert fetched["name"] == "Renamed Collection"
    assert fetched["trigger_word"] == "sks_person"
    assert fetched["target_resolution"] == 512

    buckets = client.get(f"/api/datasets/{ds_id}/buckets").json()
    assert buckets["target_resolution"] == 512

    analytics = client.get(f"/api/datasets/{ds_id}/analytics").json()
    assert analytics["resolution"]["target_resolution"] == 512
    assert analytics["captions"]["missing_trigger_count"] == 1

    # Blank trigger_word is allowed for triggerless LoRAs and normalized to ""
    for blank_tw in ("", "   "):
        cleared_tw = client.patch(f"/api/datasets/{ds_id}", json={"trigger_word": blank_tw})
        assert cleared_tw.status_code == 200
        assert cleared_tw.json()["trigger_word"] == ""

    # Blank name is rejected with 422
    blank_res = client.patch(f"/api/datasets/{ds_id}", json={"name": "   "})
    assert blank_res.status_code == 422


def test_collection_import_without_manifest_flags_metadata_setup(
    client: TestClient,
    tmp_path: Path,
) -> None:
    img_path = tmp_path / "sample.png"
    _make_textured_image(img_path, (512, 512), seed=1)
    img_bytes = img_path.read_bytes()

    # 1. Plain ZIP without manifest -> needs_metadata_setup=True
    plain_zip = io.BytesIO()
    with zipfile.ZipFile(plain_zip, "w") as zf:
        zf.writestr("pack/img_01.png", img_bytes)
    res_zip = client.post(
        "/api/datasets/import-collection",
        files=[("files", ("plain_pack.zip", plain_zip.getvalue(), "application/zip"))],
    )
    assert res_zip.status_code == 201
    b_zip = res_zip.json()
    assert b_zip["from_manifest"] is False
    assert b_zip["needs_metadata_setup"] is True
    assert b_zip["dataset"]["trigger_word"] == ""

    # 2. Plain TAR.GZ without manifest -> needs_metadata_setup=True
    plain_tar = io.BytesIO()
    with tarfile.open(fileobj=plain_tar, mode="w:gz") as tf:
        info = tarfile.TarInfo("pack/img_01.png")
        info.size = len(img_bytes)
        tf.addfile(info, io.BytesIO(img_bytes))
    res_tar = client.post(
        "/api/datasets/import-collection",
        files=[("files", ("plain_pack.tar.gz", plain_tar.getvalue(), "application/gzip"))],
    )
    assert res_tar.status_code == 201
    b_tar = res_tar.json()
    assert b_tar["from_manifest"] is False
    assert b_tar["needs_metadata_setup"] is True

    # 3. Manifest with empty trigger_word -> needs_metadata_setup=True
    partial_zip = io.BytesIO()
    with zipfile.ZipFile(partial_zip, "w") as zf:
        zf.writestr("img_01.png", img_bytes)
        zf.writestr(
            "lora_studio_manifest.json",
            json.dumps(
                {
                    "app": "lora-studio",
                    "dataset": {
                        "name": "Partial Manifest",
                        "trigger_word": "",
                        "target_resolution": 1024,
                    },
                }
            ),
        )
    res_partial = client.post(
        "/api/datasets/import-collection",
        files=[("files", ("partial.zip", partial_zip.getvalue(), "application/zip"))],
    )
    assert res_partial.status_code == 201
    b_partial = res_partial.json()
    assert b_partial["from_manifest"] is True
    assert b_partial["needs_metadata_setup"] is True

    # 4. Complete manifest -> needs_metadata_setup=False
    full_zip = io.BytesIO()
    with zipfile.ZipFile(full_zip, "w") as zf:
        zf.writestr("img_01.png", img_bytes)
        zf.writestr(
            "lora_studio_manifest.json",
            json.dumps(
                {
                    "app": "lora-studio",
                    "dataset": {
                        "name": "Complete Manifest",
                        "trigger_word": "ohwx_style",
                        "target_resolution": 768,
                    },
                }
            ),
        )
    res_full = client.post(
        "/api/datasets/import-collection",
        files=[("files", ("full.zip", full_zip.getvalue(), "application/zip"))],
    )
    assert res_full.status_code == 201
    b_full = res_full.json()
    assert b_full["from_manifest"] is True
    assert b_full["needs_metadata_setup"] is False
    assert b_full["dataset"]["trigger_word"] == "ohwx_style"
    assert b_full["dataset"]["target_resolution"] == 768
