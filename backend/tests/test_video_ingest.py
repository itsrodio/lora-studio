from __future__ import annotations

import io
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.dataset.video_media import (
    SPRITE_FRAME_COUNT,
    SPRITE_TILE_HEIGHT,
    SPRITE_TILE_WIDTH,
    generate_video_poster,
    generate_video_sprite,
    parse_ffmpeg_stderr,
    parse_ffprobe_json,
    resolve_ffmpeg_binaries,
)
from backend.db import get_conn, init_db
from backend.system.profiler import invalidate_environment_cache


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "lora_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(data_dir))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    invalidate_environment_cache()
    return data_dir


def _create_synthetic_mp4(dest: Path) -> None:
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    assert ffmpeg_exe is not None, "FFmpeg must be available (system or bundled imageio-ffmpeg)"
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
                "testsrc=duration=1.5:size=320x180:rate=24",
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


def test_parse_ffprobe_json_handles_fractional_fps_and_rotation() -> None:
    payload = {
        "streams": [
            {
                "codec_type": "video",
                "width": 1920,
                "height": 1080,
                "avg_frame_rate": "24000/1001",
                "duration": "4.204",
                "side_data_list": [{"rotation": -90}],
            }
        ],
        "format": {"duration": "4.204"},
    }
    width, height, duration, fps, frames = parse_ffprobe_json(payload)
    assert (width, height) == (1080, 1920)
    assert duration == pytest.approx(4.204, abs=0.01)
    assert fps == pytest.approx(23.976, abs=0.01)
    assert frames == 101


def test_parse_ffmpeg_stderr_extracts_metadata() -> None:
    stderr = (
        "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'sample.mp4':\n"
        "  Duration: 00:00:04.20, start: 0.000000, bitrate: 1500 kb/s\n"
        "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), "
        "yuv420p, 1280x720 [SAR 1:1 DAR 16:9], 24 fps, 24 tbr, 12288 tbn\n"
    )
    width, height, duration, fps, frames = parse_ffmpeg_stderr(stderr)
    assert (width, height) == (1280, 720)
    assert duration == pytest.approx(4.2, abs=0.01)
    assert fps == pytest.approx(24.0, abs=0.01)
    assert frames == 101


def test_legacy_dataset_items_migrate_video_columns(isolated_env: Path) -> None:
    db_path = isolated_env / "lora_studio.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE dataset_items (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                source_path TEXT NOT NULL,
                filename TEXT NOT NULL,
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                aspect_ratio REAL NOT NULL,
                bucket_label TEXT NOT NULL DEFAULT '',
                caption TEXT NOT NULL DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                crop_json TEXT,
                thumb_path TEXT,
                status TEXT NOT NULL DEFAULT 'ready',
                file_size INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()
    finally:
        conn.close()

    init_db()

    with get_conn() as conn:
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(dataset_items)").fetchall()}
    for expected in (
        "media_type",
        "duration_sec",
        "fps",
        "frame_count",
        "trim_start_sec",
        "trim_end_sec",
        "sprite_path",
    ):
        assert expected in cols


