"""WD14 Danbooru tagger inference backend (via timm + PyTorch) for autotag_worker."""

from __future__ import annotations

import csv
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from PIL import Image

try:
    from backend.workers._autotag_utils import _format_caption, _load_item_image
    from backend.workers._common import emit, select_torch_device
except ImportError:
    from _autotag_utils import _format_caption, _load_item_image  # type: ignore[no-redef]
    from _common import emit, select_torch_device  # type: ignore[no-redef]

KAOMOJI_TAGS: frozenset[str] = frozenset(
    {
        "0_0",
        "(o)_(o)",
        "+_+",
        "+_-",
        "._.",
        "<o>_<o>",
        "<|>_<|>",
        "=_=",
        ">_<",
        "3_3",
        "6_9",
        ">_o",
        "@_@",
        "^_^",
        "o_o",
        "u_u",
        "x_x",
        "|_|",
        "||_||",
    }
)


def load_wd14_tags(csv_path: Path) -> tuple[list[str], list[int], list[int], list[int]]:
    """Parse SmilingWolf WD14 selected_tags.csv into names and category index lists."""
    tag_names: list[str] = []
    general_indexes: list[int] = []
    character_indexes: list[int] = []
    rating_indexes: list[int] = []

    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            name = (row.get("name") or "").strip()
            if not name:
                continue
            try:
                category = int((row.get("category") or "0").strip())
            except ValueError:
                category = 0
            idx = len(tag_names)
            tag_names.append(name)
            if category == 0:
                general_indexes.append(idx)
            elif category == 4:
                character_indexes.append(idx)
            elif category == 9:
                rating_indexes.append(idx)

    return tag_names, general_indexes, character_indexes, rating_indexes


def prepare_wd14_image(image: Image.Image, target_size: int = 448) -> Image.Image:
    """Composite alpha on white, pad to square with white, and resize bicubic to target_size."""
    has_alpha = image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info)
    if has_alpha:
        rgba = image.convert("RGBA")
        canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        canvas.alpha_composite(rgba)
        rgb = canvas.convert("RGB")
    else:
        rgb = image.convert("RGB")

    w, h = rgb.size
    max_dim = max(w, h)
    if w != h:
        square = Image.new("RGB", (max_dim, max_dim), (255, 255, 255))
        pad_left = (max_dim - w) // 2
        pad_top = (max_dim - h) // 2
        square.paste(rgb, (pad_left, pad_top))
    else:
        square = rgb

    if max_dim != target_size:
        square = square.resize((target_size, target_size), Image.Resampling.BICUBIC)
    return square


def image_to_wd14_array(
    image: Image.Image,
    target_size: int = 448,
    mean: tuple[float, float, float] = (0.5, 0.5, 0.5),
    std: tuple[float, float, float] = (0.5, 0.5, 0.5),
) -> Any:
    """Convert a PIL image into a normalized (1, 3, H, W) BGR float32 numpy array."""
    import numpy as np  # type: ignore[import-not-found]

    prepared = prepare_wd14_image(image, target_size=target_size)
    arr = np.asarray(prepared, dtype=np.float32) / 255.0
    # SmilingWolf WD14 v3 models were trained on BGR inputs; flip RGB -> BGR.
    arr = arr[:, :, ::-1].copy()
    mean_arr = np.asarray(mean, dtype=np.float32).reshape(1, 1, 3)
    std_arr = np.asarray(std, dtype=np.float32).reshape(1, 1, 3)
    arr = (arr - mean_arr) / std_arr
    chw = np.transpose(arr, (2, 0, 1))
    return np.expand_dims(chw, axis=0)


def _format_wd14_tag(raw_tag: str, *, replace_underscores: bool) -> str:
    if replace_underscores and raw_tag not in KAOMOJI_TAGS:
        return raw_tag.replace("_", " ")
    return raw_tag


def _build_ignore_set(ignore_traits: str | None) -> set[str]:
    if not ignore_traits:
        return set()
    ignored: set[str] = set()
    for part in ignore_traits.split(","):
        cleaned = " ".join(part.strip().lower().split())
        if not cleaned:
            continue
        ignored.add(cleaned)
        ignored.add(cleaned.replace(" ", "_"))
        ignored.add(cleaned.replace("_", " "))
    return ignored


