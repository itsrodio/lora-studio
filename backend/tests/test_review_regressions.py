"""Regression tests for pre-merge code review fixes (security, lifecycle, data integrity)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from backend.app import create_app
from backend.dataset.analysis import has_vlm_filler
from backend.dataset.archives import extract_archive, sanitize_relative_path
from backend.dataset.exporter import slugify_name
from backend.dataset.schemas import BatchTriggerWordRequest, CropBox, DatasetCreate


def _png_bytes(
    size: tuple[int, int] = (256, 256), color: tuple[int, int, int] = (80, 120, 200)
) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=color).save(buf, format="PNG")
    return buf.getvalue()


def test_sanitize_relative_path_blocks_traversal_and_windows_hazards() -> None:
    assert sanitize_relative_path("../escape.png") is None
    assert sanitize_relative_path("a/../../escape.png") is None
    assert sanitize_relative_path("C:drive_rel.png") is None
    assert sanitize_relative_path("photo.png:ads_stream") is None
    assert sanitize_relative_path("bad\x00name.png") is None
    assert sanitize_relative_path("CON.png") is None
    assert sanitize_relative_path("sub/NUL.txt") is None
    assert sanitize_relative_path("folder/valid_photo.png") == Path("folder/valid_photo.png")


def test_extract_archive_rejects_decompression_bomb_and_corrupt_zip(tmp_path: Path) -> None:
    bomb_zip = tmp_path / "bomb.zip"
    with zipfile.ZipFile(bomb_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("big.txt", b"A" * 4096)

    with pytest.raises(ValueError, match="size limits"):
        extract_archive(bomb_zip, tmp_path / "out_bomb", max_total_bytes=1024)

    corrupt_zip = tmp_path / "corrupt.zip"
    corrupt_zip.write_bytes(b"not a real zip file")
    with pytest.raises(ValueError, match="Corrupted or invalid ZIP"):
        extract_archive(corrupt_zip, tmp_path / "out_corrupt")


def test_schema_validation_cropbox_and_blank_strings() -> None:
    with pytest.raises(ValidationError):
        CropBox(x=0.8, y=0.0, width=0.5, height=0.5)
    with pytest.raises(ValidationError):
        CropBox(x=1.0, y=0.0, width=0.1, height=0.1)
    with pytest.raises(ValidationError):
        DatasetCreate(name="   ")
    with pytest.raises(ValidationError):
        BatchTriggerWordRequest(action="prepend", trigger_word="   ")


def test_vlm_filler_word_boundaries() -> None:
    assert has_vlm_filler("portrait in 4k resolution") is True
    assert has_vlm_filler("wearing 14k gold earrings") is False
    assert has_vlm_filler("24k necklace in sunlight") is False


def test_slugify_caps_cyrillic_length() -> None:
    long_cyr = "щ" * 100
    slug = slugify_name(long_cyr)
    assert len(slug) <= 64


def test_delete_dataset_removes_uploads_and_thumbs_from_disk(
    api_client: TestClient, tmp_path: Path
) -> None:
    ds = api_client.post("/api/datasets", json={"name": "Cleanup Test"}).json()
    ds_id = ds["id"]

    up = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("sample.png", _png_bytes(), "image/png"))],
    )
    assert up.status_code == 200
    item_id = up.json()["items"][0]["id"]

    # Force thumbnail creation
    thumb_resp = api_client.get(f"/api/datasets/{ds_id}/items/{item_id}/thumb")
    assert thumb_resp.status_code == 200

    uploads_dir = tmp_path / "data" / "uploads" / ds_id
    thumbs_dir = tmp_path / "data" / "thumbs" / ds_id
    assert uploads_dir.is_dir()
    assert thumbs_dir.is_dir()

    del_resp = api_client.delete(f"/api/datasets/{ds_id}")
    assert del_resp.status_code == 204
    assert not uploads_dir.exists()
    assert not thumbs_dir.exists()


def test_batch_find_replace_skips_non_matching_captions(api_client: TestClient) -> None:
    ds_id = api_client.post("/api/datasets", json={"name": "Replace Test"}).json()["id"]
    item = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("a.png", _png_bytes(), "image/png"))],
    ).json()["items"][0]

    # Caption intentionally has double spaces and trailing comma
    original_caption = "studio  portrait, "
    api_client.patch(
        f"/api/datasets/{ds_id}/items/{item['id']}",
        json={"caption": original_caption},
    )

    res = api_client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": "nonexistent_term", "replace": "replacement"},
    )
    assert res.status_code == 200
    assert res.json()["matched_count"] == 0
    assert res.json()["updated_count"] == 0

    refreshed = api_client.get(f"/api/datasets/{ds_id}/items/{item['id']}").json()
    assert refreshed["caption"] == original_caption


def test_trigger_word_word_boundaries(api_client: TestClient) -> None:
    ds_id = api_client.post("/api/datasets", json={"name": "Trigger Test"}).json()["id"]
    item = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("b.png", _png_bytes(), "image/png"))],
    ).json()["items"][0]

    api_client.patch(
        f"/api/datasets/{ds_id}/items/{item['id']}",
        json={"caption": "catering event with caterpillar"},
    )

    # Prepend "cat" should not be skipped just because caption starts with "catering"
    prep = api_client.post(
        f"/api/datasets/{ds_id}/batch/trigger-word",
        json={"action": "prepend", "trigger_word": "cat"},
    )
    assert prep.status_code == 200
    after_prep = api_client.get(f"/api/datasets/{ds_id}/items/{item['id']}").json()["caption"]
    assert after_prep == "cat, catering event with caterpillar"

    # Remove "cat" should only remove the standalone token, never corrupt "caterpillar"
    rem = api_client.post(
        f"/api/datasets/{ds_id}/batch/trigger-word",
        json={"action": "remove", "trigger_word": "cat"},
    )
    assert rem.status_code == 200
    after_rem = api_client.get(f"/api/datasets/{ds_id}/items/{item['id']}").json()["caption"]
    assert after_rem == "catering event with caterpillar"


def test_corrupt_archive_collection_import_returns_400(api_client: TestClient) -> None:
    resp = api_client.post(
        "/api/datasets/import-collection",
        files=[("files", ("broken.zip", b"not-a-zip", "application/zip"))],
    )
    assert resp.status_code == 400


def test_cors_blocks_untrusted_origin_and_allows_localhost(api_client: TestClient) -> None:
    evil = api_client.get("/api/health", headers={"Origin": "https://evil.example.com"})
    assert evil.status_code == 200
    assert "access-control-allow-origin" not in evil.headers

    local = api_client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert local.status_code == 200
    assert local.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_hf_token_endpoint_sets_no_store(api_client: TestClient) -> None:
    resp = api_client.get("/api/system/settings/hf-token")
    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store"


def test_serve_spa_blocks_sibling_prefix_traversal(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    dist_dir = tmp_path / "dist"
    sibling_dir = tmp_path / "dist_secret"
    dist_dir.mkdir()
    sibling_dir.mkdir()
    (dist_dir / "index.html").write_text("<html>index</html>", encoding="utf-8")
    (sibling_dir / "secret.txt").write_text("TOP_SECRET", encoding="utf-8")

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("LORA_STUDIO_DIST", str(dist_dir))
    app = create_app()
    with TestClient(app) as tc:
        resp = tc.get("/../dist_secret/secret.txt")
        assert resp.status_code == 200
        assert "TOP_SECRET" not in resp.text
        assert "<html>index</html>" in resp.text


def test_training_sample_blocks_glob_and_non_images(api_client: TestClient) -> None:
    ds_id = api_client.post("/api/datasets", json={"name": "Sample Guard"}).json()["id"]
    up = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("s.png", _png_bytes(), "image/png"))],
    )
    item_id = up.json()["items"][0]["id"]
    api_client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "sample portrait"},
    )
    job = api_client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "Guard Run",
            "base_model": "flux-dev",
            "steps": 20,
            "dry_run": True,
        },
    ).json()
    job_id = job["id"]

    assert api_client.get(f"/api/training/jobs/{job_id}/samples/config.yaml").status_code == 404
    assert api_client.get(f"/api/training/jobs/{job_id}/samples/*").status_code == 404

    # Cleanly stop dry run
    stop = api_client.post(f"/api/training/jobs/{job_id}/stop")
    assert stop.status_code == 200
