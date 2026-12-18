from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.system.capabilities.dataset_tools import _build_autocrop_models
from backend.workers._autocrop_geometry import _compute_crop_from_bbox, adjust_bbox_for_framing
from backend.workers._autocrop_yolo import (
    YOLO_AUTOCROP_REGISTRY,
    decode_yolo_predictions,
    letterbox_image,
    nms_boxes,
    select_primary_subject,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_yolo_registry_has_all_verified_models() -> None:
    expected = {"yolo_face", "yolo_person", "yolo_anime_face", "yolo_anime_person"}
    assert set(YOLO_AUTOCROP_REGISTRY) == expected
    for key, spec in YOLO_AUTOCROP_REGISTRY.items():
        assert "/" in spec.hf_repo
        assert spec.filename.endswith(".onnx")
        assert spec.bbox_kind in ("face", "person"), key


def test_letterbox_image_preserves_aspect_and_pads_with_gray() -> None:
    img = Image.new("RGB", (1280, 640), (200, 100, 50))
    canvas, scale, pad_x, pad_y = letterbox_image(img, target_size=640)
    assert canvas.size == (640, 640)
    assert scale == pytest.approx(0.5)
    assert pad_x == 0.0
    assert pad_y == 160.0
    # Top padding strip is gray (114, 114, 114); center pixel is original color
    assert canvas.getpixel((320, 10)) == (114, 114, 114)
    assert canvas.getpixel((320, 320)) == (200, 100, 50)


def test_decode_yolo_predictions_handles_both_orientations_and_nms() -> None:
    # Original image 1280x640 -> letterboxed to 640x640 with scale=0.5, pad_x=0, pad_y=160.
    # Box at original (200, 100, 400, 300) => center=(300, 200), size=(200, 200)
    # In letterbox: cx=150, cy=100+160=260, bw=100, bh=100.
    # Also include an overlapping duplicate box (lower conf) and a low-conf noise box.
    rows_n_c = [
        [150.0, 260.0, 100.0, 100.0, 0.92],
        [152.0, 261.0, 98.0, 98.0, 0.70],
        [400.0, 300.0, 50.0, 50.0, 0.15],
        [100.0, 100.0, 20.0, 20.0, 0.05],
        [200.0, 200.0, 20.0, 20.0, 0.02],
        [300.0, 300.0, 20.0, 20.0, 0.01],
    ]
    decoded_nc = decode_yolo_predictions(
        [rows_n_c],
        orig_w=1280,
        orig_h=640,
        scale=0.5,
        pad_x=0.0,
        pad_y=160.0,
        conf_threshold=0.35,
    )
    assert len(decoded_nc) == 1
    x1, y1, x2, y2, conf = decoded_nc[0]
    assert conf == pytest.approx(0.92)
    assert (x1, y1, x2, y2) == pytest.approx((200.0, 100.0, 400.0, 300.0))

    # Transposed (1, C, N) layout as exported by Ultralytics YOLOv8/v11
    cols_c_n = [[row[c] for row in rows_n_c] for c in range(5)]
    decoded_cn = decode_yolo_predictions(
        [cols_c_n],
        orig_w=1280,
        orig_h=640,
        scale=0.5,
        pad_x=0.0,
        pad_y=160.0,
        conf_threshold=0.35,
    )
    assert decoded_cn == decoded_nc

    # Non-overlapping detections survive NMS
    separate = nms_boxes(
        [
            (10.0, 10.0, 60.0, 60.0, 0.8),
            (200.0, 200.0, 300.0, 300.0, 0.75),
        ]
    )
    assert len(separate) == 2


def test_select_primary_subject_prefers_central_prominent_subject() -> None:
    tiny_corner = (10.0, 10.0, 60.0, 60.0, 0.95)
    main_center = (420.0, 220.0, 620.0, 500.0, 0.88)
    chosen = select_primary_subject([tiny_corner, main_center], img_w=1000, img_h=800)
    assert chosen == (420.0, 220.0, 620.0, 500.0)
    assert select_primary_subject([], img_w=1000, img_h=800) is None


def test_adjust_bbox_for_framing_presets() -> None:
    face_box = (400.0, 150.0, 500.0, 270.0)  # 100x120 face inside 1000x1200 photo
    assert (
        adjust_bbox_for_framing(1000, 1200, face_box, framing_preset="auto", bbox_kind="face")
        == face_box
    )

    headshot = adjust_bbox_for_framing(
        1000, 1200, face_box, framing_preset="headshot", bbox_kind="face"
    )
    upper = adjust_bbox_for_framing(
        1000, 1200, face_box, framing_preset="upper_body", bbox_kind="face"
    )
    full = adjust_bbox_for_framing(
        1000, 1200, face_box, framing_preset="full_body", bbox_kind="face"
    )
    assert headshot is not None and upper is not None and full is not None
    # Each preset expands further downward from the face anchor
    assert headshot[3] < upper[3] < full[3]
    assert (headshot[2] - headshot[0]) < (upper[2] - upper[0]) < (full[2] - full[0])

    # Person bbox -> headshot crops top ~35%, upper_body top ~58%, full_body keeps full box
    person_box = (200.0, 100.0, 600.0, 1100.0)
    p_head = adjust_bbox_for_framing(
        1000, 1200, person_box, framing_preset="headshot", bbox_kind="person"
    )
    p_upper = adjust_bbox_for_framing(
        1000, 1200, person_box, framing_preset="upper_body", bbox_kind="person"
    )
    p_full = adjust_bbox_for_framing(
        1000, 1200, person_box, framing_preset="full_body", bbox_kind="person"
    )
    assert p_head is not None and p_upper is not None and p_full == person_box
    assert p_head[3] == pytest.approx(450.0)
    assert p_upper[3] == pytest.approx(680.0)

    crop_head = _compute_crop_from_bbox(
        1000,
        1200,
        face_box,
        "1:1",
        0.18,
        framing_preset="headshot",
        bbox_kind="face",
    )
    crop_full = _compute_crop_from_bbox(
        1000,
        1200,
        face_box,
        "1:1",
        0.18,
        framing_preset="full_body",
        bbox_kind="face",
    )
    assert crop_head["height"] < crop_full["height"]


def test_autocrop_capabilities_include_yolo_on_cpu_and_gpu() -> None:
    cpu_caps = {c.id: c for c in _build_autocrop_models(has_gpu=False, vram_gb=0.0)}
    assert cpu_caps["heuristic"].recommended is True
    assert cpu_caps["florence2"].support == "unsupported"
    for mid in ("yolo_face", "yolo_person", "yolo_anime_face", "yolo_anime_person"):
        assert cpu_caps[mid].support == "supported"

    gpu_caps = {c.id: c for c in _build_autocrop_models(has_gpu=True, vram_gb=8.0)}
    assert gpu_caps["florence2"].recommended is True
    for mid in ("yolo_face", "yolo_person", "yolo_anime_face", "yolo_anime_person"):
        assert gpu_caps[mid].support == "supported"


def test_autocrop_endpoint_accepts_yolo_models_and_framing_presets(client: TestClient) -> None:
    ds_res = client.post("/api/datasets", json={"name": "AutoCrop Endpoint"})
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    for model_id, preset in (
        ("yolo_face", "headshot"),
        ("yolo_person", "upper_body"),
        ("yolo_anime_face", "full_body"),
        ("yolo_anime_person", "auto"),
    ):
        res = client.post(
            f"/api/datasets/{ds_id}/autocrop/start",
            json={
                "model": model_id,
                "framing_preset": preset,
                "confidence_threshold": 0.4,
            },
        )
        assert res.status_code == 200
        assert res.json()["model"] == model_id
        assert res.json()["status"] == "completed"
