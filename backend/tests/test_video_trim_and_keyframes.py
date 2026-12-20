from __future__ import annotations

import io
import subprocess
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.dataset.service.video_edit import shutdown_keyframe_sessions
from backend.dataset.video_media import probe_video_file, resolve_ffmpeg_binaries
from backend.db import init_db
from backend.system.profiler import invalidate_environment_cache


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "lora_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(data_dir))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    invalidate_environment_cache()
    yield data_dir
    shutdown_keyframe_sessions()


def _create_synthetic_mp4(
    dest: Path,
    *,
    duration: float = 2.0,
    fps: int = 24,
    size: str = "320x180",
) -> None:
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    assert ffmpeg_exe is not None, "FFmpeg must be available"
    for codec in ("libx264", "mpeg4"):
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"testsrc=duration={duration}:size={size}:rate={fps}",
                "-c:v",
                codec,
                "-pix_fmt",
                "yuv420p",
                str(dest),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode == 0 and dest.is_file() and dest.stat().st_size > 0:
            return
    raise AssertionError(f"Failed to generate synthetic test mp4: {proc.stderr}")


def _create_project(
    client: TestClient,
    name: str,
    modality: str = "video",
    trigger_word: str = "vtok",
    target_resolution: int = 720,
) -> str:
    res = client.post(
        "/api/datasets",
        json={
            "name": name,
            "trigger_word": trigger_word,
            "target_resolution": target_resolution,
            "modality": modality,
        },
    )
    assert res.status_code == 201
    return str(res.json()["id"])


