from __future__ import annotations

import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.dataset.video_ops import compute_scene_segments
from backend.db import init_db
from backend.system.profiler import invalidate_environment_cache


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "lora_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(data_dir))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    invalidate_environment_cache()
    return data_dir


def _create_synthetic_mp4(
    dest: Path,
    *,
    duration: float = 2.0,
    fps: int = 24,
    size: str = "320x180",
    source_filter: str | None = None,
) -> None:
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    assert ffmpeg_exe is not None, "FFmpeg must be available"
    lavfi = source_filter or f"testsrc=duration={duration}:size={size}:rate={fps}"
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
                lavfi,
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


def _create_two_scene_mp4(dest: Path, *, size: str = "320x180", fps: int = 24) -> None:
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
                f"color=c=red:s={size}:d=3:r={fps}",
                "-f",
                "lavfi",
                "-i",
                f"color=c=blue:s={size}:d=3:r={fps}",
                "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0[v]",
                "-map",
                "[v]",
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
    raise AssertionError(f"Failed to generate two-scene synthetic mp4: {proc.stderr}")


def _create_project(
    client: TestClient,
    name: str,
    modality: str = "video",
    trigger_word: str = "vtok",
) -> str:
    res = client.post(
        "/api/datasets",
        json={
            "name": name,
            "trigger_word": trigger_word,
            "target_resolution": 720,
            "modality": modality,
        },
    )
    assert res.status_code == 201
    return str(res.json()["id"])


def _poll_until_done(client: TestClient, url: str, timeout_sec: float = 45.0) -> dict[str, object]:
    deadline = time.monotonic() + timeout_sec
    last: dict[str, object] = {}
    while time.monotonic() < deadline:
        res = client.get(url)
        assert res.status_code == 200
        last = res.json()
        if last.get("status") in ("completed", "failed", "cancelled"):
            return last
        time.sleep(0.2)
    raise AssertionError(f"Timed out waiting for worker at {url}: last={last}")


def test_compute_scene_segments_respects_min_and_max_duration() -> None:
    # Normal cut
    assert compute_scene_segments(0.0, 6.0, [3.0], min_clip_sec=1.5, max_clip_sec=8.0) == [
        (0.0, 3.0),
        (3.0, 6.0),
    ]
    # Short trailing remnant merges into previous segment
    assert compute_scene_segments(0.0, 5.4, [2.0, 4.8], min_clip_sec=1.5, max_clip_sec=8.0) == [
        (0.0, 2.0),
        (2.0, 5.4),
    ]
    # Too-short intermediate cut is ignored
    assert compute_scene_segments(0.0, 6.0, [0.8, 3.0], min_clip_sec=1.5, max_clip_sec=8.0) == [
        (0.0, 3.0),
        (3.0, 6.0),
    ]
    # Long continuous scene is subdivided into bounded equal chunks
    chunks = compute_scene_segments(0.0, 12.0, [], min_clip_sec=1.5, max_clip_sec=5.0)
    assert len(chunks) == 3
    assert chunks[0][0] == 0.0
    assert chunks[-1][1] == 12.0
    for start, end in chunks:
        assert 1.5 <= (end - start) <= 5.0


