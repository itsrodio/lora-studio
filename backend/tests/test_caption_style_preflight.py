from __future__ import annotations

import subprocess
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.runners.ai_toolkit import training_manager
from backend.runners.diagnostics.caption_style import classify_caption_style


def _create_synthetic_mp4(dest: Path, *, color: str = "red", duration: float = 0.5) -> None:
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
                f"color=c={color}:s=320x180:r=16:d={duration}",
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
    raise AssertionError(f"Failed to create synthetic mp4: {proc.stderr}")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("HUGGING_FACE_HUB_TOKEN", raising=False)
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "home"))
    training_manager.clear_active_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    training_manager.clear_active_for_tests()


def _create_image_dataset(
    client: TestClient,
    tmp_path: Path,
    captions: list[str],
    *,
    trigger_word: str = "ohwx",
) -> str:
    ds_id = str(
        client.post(
            "/api/datasets",
            json={"name": "Caption Style DS", "trigger_word": trigger_word},
        ).json()["id"]
    )
    src_dir = tmp_path / f"imgs_{ds_id}"
    src_dir.mkdir(parents=True, exist_ok=True)
    for i, caption in enumerate(captions):
        Image.new("RGB", (512, 512), color=(30 + i * 20, 80, 140)).save(src_dir / f"img_{i}.png")
        (src_dir / f"img_{i}.txt").write_text(caption, encoding="utf-8")
    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    return ds_id


def _create_video_dataset(
    client: TestClient,
    tmp_path: Path,
    captions: list[str],
    *,
    trigger_word: str = "vtok",
) -> str:
    ds_id = str(
        client.post(
            "/api/datasets",
            json={
                "name": "Video Caption Style DS",
                "trigger_word": trigger_word,
                "modality": "video",
            },
        ).json()["id"]
    )
    colors = ("red", "green", "blue", "yellow", "purple")
    files = []
    for i, caption in enumerate(captions):
        clip = tmp_path / f"{ds_id}_clip_{i}.mp4"
        _create_synthetic_mp4(clip, color=colors[i % len(colors)])
        files.append(("files", (f"clip_{i}.mp4", clip.read_bytes(), "video/mp4")))
        files.append(("files", (f"clip_{i}.txt", caption.encode("utf-8"), "text/plain")))
    imp = client.post(f"/api/datasets/{ds_id}/upload", files=files)
    assert imp.status_code == 200
    items = client.get(f"/api/datasets/{ds_id}/items").json()
    assert len(items) == len(captions)
    return ds_id


def test_classify_caption_style_tags_prose_and_unknown() -> None:
    # WD14 space-separated, underscore, and Pony score tags
    assert classify_caption_style("1girl, solo, blue eyes, smiling, upper body, outdoors") == "tags"
    assert (
        classify_caption_style(
            "ohwx, 1girl, long_hair, blue_eyes, looking_at_viewer", trigger_word="ohwx"
        )
        == "tags"
    )
    assert (
        classify_caption_style("score_9, score_8_up, score_7_up, 1girl, solo, white background")
        == "tags"
    )
    assert (
        classify_caption_style(
            "short hair, glasses, denim jacket, sunset lighting, bokeh, ohwx",
            trigger_word="ohwx",
        )
        == "tags"
    )

    # VLM natural language prose & video motion captions
    assert (
        classify_caption_style(
            "A young woman stands near a window while warm afternoon sunlight "
            "falls across her face."
        )
        == "prose"
    )
    assert (
        classify_caption_style(
            "ohwx, a candid portrait of a man walking through a rainy neon street "
            "with shallow depth of field",
            trigger_word="ohwx",
        )
        == "prose"
    )
    assert (
        classify_caption_style(
            "vtok, the camera slowly tracks forward as the dancer spins across "
            "the sunlit wooden stage",
            trigger_word="vtok",
        )
        == "prose"
    )

    # Short or ambiguous captions
    assert classify_caption_style("ohwx, portrait photo 0", trigger_word="ohwx") == "unknown"
    assert classify_caption_style("studio portrait, warm light") == "unknown"
    assert (
        classify_caption_style("ohwx, soft lighting, 1girl, standing by the window in the morning")
        == "unknown"
    )