def test_video_non_destructive_trim_and_validation(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    client = TestClient(create_app())

    vid_ds = _create_project(client, "Trim Test", "video")
    img_ds = _create_project(client, "Image Guard", "image", "itok")

    clip = tmp_path / "trim_src.mp4"
    _create_synthetic_mp4(clip, duration=3.0, fps=24)
    up = client.post(
        f"/api/datasets/{vid_ds}/upload",
        files=[("files", ("trim_src.mp4", clip.read_bytes(), "video/mp4"))],
    )
    assert up.status_code == 200
    item = up.json()["items"][0]
    item_id = item["id"]
    assert item["is_trimmed"] is False
    assert item["effective_duration_sec"] == pytest.approx(3.0, abs=0.1)

    # Valid non-destructive trim
    patched = client.patch(
        f"/api/datasets/{vid_ds}/items/{item_id}",
        json={"trim_start_sec": 0.5, "trim_end_sec": 2.0},
    )
    assert patched.status_code == 200
    p = patched.json()
    assert p["is_trimmed"] is True
    assert p["trim_start_sec"] == pytest.approx(0.5, abs=0.01)
    assert p["trim_end_sec"] == pytest.approx(2.0, abs=0.01)
    assert p["effective_duration_sec"] == pytest.approx(1.5, abs=0.01)
    assert p["effective_frame_count"] == 36

    # Invalid ranges rejected with 400
    bad_inv = client.patch(
        f"/api/datasets/{vid_ds}/items/{item_id}",
        json={"trim_start_sec": 2.0, "trim_end_sec": 1.0},
    )
    assert bad_inv.status_code == 400

    bad_short = client.patch(
        f"/api/datasets/{vid_ds}/items/{item_id}",
        json={"trim_start_sec": 1.0, "trim_end_sec": 1.05},
    )
    assert bad_short.status_code == 400

    bad_oob = client.patch(
        f"/api/datasets/{vid_ds}/items/{item_id}",
        json={"trim_start_sec": 0.0, "trim_end_sec": 10.0},
    )
    assert bad_oob.status_code == 400

    # Reset trim restores full duration
    reset = client.patch(
        f"/api/datasets/{vid_ds}/items/{item_id}",
        json={"reset_trim": True},
    )
    assert reset.status_code == 200
    assert reset.json()["is_trimmed"] is False
    assert reset.json()["trim_start_sec"] == 0.0

    # Trim on image item is rejected
    img_buf = io.BytesIO()
    Image.new("RGB", (64, 64), (30, 80, 140)).save(img_buf, format="PNG")
    up_img = client.post(
        f"/api/datasets/{img_ds}/upload",
        files=[("files", ("a.png", img_buf.getvalue(), "image/png"))],
    )
    img_id = up_img.json()["items"][0]["id"]
    bad_img = client.patch(
        f"/api/datasets/{img_ds}/items/{img_id}",
        json={"trim_start_sec": 0.1, "trim_end_sec": 0.5},
    )
    assert bad_img.status_code == 400


def test_video_apply_trim_and_revert_original(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    client = TestClient(create_app())

    vid_ds = _create_project(client, "Destructive Trim", "video")
    clip = tmp_path / "full_clip.mp4"
    _create_synthetic_mp4(clip, duration=3.0, fps=24)
    up = client.post(
        f"/api/datasets/{vid_ds}/upload",
        files=[("files", ("full_clip.mp4", clip.read_bytes(), "video/mp4"))],
    )
    item = up.json()["items"][0]
    item_id = item["id"]
    orig_dur = item["duration_sec"]

    applied = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/video/apply-trim",
        json={"trim_start_sec": 0.5, "trim_end_sec": 1.8},
    )
    assert applied.status_code == 200
    after = applied.json()
    assert after["has_original_backup"] is True
    assert after["is_trimmed"] is False
    assert after["duration_sec"] == pytest.approx(1.3, abs=0.2)

    probed_after = probe_video_file(Path(after["source_path"]))
    assert probed_after.duration_sec == pytest.approx(1.3, abs=0.2)

    # Poster and sprite still resolve after destructive trim
    assert client.get(after["thumb_url"]).status_code == 200
    assert client.get(after["sprite_url"]).status_code == 200

    # Revert restores original clip duration and clears backup flag
    reverted = client.post(f"/api/datasets/{vid_ds}/items/{item_id}/video/revert-original")
    assert reverted.status_code == 200
    restored = reverted.json()
    assert restored["has_original_backup"] is False
    assert restored["duration_sec"] == pytest.approx(orig_dur, abs=0.1)


def test_keyframe_preview_commit_and_exports(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    client = TestClient(create_app())

    vid_ds = _create_project(client, "KF Video", "video")
    existing_img_ds = _create_project(client, "Existing Images", "image", "imgtok")

    clip = tmp_path / "kf_clip.mp4"
    _create_synthetic_mp4(clip, duration=2.5, fps=24)
    up = client.post(
        f"/api/datasets/{vid_ds}/upload",
        files=[
            ("files", ("kf_clip.mp4", clip.read_bytes(), "video/mp4")),
            ("files", ("kf_clip.txt", b"vtok, neon street walk", "text/plain")),
        ],
    )
    item_id = up.json()["items"][0]["id"]

    # Preview uniform keyframes
    prev_res = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/preview",
        json={"count": 4, "strategy": "uniform", "use_trim_range": False},
    )
    assert prev_res.status_code == 200
    prev = prev_res.json()
    session_id = prev["session_id"]
    assert len(prev["frames"]) == 4

    # Scene strategy also succeeds (backfills uniformly on synthetic video)
    scene_res = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/preview",
        json={"count": 3, "strategy": "scene", "use_trim_range": False},
    )
    assert scene_res.status_code == 200
    assert len(scene_res.json()["frames"]) == 3

    # Fetch preview PNG
    img_res = client.get(prev["frames"][0]["preview_url"])
    assert img_res.status_code == 200
    assert img_res.headers["content-type"].startswith("image/png")

    # Path traversal / invalid identifier guard on session_id
    bad_sid = client.get(f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/preview/bad%3Aid/1")
    assert bad_sid.status_code == 400
    dotdot_sid = client.get(f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/preview/%2e%2e/1")
    assert dotdot_sid.status_code in (400, 404)

    # Commit to new Image LoRA project with caption copy
    commit_new = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/commit-dataset",
        json={
            "session_id": session_id,
            "selected_indices": [1, 3],
            "new_dataset_name": "Extracted Frames",
            "trigger_word": "ftok",
            "target_resolution": 768,
            "copy_clip_caption": True,
        },
    )
    assert commit_new.status_code == 200
    c_new = commit_new.json()
    assert c_new["imported_count"] == 2
    assert c_new["dataset"]["modality"] == "image"
    new_ds_items = client.get(f"/api/datasets/{c_new['dataset']['id']}/items").json()
    assert len(new_ds_items) == 2
    assert new_ds_items[0]["caption"] == "vtok, neon street walk"

    # Commit to existing Image LoRA project
    commit_existing = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/commit-dataset",
        json={
            "session_id": session_id,
            "selected_indices": [2],
            "target_dataset_id": existing_img_ds,
        },
    )
    assert commit_existing.status_code == 200
    assert commit_existing.json()["imported_count"] == 1

    # Reject committing keyframes into a Video LoRA project
    bad_target = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/commit-dataset",
        json={"session_id": session_id, "target_dataset_id": vid_ds},
    )
    assert bad_target.status_code == 400

    # Export to local folder
    export_dir = tmp_path / "kf_out"
    exp_folder = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/export-folder",
        json={
            "session_id": session_id,
            "selected_indices": [1, 2, 4],
            "destination_path": str(export_dir),
        },
    )
    assert exp_folder.status_code == 200
    assert exp_folder.json()["exported_count"] == 3
    assert len(list(export_dir.glob("*.png"))) == 3

    # Export to ZIP archive
    exp_zip = client.post(
        f"/api/datasets/{vid_ds}/items/{item_id}/keyframes/export-zip",
        json={"session_id": session_id, "selected_indices": [1, 4], "filename": "my_frames"},
    )
    assert exp_zip.status_code == 200
    assert exp_zip.headers["content-type"].startswith("application/zip")
    with zipfile.ZipFile(io.BytesIO(exp_zip.content)) as zf:
        names = zf.namelist()
        assert len(names) == 2
        for name in names:
            assert name.endswith(".png")
            with Image.open(io.BytesIO(zf.read(name))) as frame:
                assert frame.width == 320 and frame.height == 180


