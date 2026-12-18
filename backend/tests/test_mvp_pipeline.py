from __future__ import annotations

import io
import tarfile
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.ai_toolkit import parse_training_log_line


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _make_image(path: Path, size: tuple[int, int], color: tuple[int, int, int]) -> None:
    img = Image.new("RGB", size, color=color)
    img.save(path)


def test_health_and_system_info(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    sys_info = client.get("/api/system/info")
    assert sys_info.status_code == 200
    body = sys_info.json()
    assert body["cpu"]["logical_cores"] >= 1
    assert body["memory"]["total_mb"] > 0
    assert body["recommended_vram_tier"] in {"cpu", "8gb", "12gb", "16gb", "24gb_plus"}


def test_dataset_studio_full_workflow(client: TestClient, tmp_path: Path) -> None:
    # 1. Create dataset
    res = client.post(
        "/api/datasets",
        json={"name": "Portrait MVP", "trigger_word": "ohwx", "target_resolution": 1024},
    )
    assert res.status_code == 201
    ds_id = res.json()["id"]

    # 2. Prepare local folder with 2 images (1 square with sidecar txt, 1 ultrawide)
    src_dir = tmp_path / "photos"
    src_dir.mkdir()
    _make_image(src_dir / "portrait_01.png", (1024, 1024), (180, 120, 90))
    (src_dir / "portrait_01.txt").write_text("studio portrait, dramatic light", encoding="utf-8")
    _make_image(src_dir / "wide_02.jpg", (2000, 800), (40, 80, 140))

    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    assert imp.json()["imported_count"] == 2

    items = client.get(f"/api/datasets/{ds_id}/items").json()
    assert len(items) == 2

    # 3. Verify WebP thumbnail generation & serving
    first_id = items[0]["id"]
    thumb_res = client.get(f"/api/datasets/{ds_id}/items/{first_id}/thumb")
    assert thumb_res.status_code == 200
    assert thumb_res.headers["content-type"] == "image/webp"

    # 4. Batch trigger word prepend & find/replace
    tw_res = client.post(
        f"/api/datasets/{ds_id}/batch/trigger-word",
        json={"action": "prepend", "trigger_word": "ohwx"},
    )
    assert tw_res.status_code == 200
    assert tw_res.json()["updated_count"] == 2

    rep_res = client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": "dramatic light", "replace": "soft studio light"},
    )
    assert rep_res.status_code == 200
    assert rep_res.json()["updated_count"] == 1

    # 5. Tag frequency dictionary
    tags = client.get(f"/api/datasets/{ds_id}/tags").json()
    assert any(t["tag"] == "ohwx" and t["count"] == 2 for t in tags)

    # 6. Crop override & aspect ratio buckets
    wide_item = next(it for it in items if it["filename"] == "wide_02.jpg")
    crop_res = client.patch(
        f"/api/datasets/{ds_id}/items/{wide_item['id']}",
        json={"crop": {"x": 0.25, "y": 0.0, "width": 0.4, "height": 1.0, "aspect_label": "1:1"}},
    )
    assert crop_res.status_code == 200
    assert crop_res.json()["crop"]["aspect_label"] == "1:1"
    assert crop_res.json()["crop_loss_pct"] == 0.0

    buckets = client.get(f"/api/datasets/{ds_id}/buckets").json()
    assert buckets["total_items"] == 2
    assert len(buckets["buckets"]) >= 1

    # 7. Isolated autotag worker (heuristic mode)
    auto_res = client.post(
        f"/api/datasets/{ds_id}/autotag/start",
        json={"model": "heuristic", "overwrite_existing": True, "trigger_word": "ohwx"},
    )
    assert auto_res.status_code == 200

    for _ in range(40):
        st = client.get(f"/api/datasets/{ds_id}/autotag/status").json()
        if st["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)
    assert st["status"] == "completed"
    assert st["processed"] == 2


def test_training_yaml_log_parser_and_dry_run(client: TestClient, tmp_path: Path) -> None:
    parsed = parse_training_log_line(
        "125/1000 [01:32<10:45, 1.35it/s, lr: 1.0e-04 loss: 4.123e-01]"
    )
    assert parsed is not None
    assert parsed["step"] == 125
    assert parsed["total_steps"] == 1000
    assert parsed["loss"] == pytest.approx(0.4123)
    assert parsed["steps_per_sec"] == pytest.approx(1.35)

    presets = client.get("/api/training/presets")
    assert presets.status_code == 200
    assert len(presets.json()["presets"]) == 4
    model_ids = {m["id"] for m in presets.json()["models"]}
    assert {"flux-dev", "flux-schnell", "sdxl", "sd35-large"}.issubset(model_ids)

    # Create dataset & upload 1 photo
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Train DS", "trigger_word": "sks", "target_resolution": 1024},
    ).json()["id"]

    img_path = tmp_path / "sample.png"
    _make_image(img_path, (800, 600), (100, 140, 200))
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", ("sample.png", fh, "image/png"))],
        )
    assert up.status_code == 200
    assert up.json()["imported_count"] == 1
    item_id = up.json()["items"][0]["id"]
    cap_res = client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "sks, studio portrait"},
    )
    assert cap_res.status_code == 200

    # Preview generated ai-toolkit YAML
    cfg = {
        "dataset_id": ds_id,
        "name": "flux-mvp-test",
        "base_model": "flux-dev",
        "trigger_word": "sks",
        "lora_rank": 16,
        "lora_alpha": 16,
        "steps": 100,
        "learning_rate": 0.0001,
        "dry_run": True,
    }
    preview = client.post("/api/training/preview-yaml", json=cfg)
    assert preview.status_code == 200
    parsed_yaml = yaml.safe_load(preview.json()["yaml_content"])
    assert parsed_yaml["job"] == "extension"
    assert parsed_yaml["config"]["process"][0]["network"]["linear"] == 16
    assert parsed_yaml["config"]["process"][0]["model"]["is_flux"] is True

    # Start dry-run job and wait for completion + sample + safetensors artifact
    started = client.post("/api/training/jobs", json=cfg)
    assert started.status_code == 201
    job_id = started.json()["id"]

    final_job = started.json()
    for _ in range(80):
        final_job = client.get(f"/api/training/jobs/{job_id}").json()
        if final_job["status"] in ("completed", "failed"):
            break
        time.sleep(0.15)

    assert final_job["status"] == "completed"
    assert len(final_job["metrics"]) > 0
    assert len(final_job["samples"]) >= 1
    assert final_job["has_artifact"] is True

    export_res = client.get(f"/api/training/jobs/{job_id}/export")
    assert export_res.status_code == 200
    assert len(export_res.content) > 8


def test_archive_upload_and_unified_import_paths(client: TestClient, tmp_path: Path) -> None:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Archives DS", "trigger_word": "ohwx", "target_resolution": 1024},
    ).json()["id"]

    # 1. Build a .zip containing nested image + sidecar .txt + macOS junk
    zip_buf = io.BytesIO()
    img_bytes = io.BytesIO()
    Image.new("RGB", (512, 512), color=(20, 120, 220)).save(img_bytes, format="PNG")
    with zipfile.ZipFile(zip_buf, "w") as zf:
        zf.writestr("nested/photo_zip.png", img_bytes.getvalue())
        zf.writestr("nested/photo_zip.txt", "zipped studio photo")
        zf.writestr("__MACOSX/._photo_zip.png", b"junk")
        zf.writestr("readme.md", "ignored text")
    zip_buf.seek(0)

    up_zip = client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("batch.zip", zip_buf.getvalue(), "application/zip"))],
    )
    assert up_zip.status_code == 200
    assert up_zip.json()["imported_count"] == 1
    assert up_zip.json()["items"][0]["filename"] == "photo_zip.png"
    assert up_zip.json()["items"][0]["caption"] == "zipped studio photo"

    # 2. Build a .tar.gz with an image + sidecar .txt
    tar_path = tmp_path / "photos.tar.gz"
    tar_img = tmp_path / "photo_tar.jpg"
    _make_image(tar_img, (640, 480), (90, 200, 110))
    tar_txt = tmp_path / "photo_tar.txt"
    tar_txt.write_text("tarball landscape", encoding="utf-8")
    with tarfile.open(tar_path, "w:gz") as tf:
        tf.add(tar_img, arcname="inner/photo_tar.jpg")
        tf.add(tar_txt, arcname="inner/photo_tar.txt")

    up_tar = client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("photos.tar.gz", tar_path.read_bytes(), "application/gzip"))],
    )
    assert up_tar.status_code == 200
    assert up_tar.json()["imported_count"] == 1
    assert up_tar.json()["items"][0]["caption"] == "tarball landscape"

    # 3. Unified import-paths with mix of folder, single file, and zip archive
    mixed_dir = tmp_path / "mixed_folder"
    mixed_dir.mkdir()
    _make_image(mixed_dir / "folder_img.png", (512, 512), (200, 50, 50))
    single_img = tmp_path / "single.png"
    _make_image(single_img, (512, 512), (50, 50, 200))
    (tmp_path / "single.txt").write_text("single caption", encoding="utf-8")
    disk_zip = tmp_path / "disk_pack.zip"
    disk_zip.write_bytes(zip_buf.getvalue())

    imp = client.post(
        f"/api/datasets/{ds_id}/import-paths",
        json={"paths": [str(mixed_dir), str(single_img), str(disk_zip)], "recursive": True},
    )
    assert imp.status_code == 200
    body = imp.json()
    assert body["imported_count"] == 3
    captions = {it["filename"]: it["caption"] for it in body["items"]}
    assert captions["single.png"] == "single caption"
    assert captions["photo_zip.png"] == "zipped studio photo"


def test_app_settings_and_hf_env(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.system.settings import build_hf_env

    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("HUGGING_FACE_HUB_TOKEN", raising=False)

    # Defaults
    res = client.get("/api/system/settings")
    assert res.status_code == 200
    body = res.json()
    assert body["hf_token_configured"] is False
    assert body["hf_token_source"] == "none"
    assert body["hf_token_preview"] is None
    assert body["hf_offline_first"] is True
    assert body["hf_disable_hub_kernels"] is True

    # Reject malformed token on PATCH
    bad_patch = client.patch("/api/system/settings", json={"hf_token": "not-a-valid-token"})
    assert bad_patch.status_code == 422

    # Format validation via /validate-hf-token
    bad_fmt = client.post(
        "/api/system/settings/validate-hf-token",
        json={"hf_token": "hf_bad"},
    )
    assert bad_fmt.status_code == 200
    assert bad_fmt.json()["valid"] is False
    assert bad_fmt.json()["status"] == "invalid_format"

    # Online validation via /validate-hf-token (mocked whoami-v2)
    import io
    import urllib.error
    import urllib.request

    class _FakeResp:
        def __init__(self, payload: bytes) -> None:
            self._payload = payload

        def read(self) -> bytes:
            return self._payload

        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        lambda *_a, **_kw: _FakeResp(b'{"name":"octocat","auth":{"type":"access_token"}}'),
    )
    ok_val = client.post(
        "/api/system/settings/validate-hf-token",
        json={"hf_token": "hf_secret_1234567890abcd"},
    )
    assert ok_val.status_code == 200
    assert ok_val.json()["valid"] is True
    assert ok_val.json()["status"] == "valid"
    assert ok_val.json()["username"] == "octocat"

    def _raise_401(*_a: object, **_kw: object) -> object:
        raise urllib.error.HTTPError(
            "https://huggingface.co/api/whoami-v2", 401, "Unauthorized", {}, io.BytesIO(b"")
        )

    monkeypatch.setattr(urllib.request, "urlopen", _raise_401)
    unauth_val = client.post(
        "/api/system/settings/validate-hf-token",
        json={"hf_token": "hf_secret_1234567890abcd"},
    )
    assert unauth_val.status_code == 200
    assert unauth_val.json()["valid"] is False
    assert unauth_val.json()["status"] == "unauthorized"

    # Save token + toggle flags
    upd = client.patch(
        "/api/system/settings",
        json={
            "hf_token": "hf_secret_1234567890abcd",
            "hf_offline_first": False,
            "hf_disable_hub_kernels": True,
        },
    )
    assert upd.status_code == 200
    upd_body = upd.json()
    assert upd_body["hf_token_configured"] is True
    assert upd_body["hf_token_source"] == "settings"
    assert upd_body["hf_token_preview"] == "hf_s…abcd"
    assert "secret" not in (upd_body["hf_token_preview"] or "")
    assert upd_body["hf_offline_first"] is False
    assert upd_body["hf_disable_hub_kernels"] is True

    # Reveal saved token on explicit request
    revealed = client.get("/api/system/settings/hf-token")
    assert revealed.status_code == 200
    assert revealed.json() == {
        "hf_token": "hf_secret_1234567890abcd",
        "hf_token_source": "settings",
    }

    env = build_hf_env({})
    assert env["HF_TOKEN"] == "hf_secret_1234567890abcd"
    assert env["HUGGING_FACE_HUB_TOKEN"] == "hf_secret_1234567890abcd"
    assert env["USE_HUB_KERNELS"] == "0"
    assert env["HF_HUB_DISABLE_TELEMETRY"] == "1"

    # Clear token & enable hub kernels
    cleared = client.patch(
        "/api/system/settings",
        json={"clear_hf_token": True, "hf_disable_hub_kernels": False},
    )
    assert cleared.status_code == 200
    assert cleared.json()["hf_token_configured"] is False
    assert cleared.json()["hf_disable_hub_kernels"] is False

    env2 = build_hf_env({})
    assert "HF_TOKEN" not in env2
    assert "USE_HUB_KERNELS" not in env2


def test_autotag_worker_cache_first_and_error_formatting() -> None:
    from backend.workers.autotag_worker import _format_worker_error, _from_pretrained_cached

    # 429 rate-limit error formatting (must scrub IP & request ID)
    raw_429 = RuntimeError(
        "(Request ID: Root=1-6b1decbf-0cbdd19650f0a90e15c1fb31) 429 Too Many Requests: "
        "you have reached your 'api' rate limit. Retry after 223 seconds "
        "(0/500 requests remaining in current 300s window). "
        "Url: https://huggingface.co/api/kernels/kernels-community/rotary/refs. "
        "We had to rate limit your IP (79.112.105.127)."
    )
    formatted = _format_worker_error(raw_429)
    assert "429" in formatted
    assert "223s" in formatted
    assert "HF_TOKEN" in formatted
    assert "79.112.105.127" not in formatted
    assert "Request ID" not in formatted

    # Cache-first loader: cache hit avoids network call
    calls: list[bool] = []

    class _HitLoader:
        @staticmethod
        def from_pretrained(model_id: str, **kwargs: object) -> str:
            calls.append(bool(kwargs.get("local_files_only", False)))
            return f"loaded:{model_id}"

    assert (
        _from_pretrained_cached(_HitLoader, "Qwen/Test", offline_first=True) == "loaded:Qwen/Test"
    )
    assert calls == [True]

    # Cache-first loader: cache miss falls back to network
    miss_calls: list[bool] = []

    class _MissThenHitLoader:
        @staticmethod
        def from_pretrained(model_id: str, **kwargs: object) -> str:
            local_only = bool(kwargs.get("local_files_only", False))
            miss_calls.append(local_only)
            if local_only:
                raise OSError("not in local cache")
            return f"downloaded:{model_id}"

    assert (
        _from_pretrained_cached(_MissThenHitLoader, "Qwen/Test", offline_first=True)
        == "downloaded:Qwen/Test"
    )
    assert miss_calls == [True, False]


def test_item_detail_and_image_transforms(client: TestClient, tmp_path: Path) -> None:
    ds_res = client.post(
        "/api/datasets",
        json={"name": "Transform Test", "trigger_word": "", "target_resolution": 1024},
    )
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    src_dir = tmp_path / "imgs"
    src_dir.mkdir()
    _make_image(src_dir / "rect.png", (800, 400), (120, 60, 200))

    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    item_id = imp.json()["items"][0]["id"]

    # Direct single-item GET
    detail = client.get(f"/api/datasets/{ds_id}/items/{item_id}")
    assert detail.status_code == 200
    assert detail.json()["width"] == 800
    assert detail.json()["height"] == 400

    # Rotate 90 CW swaps dimensions
    rot = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/transform",
        json={"operation": "rotate_cw"},
    )
    assert rot.status_code == 200
    assert rot.json()["width"] == 400
    assert rot.json()["height"] == 800

    # Flip horizontal keeps dimensions
    flip = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/transform",
        json={"operation": "flip_horizontal"},
    )
    assert flip.status_code == 200
    assert flip.json()["width"] == 400
    assert flip.json()["height"] == 800

    # Apply permanent crop (half width, half height -> 200x400)
    cropped = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/transform",
        json={
            "operation": "apply_crop",
            "crop": {"x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "aspect_label": "1:2"},
        },
    )
    assert cropped.status_code == 200
    assert cropped.json()["width"] == 200
    assert cropped.json()["height"] == 400
    assert cropped.json()["crop"] is None