def test_video_ingest_streaming_sprite_guards_and_cleanup(
    isolated_env: Path,
    tmp_path: Path,
) -> None:
    init_db()
    client = TestClient(create_app())

    sys_info = client.get("/api/system/info")
    assert sys_info.status_code == 200
    assert sys_info.json()["environment"]["ffmpeg_available"] is True

    clip_path = tmp_path / "sample_clip.mp4"
    _create_synthetic_mp4(clip_path)
    clip_bytes = clip_path.read_bytes()

    img_buf = io.BytesIO()
    Image.new("RGB", (64, 64), (10, 120, 200)).save(img_buf, format="PNG")
    img_bytes = img_buf.getvalue()

    video_proj = client.post(
        "/api/datasets",
        json={
            "name": "Video LoRA Test",
            "trigger_word": "vtok",
            "target_resolution": 720,
            "modality": "video",
        },
    )
    assert video_proj.status_code == 201
    vid_ds_id = video_proj.json()["id"]

    image_proj = client.post(
        "/api/datasets",
        json={"name": "Image LoRA Test", "trigger_word": "itok", "modality": "image"},
    )
    assert image_proj.status_code == 201
    img_ds_id = image_proj.json()["id"]

    # Modality guards: reject image in video project and video in image project
    r_wrong_img = client.post(
        f"/api/datasets/{vid_ds_id}/upload",
        files=[("files", ("photo.png", img_bytes, "image/png"))],
    )
    assert r_wrong_img.status_code == 200
    assert r_wrong_img.json()["imported_count"] == 0
    assert any("Video LoRA" in err for err in r_wrong_img.json()["errors"])

    r_wrong_vid = client.post(
        f"/api/datasets/{img_ds_id}/upload",
        files=[("files", ("clip.mp4", clip_bytes, "video/mp4"))],
    )
    assert r_wrong_vid.status_code == 200
    assert r_wrong_vid.json()["imported_count"] == 0
    assert any("Video LoRA" in err for err in r_wrong_vid.json()["errors"])

    # Valid video + sidecar caption upload
    r_upload = client.post(
        f"/api/datasets/{vid_ds_id}/upload",
        files=[
            ("files", ("sample_clip.mp4", clip_bytes, "video/mp4")),
            ("files", ("sample_clip.txt", b"vtok, smooth camera pan", "text/plain")),
        ],
    )
    assert r_upload.status_code == 200
    body = r_upload.json()
    assert body["imported_count"] == 1
    item = body["items"][0]
    item_id = item["id"]

    assert item["media_type"] == "video"
    assert item["width"] == 320
    assert item["height"] == 180
    assert item["duration_sec"] > 1.0
    assert item["fps"] == pytest.approx(24.0, abs=0.5)
    assert item["frame_count"] >= 30
    assert item["caption"] == "vtok, smooth camera pan"
    assert item["status"] == "tagged"
    assert item["sprite_url"] == f"/api/datasets/{vid_ds_id}/items/{item_id}/sprite"
    assert item["media_url"] == f"/api/datasets/{vid_ds_id}/items/{item_id}/media"

    # Poster thumbnail returns WebP
    r_thumb = client.get(item["thumb_url"])
    assert r_thumb.status_code == 200
    assert r_thumb.headers["content-type"].startswith("image/webp")
    with Image.open(io.BytesIO(r_thumb.content)) as poster:
        assert poster.width > 0 and poster.height > 0

    # Hover-scrubbing sprite returns 10x1 WebP contact sheet
    r_sprite = client.get(item["sprite_url"])
    assert r_sprite.status_code == 200
    assert r_sprite.headers["content-type"].startswith("image/webp")
    with Image.open(io.BytesIO(r_sprite.content)) as sprite:
        assert sprite.width == SPRITE_TILE_WIDTH * SPRITE_FRAME_COUNT
        assert sprite.height == SPRITE_TILE_HEIGHT

    # HTTP Range streaming returns 206 Partial Content
    r_range = client.get(item["media_url"], headers={"Range": "bytes=0-1023"})
    assert r_range.status_code == 206
    assert r_range.headers.get("accept-ranges") == "bytes"
    assert r_range.headers.get("content-range", "").startswith("bytes 0-1023/")
    assert len(r_range.content) == 1024

    # Image transforms must be rejected on video clips
    r_transform = client.post(
        f"/api/datasets/{vid_ds_id}/items/{item_id}/transform",
        json={"operation": "rotate_cw"},
    )
    assert r_transform.status_code == 400

    # Quality scan must safely skip video clips without failing
    r_scan = client.post(f"/api/datasets/{vid_ds_id}/analyze")
    assert r_scan.status_code == 200
    assert r_scan.json()["skipped_count"] >= 1

    # Capture stored thumb/sprite paths and verify delete removes them
    with get_conn() as conn:
        row = conn.execute(
            "SELECT thumb_path, sprite_path FROM dataset_items WHERE id = ?",
            (item_id,),
        ).fetchone()
    assert row is not None
    thumb_path = Path(row["thumb_path"])
    sprite_path = Path(row["sprite_path"])
    assert thumb_path.is_file()
    assert sprite_path.is_file()

    r_del = client.post(f"/api/datasets/{vid_ds_id}/items/delete", json={"item_ids": [item_id]})
    assert r_del.status_code == 200
    assert not thumb_path.exists()
    assert not sprite_path.exists()


def test_video_preview_ffmpeg_uses_explicit_shell_false_and_resolved_paths(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    video_file = tmp_path / "-leading-dash.mp4"
    video_file.write_bytes(b"fake-video")
    thumb_path = tmp_path / "thumbs" / "poster.webp"
    sprite_path = tmp_path / "thumbs" / "sprite.webp"

    calls: list[tuple[list[str], dict[str, object]]] = []

    def fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        calls.append((cmd, kwargs))
        out_path = Path(cmd[-1])
        Image.new("RGB", (32, 32), color=(10, 20, 30)).save(out_path, format="JPEG")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(
        "backend.dataset.video_media.resolve_ffmpeg_binaries",
        lambda: ("/usr/bin/ffmpeg", None, "system"),
    )
    monkeypatch.setattr("backend.dataset.video_media.subprocess.run", fake_run)

    # Pass a relative path starting with '-' to ensure it is resolved before passing to ffmpeg -i
    monkeypatch.chdir(tmp_path)
    rel_video = Path("-leading-dash.mp4")

    assert generate_video_poster(rel_video, thumb_path, duration_sec=2.0) is True
    assert generate_video_sprite(rel_video, sprite_path, duration_sec=2.0) is True
    assert len(calls) == 2

    resolved_video_str = str(video_file.resolve())
    for cmd, kwargs in calls:
        assert kwargs.get("shell") is False
        assert cmd[0] == "/usr/bin/ffmpeg"
        input_idx = cmd.index("-i") + 1
        assert cmd[input_idx] == resolved_video_str
        assert not cmd[input_idx].startswith("-")


def test_video_preview_rejects_missing_video_without_spawning_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spawned = False

    def fail_if_called(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        nonlocal spawned
        spawned = True
        raise AssertionError("subprocess.run should not be called for missing video")

    monkeypatch.setattr(
        "backend.dataset.video_media.resolve_ffmpeg_binaries",
        lambda: ("/usr/bin/ffmpeg", None, "system"),
    )
    monkeypatch.setattr("backend.dataset.video_media.subprocess.run", fail_if_called)

    missing = tmp_path / "does-not-exist.mp4"
    assert generate_video_poster(missing, tmp_path / "poster.webp", duration_sec=1.0) is False
    assert generate_video_sprite(missing, tmp_path / "sprite.webp", duration_sec=1.0) is False
    assert spawned is False