def select_wd14_tags(
    probs: Sequence[float],
    tag_names: Sequence[str],
    general_indexes: Sequence[int],
    character_indexes: Sequence[int],
    rating_indexes: Sequence[int],
    *,
    general_threshold: float = 0.35,
    character_threshold: float = 0.85,
    include_character_tags: bool = True,
    include_rating_tags: bool = False,
    replace_underscores: bool = True,
    ignore_traits: str | None = None,
) -> str:
    """Filter, sort, and format WD14 tag probabilities into a comma-separated tag string."""
    ignored = _build_ignore_set(ignore_traits)
    ordered_raw: list[str] = []

    if include_character_tags:
        char_hits = [
            (i, float(probs[i]))
            for i in character_indexes
            if i < len(probs) and float(probs[i]) >= character_threshold
        ]
        char_hits.sort(key=lambda pair: pair[1], reverse=True)
        ordered_raw.extend(tag_names[i] for i, _ in char_hits)

    gen_hits = [
        (i, float(probs[i]))
        for i in general_indexes
        if i < len(probs) and float(probs[i]) >= general_threshold
    ]
    gen_hits.sort(key=lambda pair: pair[1], reverse=True)
    ordered_raw.extend(tag_names[i] for i, _ in gen_hits)

    if include_rating_tags and rating_indexes:
        valid_ratings = [(i, float(probs[i])) for i in rating_indexes if i < len(probs)]
        if valid_ratings:
            best_rating_idx = max(valid_ratings, key=lambda pair: pair[1])[0]
            ordered_raw.append(tag_names[best_rating_idx])

    result: list[str] = []
    seen: set[str] = set()
    for raw_tag in ordered_raw:
        formatted = _format_wd14_tag(raw_tag, replace_underscores=replace_underscores)
        norm = formatted.strip().lower()
        if not norm:
            continue
        if (
            raw_tag.lower() in ignored
            or norm in ignored
            or norm.replace("_", " ") in ignored
            or norm.replace(" ", "_") in ignored
        ):
            continue
        if norm in seen:
            continue
        seen.add(norm)
        result.append(formatted)

    return ", ".join(result)


def _download_file_cached(
    repo_id: str,
    filename: str,
    *,
    offline_first: bool,
    label: str,
) -> str:
    from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]

    if offline_first:
        try:
            return str(hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=True))
        except Exception:
            emit(
                {
                    "type": "status",
                    "message": f"Downloading {repo_id} ({label}) from Hugging Face Hub...",
                }
            )
    return str(hf_hub_download(repo_id=repo_id, filename=filename))


def _load_timm_model_cached(model_id: str, *, offline_first: bool) -> Any:
    import timm  # type: ignore[import-not-found]
    from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]

    if offline_first:
        try:
            hf_hub_download(repo_id=model_id, filename="config.json", local_files_only=True)
            hf_hub_download(repo_id=model_id, filename="model.safetensors", local_files_only=True)
        except Exception:
            emit(
                {
                    "type": "status",
                    "message": f"Downloading {model_id} (weights) from Hugging Face Hub...",
                }
            )
    return timm.create_model(f"hf-hub:{model_id}", pretrained=True)


def _run_wd14(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str = "SmilingWolf/wd-swinv2-tagger-v3",
) -> None:
    import timm  # type: ignore[import-not-found]
    import torch  # type: ignore[import-not-found]

    model_id = str(cfg.get("hf_model_id") or default_model_id)
    offline_first = bool(cfg.get("offline_first", True))
    device = select_torch_device(torch)
    quant = str(cfg.get("quantization") or "none")
    if device != "cpu" and quant == "bf16":
        dtype = torch.bfloat16
    elif device != "cpu" and quant == "fp16":
        dtype = torch.float16
    else:
        dtype = torch.float32

    emit({"type": "status", "message": f"Loading {model_id} on {device}..."})
    csv_path = Path(
        _download_file_cached(
            model_id,
            "selected_tags.csv",
            offline_first=offline_first,
            label="tags CSV",
        )
    )
    tag_names, general_indexes, character_indexes, rating_indexes = load_wd14_tags(csv_path)

    model = _load_timm_model_cached(model_id, offline_first=offline_first)
    data_config = timm.data.resolve_model_data_config(model)
    input_size = data_config.get("input_size", (3, 448, 448))
    target_size = int(input_size[1]) if len(input_size) >= 2 else 448
    raw_mean = data_config.get("mean", (0.5, 0.5, 0.5))
    raw_std = data_config.get("std", (0.5, 0.5, 0.5))
    mean = (float(raw_mean[0]), float(raw_mean[1]), float(raw_mean[2]))
    std = (float(raw_std[0]), float(raw_std[1]), float(raw_std[2]))

    model = model.to(device=device, dtype=dtype)
    model.eval()

    general_threshold = float(cfg.get("wd14_general_threshold", 0.35))
    character_threshold = float(cfg.get("wd14_character_threshold", 0.85))
    replace_underscores = bool(cfg.get("wd14_replace_underscores", True))
    include_character_tags = bool(cfg.get("wd14_include_character_tags", True))
    include_rating_tags = bool(cfg.get("wd14_include_rating_tags", False))
    ignore_traits = cfg.get("ignore_traits")

    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {device}. Tagging 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Tagging image {idx}/{total}..."})
        image = _load_item_image(item, keep_alpha=True)
        arr = image_to_wd14_array(image, target_size=target_size, mean=mean, std=std)
        tensor = torch.from_numpy(arr).to(device=device, dtype=dtype)
        with torch.inference_mode():
            logits = model(tensor)
            probs = torch.sigmoid(logits.float())[0].cpu().tolist()

        raw_tags = select_wd14_tags(
            probs,
            tag_names,
            general_indexes,
            character_indexes,
            rating_indexes,
            general_threshold=general_threshold,
            character_threshold=character_threshold,
            include_character_tags=include_character_tags,
            include_rating_tags=include_rating_tags,
            replace_underscores=replace_underscores,
            ignore_traits=ignore_traits,
        )
        caption = _format_caption(raw_tags, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )
