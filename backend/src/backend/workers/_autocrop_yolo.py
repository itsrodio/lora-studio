"""ONNX Runtime YOLO Face & Person detector backend for autocrop_worker."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

try:
    from backend.workers._autocrop_geometry import (
        _compute_crop_from_bbox,
        _heuristic_detect_bbox,
    )
    from backend.workers._common import emit, select_onnx_providers
except ImportError:
    from _autocrop_geometry import (  # type: ignore[no-redef]
        _compute_crop_from_bbox,
        _heuristic_detect_bbox,
    )
    from _common import emit, select_onnx_providers  # type: ignore[no-redef]


@dataclass(frozen=True)
class YoloModelSpec:
    hf_repo: str
    filename: str
    bbox_kind: str


YOLO_AUTOCROP_REGISTRY: dict[str, YoloModelSpec] = {
    "yolo_face": YoloModelSpec(
        hf_repo="deepghs/yolo-face",
        filename="yolov11s-face/model.onnx",
        bbox_kind="face",
    ),
    "yolo_person": YoloModelSpec(
        hf_repo="deepghs/real_person_detection",
        filename="person_detect_v0_s_yv11/model.onnx",
        bbox_kind="person",
    ),
    "yolo_anime_face": YoloModelSpec(
        hf_repo="deepghs/anime_face_detection",
        filename="face_detect_v1.4_s/model.onnx",
        bbox_kind="face",
    ),
    "yolo_anime_person": YoloModelSpec(
        hf_repo="deepghs/anime_person_detection",
        filename="person_detect_v1.3_s/model.onnx",
        bbox_kind="person",
    ),
}


def letterbox_image(
    img: Image.Image,
    target_size: int = 640,
) -> tuple[Image.Image, float, float, float]:
    """Resize preserving aspect ratio and pad with gray (114, 114, 114) to target_size."""
    orig_w, orig_h = img.size
    scale = min(target_size / max(orig_w, 1), target_size / max(orig_h, 1))
    new_w = max(1, round(orig_w * scale))
    new_h = max(1, round(orig_h * scale))
    resized = img.resize((new_w, new_h), Image.Resampling.BILINEAR)

    canvas = Image.new("RGB", (target_size, target_size), (114, 114, 114))
    pad_x = (target_size - new_w) / 2.0
    pad_y = (target_size - new_h) / 2.0
    canvas.paste(resized, (int(round(pad_x)), int(round(pad_y))))
    return canvas, scale, float(round(pad_x)), float(round(pad_y))


def compute_iou(
    box_a: tuple[float, float, float, float],
    box_b: tuple[float, float, float, float],
) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def nms_boxes(
    detections: list[tuple[float, float, float, float, float]],
    iou_threshold: float = 0.45,
) -> list[tuple[float, float, float, float, float]]:
    """Apply greedy Non-Maximum Suppression on (x1, y1, x2, y2, conf) detections."""
    ordered = sorted(detections, key=lambda d: d[4], reverse=True)
    kept: list[tuple[float, float, float, float, float]] = []
    for cand in ordered:
        cand_box = (cand[0], cand[1], cand[2], cand[3])
        if all(compute_iou(cand_box, (k[0], k[1], k[2], k[3])) <= iou_threshold for k in kept):
            kept.append(cand)
    return kept


def decode_yolo_predictions(
    raw_output: Any,
    *,
    orig_w: int,
    orig_h: int,
    scale: float,
    pad_x: float,
    pad_y: float,
    conf_threshold: float = 0.35,
    iou_threshold: float = 0.45,
) -> list[tuple[float, float, float, float, float]]:
    """Decode Ultralytics YOLOv8/v11 ONNX output into un-letterboxed NMS-filtered detections."""
    data = raw_output.tolist() if hasattr(raw_output, "tolist") else raw_output
    if not data:
        return []
    # Squeeze batch dimension if present: (1, C, N) or (1, N, C)
    matrix = data[0] if isinstance(data[0][0], (list, tuple)) else data
    if not matrix or not matrix[0]:
        return []

    rows_count = len(matrix)
    cols_count = len(matrix[0])
    # Standard Ultralytics export outputs (C, N) where C = 4 + num_classes and N ~ 8400
    if rows_count < cols_count and rows_count >= 5:
        rows: list[list[float]] = [
            [float(matrix[c][n]) for c in range(rows_count)] for n in range(cols_count)
        ]
    else:
        rows = [[float(v) for v in row] for row in matrix]

    candidates: list[tuple[float, float, float, float, float]] = []
    safe_scale = max(scale, 1e-6)
    for row in rows:
        if len(row) < 5:
            continue
        conf = max(row[4:])
        if conf < conf_threshold:
            continue
        cx, cy, bw, bh = row[0], row[1], row[2], row[3]
        x1 = ((cx - bw / 2.0) - pad_x) / safe_scale
        y1 = ((cy - bh / 2.0) - pad_y) / safe_scale
        x2 = ((cx + bw / 2.0) - pad_x) / safe_scale
        y2 = ((cy + bh / 2.0) - pad_y) / safe_scale

        x1 = max(0.0, min(float(orig_w), x1))
        y1 = max(0.0, min(float(orig_h), y1))
        x2 = max(0.0, min(float(orig_w), x2))
        y2 = max(0.0, min(float(orig_h), y2))
        if x2 > x1 + 1.0 and y2 > y1 + 1.0:
            candidates.append((x1, y1, x2, y2, conf))

    return nms_boxes(candidates, iou_threshold=iou_threshold)


def select_primary_subject(
    detections: list[tuple[float, float, float, float, float]],
    img_w: int,
    img_h: int,
) -> tuple[float, float, float, float] | None:
    """Pick the most prominent foreground subject using area, confidence, and centrality."""
    if not detections:
        return None
    img_cx = img_w / 2.0
    img_cy = img_h / 2.0
    max_dist = max((img_cx * img_cx + img_cy * img_cy) ** 0.5, 1.0)

    def _score(det: tuple[float, float, float, float, float]) -> float:
        x1, y1, x2, y2, conf = det
        area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        dcx = (x1 + x2) / 2.0 - img_cx
        dcy = (y1 + y2) / 2.0 - img_cy
        dist_norm = ((dcx * dcx + dcy * dcy) ** 0.5) / max_dist
        center_weight = max(0.5, 1.0 - 0.5 * dist_norm)
        return area * (0.5 + 0.5 * conf) * center_weight

    best = max(detections, key=_score)
    return (best[0], best[1], best[2], best[3])


def _download_onnx_cached(repo_id: str, filename: str, *, offline_first: bool) -> str:
    from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]

    if offline_first:
        try:
            return str(hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=True))
        except Exception:
            emit(
                {
                    "type": "status",
                    "message": f"Downloading {filename} from {repo_id}...",
                }
            )
    return str(hf_hub_download(repo_id=repo_id, filename=filename))


def _run_yolo(items: list[dict[str, Any]], cfg: dict[str, Any], model_key: str) -> None:
    import numpy as np  # type: ignore[import-not-found]
    import onnxruntime as ort  # type: ignore[import-not-found]

    spec = YOLO_AUTOCROP_REGISTRY[model_key]
    offline_first = bool(cfg.get("offline_first", True))
    emit({"type": "status", "message": f"Loading {spec.filename} ({spec.hf_repo})..."})
    model_path = _download_onnx_cached(spec.hf_repo, spec.filename, offline_first=offline_first)

    session = ort.InferenceSession(model_path, providers=select_onnx_providers(ort))
    input_meta = session.get_inputs()[0]
    input_name = input_meta.name
    shape = getattr(input_meta, "shape", None) or [1, 3, 640, 640]
    raw_h = shape[2] if len(shape) >= 4 else 640
    target_size = int(raw_h) if isinstance(raw_h, int) and raw_h > 0 else 640

    aspect = str(cfg.get("aspect", "auto_bucket"))
    padding = float(cfg.get("padding", 0.18))
    framing_preset = str(cfg.get("framing_preset", "auto"))
    conf_threshold = float(cfg.get("confidence_threshold", 0.35))

    total = len(items)
    emit({"type": "status", "message": f"Detecting subjects with {model_key} (1/{total})..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Detecting subject {idx}/{total}..."})
        with Image.open(Path(item["source_path"])) as raw:
            img = ImageOps.exif_transpose(raw).convert("RGB")
            orig_w, orig_h = img.size
            boxed, scale, pad_x, pad_y = letterbox_image(img, target_size=target_size)
            arr = (np.asarray(boxed, dtype=np.float32) / 255.0).transpose(2, 0, 1)
            tensor = np.expand_dims(arr, axis=0)

        raw_out = session.run(None, {input_name: tensor})[0]
        detections = decode_yolo_predictions(
            raw_out,
            orig_w=orig_w,
            orig_h=orig_h,
            scale=scale,
            pad_x=pad_x,
            pad_y=pad_y,
            conf_threshold=conf_threshold,
        )
        chosen_bbox = select_primary_subject(detections, orig_w, orig_h)
        bbox_kind = spec.bbox_kind
        if chosen_bbox is None:
            chosen_bbox = _heuristic_detect_bbox(img)
            bbox_kind = "person"

        crop = _compute_crop_from_bbox(
            orig_w,
            orig_h,
            chosen_bbox,
            aspect,
            padding,
            framing_preset=framing_preset,
            bbox_kind=bbox_kind,
        )
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "crop": crop,
                "processed": idx,
                "total": total,
            }
        )