def test_preflight_warns_when_vlm_prose_paired_with_wd14_models(
    client: TestClient,
    tmp_path: Path,
) -> None:
    prose_captions = [
        "ohwx, A young woman wearing a wool coat stands on a foggy bridge at sunrise.",
        "ohwx, The subject smiles softly while looking toward the camera in natural window light.",
        "ohwx, A candid medium shot of a person walking across a quiet cobblestone street.",
        "ohwx, She holds a ceramic mug beside a wooden table during a rainy afternoon.",
    ]
    ds_id = _create_image_dataset(client, tmp_path, prose_captions)

    for wd14_model in ("pony-v6-xl", "illustrious-xl"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": ds_id,
                "name": f"check-{wd14_model}",
                "base_model": wd14_model,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["can_start"] is True
        check = next(c for c in body["checks"] if c["id"] == "caption_style")
        assert check["status"] == "warning"
        assert check["action"] == "open_dataset"
        assert check["action_label"] == "Open Prepare"
        assert "WD14" in check["detail"]

    for ok_model in ("flux-dev", "juggernaut-xl", "sdxl", "custom"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": ds_id,
                "name": f"ok-{ok_model}",
                "base_model": ok_model,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        assert not any(c["id"] == "caption_style" for c in res.json()["checks"]), ok_model


def test_preflight_warns_when_danbooru_tags_paired_with_vlm_models(
    client: TestClient,
    tmp_path: Path,
) -> None:
    tag_captions = [
        "ohwx, 1girl, solo, blue eyes, smiling, upper body, outdoors",
        "ohwx, 1girl, long hair, denim jacket, looking at viewer, sunset",
        "ohwx, 1girl, black hair, casual dress, sitting, cafe, bokeh",
        "ohwx, 1girl, short hair, scarf, winter, snow, depth of field",
    ]
    ds_id = _create_image_dataset(client, tmp_path, tag_captions)

    for vlm_model in ("flux-dev", "juggernaut-xl", "sd35-medium"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": ds_id,
                "name": f"check-{vlm_model}",
                "base_model": vlm_model,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["can_start"] is True
        check = next(c for c in body["checks"] if c["id"] == "caption_style")
        assert check["status"] == "warning"
        assert check["action"] == "open_dataset"
        assert check["action_label"] == "Open Prepare"
        assert "VLM" in check["detail"]

    for ok_model in ("pony-v6-xl", "illustrious-xl", "sdxl", "custom"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": ds_id,
                "name": f"ok-{ok_model}",
                "base_model": ok_model,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        assert not any(c["id"] == "caption_style" for c in res.json()["checks"]), ok_model


def test_preflight_skips_caption_style_warning_for_mixed_and_short_datasets(
    client: TestClient,
    tmp_path: Path,
) -> None:
    mixed_captions = [
        "ohwx, 1girl, solo, blue eyes, smiling, upper body, outdoors",
        "ohwx, 1girl, long hair, denim jacket, looking at viewer, sunset",
        "ohwx, A young woman stands near a window while warm sunlight falls across her face.",
        "ohwx, The subject smiles softly during a quiet afternoon walk in the park.",
    ]
    mixed_ds = _create_image_dataset(client, tmp_path, mixed_captions)
    for model_id in ("flux-dev", "pony-v6-xl"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": mixed_ds,
                "name": f"mixed-{model_id}",
                "base_model": model_id,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        assert not any(c["id"] == "caption_style" for c in res.json()["checks"])

    short_ds = _create_image_dataset(
        client,
        tmp_path,
        [f"ohwx, portrait photo {i}" for i in range(4)],
    )
    for model_id in ("flux-dev", "pony-v6-xl"):
        res = client.post(
            "/api/training/preflight",
            json={
                "dataset_id": short_ds,
                "name": f"short-{model_id}",
                "base_model": model_id,
                "dry_run": True,
            },
        )
        assert res.status_code == 200
        assert not any(c["id"] == "caption_style" for c in res.json()["checks"])


def test_preflight_video_caption_style_uses_video_vlm_hint(
    client: TestClient,
    tmp_path: Path,
) -> None:
    tag_ds = _create_video_dataset(
        client,
        tmp_path,
        [
            "vtok, 1girl, solo, walking, outdoors, camera pan, sunny",
            "vtok, 1girl, red dress, spinning, stage, spotlight, wide shot",
            "vtok, 1girl, smiling, looking at viewer, close up, bokeh",
        ],
    )
    warn_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": tag_ds,
            "name": "vid-tag-warn",
            "base_model": "wan21-1.3b",
            "dry_run": True,
        },
    )
    assert warn_res.status_code == 200
    assert warn_res.json()["can_start"] is True
    check = next(c for c in warn_res.json()["checks"] if c["id"] == "caption_style")
    assert check["status"] == "warning"
    assert "VLM Video Captioning" in check["detail"]
    assert "JoyCaption" not in check["detail"]

    prose_ds = _create_video_dataset(
        client,
        tmp_path,
        [
            "vtok, A smooth tracking shot follows the runner across the empty beach at dawn.",
            "vtok, The camera slowly pushes in as the dancer turns under warm stage lights.",
            "vtok, A handheld shot pans across a busy street while rain falls on the pavement.",
        ],
    )
    ok_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": prose_ds,
            "name": "vid-prose-ok",
            "base_model": "wan21-1.3b",
            "dry_run": True,
        },
    )
    assert ok_res.status_code == 200
    assert not any(c["id"] == "caption_style" for c in ok_res.json()["checks"])
