from __future__ import annotations

import json
import os
import subprocess
import sys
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


def _run_worker_in_isolated_ml_env(
    worker_script: Path,
    manifest_path: Path,
) -> subprocess.CompletedProcess[str]:
    """Run a worker script with backend/src removed and uvicorn/fastapi/pydantic blocked."""
    backend_src = str(Path(__file__).resolve().parents[1] / "src")
    harness = f"""
import importlib.abc
import os
import runpy
import sys

backend_src = os.path.normcase(os.path.realpath({backend_src!r}))
worker_script = {str(worker_script)!r}
manifest_path = {str(manifest_path)!r}
worker_dir = os.path.dirname(os.path.realpath(worker_script))

sys.path[:] = [
    p for p in sys.path
    if os.path.normcase(os.path.realpath(p or os.getcwd())) != backend_src
]
sys.meta_path[:] = [
    f for f in sys.meta_path
    if getattr(f, "__name__", "") in ("BuiltinImporter", "FrozenImporter", "PathFinder")
]
sys.path.insert(0, worker_dir)

class _BlockBackendDeps(importlib.abc.MetaPathFinder):
    _blocked = ("uvicorn", "fastapi", "pydantic")

    def find_spec(self, fullname, path, target=None):
        if any(fullname == b or fullname.startswith(b + ".") for b in self._blocked):
            raise ModuleNotFoundError(f"No module named {{fullname!r}}", name=fullname)
        return None

sys.meta_path.insert(0, _BlockBackendDeps())
sys.argv = [worker_script, "--manifest", manifest_path]
runpy.run_path(worker_script, run_name="__main__")
"""
    env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV"):
        env.pop(key, None)
    return subprocess.run(
        [sys.executable, "-c", harness],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
        env=env,
    )


def _parse_jsonl_events(stdout: str) -> list[dict[str, object]]:
    events: list[dict[str, object]] = []
    for line in stdout.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        events.append(json.loads(stripped))
    return events


def test_video_workers_run_isolated_without_backend_or_uvicorn(tmp_path: Path) -> None:
    workers_dir = Path(__file__).resolve().parents[1] / "src" / "backend" / "workers"
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    assert ffmpeg_exe is not None, "FFmpeg must be available"

    clip = tmp_path / "walking_dog.mp4"
    _create_synthetic_mp4(clip, duration=2.0, fps=24)

    # 1. video_caption_worker.py (heuristic)
    cap_manifest = tmp_path / "cap_manifest.json"
    cap_manifest.write_text(
        json.dumps(
            {
                "job_id": "iso_cap",
                "dataset_id": "ds1",
                "model": "heuristic",
                "prompt_style": "motion_focus",
                "frame_count": 3,
                "sampling_strategy": "uniform",
                "trigger_word": "vtok",
                "ffmpeg_exe": ffmpeg_exe,
                "items": [
                    {
                        "id": "item1",
                        "filename": "walking_dog.mp4",
                        "source_path": str(clip),
                        "start_sec": 0.0,
                        "end_sec": 2.0,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    cap_proc = _run_worker_in_isolated_ml_env(workers_dir / "video_caption_worker.py", cap_manifest)
    assert cap_proc.returncode == 0, f"stdout={cap_proc.stdout}\nstderr={cap_proc.stderr}"
    cap_events = _parse_jsonl_events(cap_proc.stdout)
    assert any(ev.get("type") == "item" for ev in cap_events), cap_events
    assert any(ev.get("type") == "done" for ev in cap_events), cap_events

    # 2. video_fps_worker.py
    resampled = tmp_path / "resampled.mp4"
    fps_manifest = tmp_path / "fps_manifest.json"
    fps_manifest.write_text(
        json.dumps(
            {
                "job_id": "iso_fps",
                "dataset_id": "ds1",
                "target_fps": 16.0,
                "ffmpeg_exe": ffmpeg_exe,
                "items": [
                    {
                        "id": "item1",
                        "filename": "walking_dog.mp4",
                        "source_path": str(clip),
                        "target_path": str(resampled),
                        "start_sec": None,
                        "end_sec": None,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    fps_proc = _run_worker_in_isolated_ml_env(workers_dir / "video_fps_worker.py", fps_manifest)
    assert fps_proc.returncode == 0, f"stdout={fps_proc.stdout}\nstderr={fps_proc.stderr}"
    assert resampled.is_file() and resampled.stat().st_size > 0
    fps_events = _parse_jsonl_events(fps_proc.stdout)
    assert any(ev.get("type") == "done" for ev in fps_events), fps_events

    # 3. video_split_worker.py
    two_scene = tmp_path / "two_scenes.mp4"
    _create_two_scene_mp4(two_scene)
    split_dir = tmp_path / "splits"
    split_manifest = tmp_path / "split_manifest.json"
    split_manifest.write_text(
        json.dumps(
            {
                "job_id": "iso_split",
                "dataset_id": "ds1",
                "output_dir": str(split_dir),
                "threshold": 0.25,
                "min_clip_sec": 1.0,
                "max_clip_sec": 4.0,
                "ffmpeg_exe": ffmpeg_exe,
                "items": [
                    {
                        "id": "item1",
                        "filename": "two_scenes.mp4",
                        "source_path": str(two_scene),
                        "start_sec": 0.0,
                        "end_sec": 6.0,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    split_proc = _run_worker_in_isolated_ml_env(
        workers_dir / "video_split_worker.py", split_manifest
    )
    assert split_proc.returncode == 0, f"stdout={split_proc.stdout}\nstderr={split_proc.stderr}"
    split_events = _parse_jsonl_events(split_proc.stdout)
    assert any(ev.get("type") == "done" for ev in split_events), split_events
    assert len(list(split_dir.glob("*.mp4"))) >= 2