def test_video_health_analytics_and_filters(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    client = TestClient(create_app())

    vid_ds = _create_project(client, "Health Video", "video", trigger_word="vtok")

    short_clip = tmp_path / "short.mp4"
    normal_clip = tmp_path / "normal.mp4"
    alt_fps_clip = tmp_path / "alt_fps.mp4"
    _create_synthetic_mp4(short_clip, duration=0.6, fps=24)
    _create_synthetic_mp4(normal_clip, duration=2.4, fps=24)
    _create_synthetic_mp4(alt_fps_clip, duration=2.0, fps=30)

    up = client.post(
        f"/api/datasets/{vid_ds}/upload",
        files=[
            ("files", ("short.mp4", short_clip.read_bytes(), "video/mp4")),
            ("files", ("normal.mp4", normal_clip.read_bytes(), "video/mp4")),
            ("files", ("normal.txt", b"vtok, walking steadily", "text/plain")),
            ("files", ("alt_fps.mp4", alt_fps_clip.read_bytes(), "video/mp4")),
        ],
    )
    assert up.status_code == 200
    by_name = {it["filename"]: it for it in up.json()["items"]}

    # Mark normal.mp4 as trimmed
    client.patch(
        f"/api/datasets/{vid_ds}/items/{by_name['normal.mp4']['id']}",
        json={"trim_start_sec": 0.2, "trim_end_sec": 2.0},
    )

    analytics_res = client.get(f"/api/datasets/{vid_ds}/analytics")
    assert analytics_res.status_code == 200
    analytics = analytics_res.json()
    assert analytics["modality"] == "video"
    assert analytics["video"] is not None
    vstats = analytics["video"]
    assert vstats["too_short_count"] == 1
    assert vstats["trimmed_count"] == 1
    assert vstats["dominant_fps"] == pytest.approx(24.0, abs=0.1)
    assert vstats["fps_mismatch_count"] == 1
    assert analytics["blurry_count"] == 0
    assert analytics["duplicate_groups_count"] == 0
    assert analytics["high_crop_loss_count"] == 0

    warning_codes = {w["code"] for w in analytics["warnings"]}
    assert "too_short" in warning_codes
    assert "fps_mismatch" in warning_codes
    assert "uncaptioned" in warning_codes
    assert "blurry" not in warning_codes
    assert "duplicates" not in warning_codes
    assert "high_crop_loss" not in warning_codes

    # Verify video filters & sorting
    r_short = client.get(f"/api/datasets/{vid_ds}/items?quality_filter=too_short").json()
    assert [it["filename"] for it in r_short] == ["short.mp4"]

    r_trimmed = client.get(f"/api/datasets/{vid_ds}/items?quality_filter=trimmed").json()
    assert [it["filename"] for it in r_trimmed] == ["normal.mp4"]

    r_fps = client.get(f"/api/datasets/{vid_ds}/items?quality_filter=fps_mismatch").json()
    assert [it["filename"] for it in r_fps] == ["alt_fps.mp4"]

    r_asc = client.get(f"/api/datasets/{vid_ds}/items?sort_by=duration_asc").json()
    assert r_asc[0]["filename"] == "short.mp4"

    r_desc = client.get(f"/api/datasets/{vid_ds}/items?sort_by=duration_desc").json()
    assert r_desc[0]["filename"] == "alt_fps.mp4"