def test_video_scene_split_worker_end_to_end(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    with TestClient(create_app()) as client:
        vid_ds = _create_project(client, "Split Test", "video")
        img_ds = _create_project(client, "Image Guard", "image", "itok")

        # Image dataset rejected with 400
        bad = client.post(f"/api/datasets/{img_ds}/video-split/start", json={})
        assert bad.status_code == 400

        two_scene = tmp_path / "two_scenes.mp4"
        _create_two_scene_mp4(two_scene)
        up = client.post(
            f"/api/datasets/{vid_ds}/upload",
            files=[("files", ("two_scenes.mp4", two_scene.read_bytes(), "video/mp4"))],
        )
        assert up.status_code == 200
        src_id = up.json()["items"][0]["id"]

        start = client.post(
            f"/api/datasets/{vid_ds}/video-split/start",
            json={
                "threshold": 0.25,
                "min_clip_sec": 1.0,
                "max_clip_sec": 4.0,
                "only_long_clips": False,
                "source_action": "exclude",
            },
        )
        assert start.status_code == 200
        assert start.json()["status"] == "running"

        final = _poll_until_done(client, f"/api/datasets/{vid_ds}/video-split/status")
        assert final["status"] == "completed", final

        items = client.get(f"/api/datasets/{vid_ds}/items").json()
        by_id = {it["id"]: it for it in items}
        assert by_id[src_id]["status"] == "excluded"
        children = [it for it in items if it["id"] != src_id]
        assert len(children) >= 2
        for child in children:
            assert child["media_type"] == "video"
            assert child["duration_sec"] >= 1.0


def test_video_resample_fps_worker_and_revert(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    with TestClient(create_app()) as client:
        vid_ds = _create_project(client, "FPS Test", "video")
        clip = tmp_path / "fps_src.mp4"
        _create_synthetic_mp4(clip, duration=2.0, fps=24)

        up = client.post(
            f"/api/datasets/{vid_ds}/upload",
            files=[("files", ("fps_src.mp4", clip.read_bytes(), "video/mp4"))],
        )
        assert up.status_code == 200
        item_id = up.json()["items"][0]["id"]

        # Save non-destructive trim first
        patched = client.patch(
            f"/api/datasets/{vid_ds}/items/{item_id}",
            json={"trim_start_sec": 0.2, "trim_end_sec": 1.8},
        )
        assert patched.status_code == 200
        assert patched.json()["is_trimmed"] is True

        start = client.post(
            f"/api/datasets/{vid_ds}/video-fps/start",
            json={"target_fps": 16.0, "only_mismatched": True, "apply_trim": True},
        )
        assert start.status_code == 200
        final = _poll_until_done(client, f"/api/datasets/{vid_ds}/video-fps/status")
        assert final["status"] == "completed", final

        updated = client.get(f"/api/datasets/{vid_ds}/items/{item_id}").json()
        assert updated["fps"] == pytest.approx(16.0, abs=0.5)
        assert updated["duration_sec"] == pytest.approx(1.6, abs=0.25)
        assert updated["has_original_backup"] is True

        # Re-run with only_mismatched should complete immediately with 0 targets
        rerun = client.post(
            f"/api/datasets/{vid_ds}/video-fps/start",
            json={"target_fps": 16.0, "only_mismatched": True},
        )
        assert rerun.status_code == 200
        assert rerun.json()["status"] == "completed"
        assert rerun.json()["total"] == 0

        # Revert restores original 24 fps 2.0s clip
        reverted = client.post(f"/api/datasets/{vid_ds}/items/{item_id}/video/revert-original")
        assert reverted.status_code == 200
        rev = reverted.json()
        assert rev["fps"] == pytest.approx(24.0, abs=0.5)
        assert rev["duration_sec"] == pytest.approx(2.0, abs=0.2)
        assert rev["has_original_backup"] is False


def test_video_caption_worker_heuristic_and_overwrite(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    with TestClient(create_app()) as client:
        vid_ds = _create_project(client, "Caption Test", "video", trigger_word="vtok")
        clip = tmp_path / "walking_dog.mp4"
        _create_synthetic_mp4(clip, duration=2.0, fps=16)

        up = client.post(
            f"/api/datasets/{vid_ds}/upload",
            files=[("files", ("walking_dog.mp4", clip.read_bytes(), "video/mp4"))],
        )
        assert up.status_code == 200
        item_id = up.json()["items"][0]["id"]

        start = client.post(
            f"/api/datasets/{vid_ds}/video-caption/start",
            json={
                "model": "heuristic",
                "prompt_style": "motion_focus",
                "frame_count": 4,
                "trigger_word": "vtok",
            },
        )
        assert start.status_code == 200
        final = _poll_until_done(client, f"/api/datasets/{vid_ds}/video-caption/status")
        assert final["status"] == "completed", final

        updated = client.get(f"/api/datasets/{vid_ds}/items/{item_id}").json()
        assert updated["caption"].startswith("vtok, ")
        assert len(updated["caption"]) > 10

        # Re-run without overwrite completes immediately with 0 targets
        rerun = client.post(
            f"/api/datasets/{vid_ds}/video-caption/start",
            json={"model": "heuristic", "overwrite_existing": False},
        )
        assert rerun.status_code == 200
        assert rerun.json()["status"] == "completed"
        assert rerun.json()["total"] == 0


def test_video_workers_validation_and_dataset_cleanup(isolated_env: Path, tmp_path: Path) -> None:
    init_db()
    with TestClient(create_app()) as client:
        vid_ds = _create_project(client, "Cleanup Test", "video")
        img_ds = _create_project(client, "Image Test", "image", "itok")

        assert (
            client.post(
                f"/api/datasets/{img_ds}/video-fps/start", json={"target_fps": 16}
            ).status_code
            == 400
        )
        assert (
            client.post(
                f"/api/datasets/{img_ds}/video-caption/start", json={"model": "heuristic"}
            ).status_code
            == 400
        )
        assert (
            client.post(
                f"/api/datasets/{vid_ds}/video-split/start", json={"threshold": 0.99}
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/datasets/{vid_ds}/video-fps/start", json={"target_fps": 2}
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/datasets/{vid_ds}/video-split/start",
                json={"min_clip_sec": 6, "max_clip_sec": 3},
            ).status_code
            == 400
        )

        # Delete dataset cleans up cleanly
        deleted = client.delete(f"/api/datasets/{vid_ds}")
        assert deleted.status_code == 204
