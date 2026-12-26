from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from backend.config import get_catalog_dir, get_custom_catalog_dir, get_data_dir
from backend.runners.schemas import BaseModelOption, ToolkitModelTemplate

logger = logging.getLogger(__name__)

SUPPORTED_CATALOG_SCHEMA_VERSION = 1
REMOTE_INDEX_FILENAME = "remote_index.json"
REMOTE_META_FILENAME = "remote_meta.json"

_REGISTRY_PATH = Path(__file__).with_name("base_models.json")


@dataclass(frozen=True)
class LayeredCatalogStats:
    bundled_count: int
    remote_count: int
    custom_count: int
    total_count: int


def _load_bundled_base_models() -> dict[str, BaseModelOption]:
    raw_entries = json.loads(_REGISTRY_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw_entries, list):
        raise ValueError("base_models.json must contain a JSON array.")
    models: dict[str, BaseModelOption] = {}
    for entry in raw_entries:
        option = BaseModelOption.model_validate(entry)
        models[option.id] = option
    return models


BASE_MODELS: dict[str, BaseModelOption] = _load_bundled_base_models()

_layer_cache_key: tuple[str, tuple[int, int] | None, tuple[tuple[str, int, int], ...]] | None = None
_layer_cache_models: dict[str, BaseModelOption] | None = None
_layer_cache_stats: LayeredCatalogStats | None = None


def invalidate_base_models_cache() -> None:
    """Clear the cached 3-layer model registry so the next read reloads from disk."""
    global _layer_cache_key, _layer_cache_models, _layer_cache_stats
    _layer_cache_key = None
    _layer_cache_models = None
    _layer_cache_stats = None


def _file_sig(path: Path) -> tuple[int, int] | None:
    try:
        st = path.stat()
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


def _compute_cache_key() -> tuple[str, tuple[int, int] | None, tuple[tuple[str, int, int], ...]]:
    data_dir = get_data_dir()
    remote_path = data_dir / "catalog" / REMOTE_INDEX_FILENAME
    custom_dir = data_dir / "catalog" / "custom"
    custom_sigs: list[tuple[str, int, int]] = []
    if custom_dir.is_dir():
        for entry in sorted(custom_dir.glob("*.json")):
            sig = _file_sig(entry)
            if sig is not None:
                custom_sigs.append((entry.name, sig[0], sig[1]))
    return (str(data_dir), _file_sig(remote_path), tuple(custom_sigs))


def _check_schema_version(raw_version: Any, source_label: str) -> bool:
    if raw_version is None:
        return True
    if not isinstance(raw_version, int) or isinstance(raw_version, bool):
        logger.warning("Skipping %s: invalid schema_version %r.", source_label, raw_version)
        return False
    if raw_version > SUPPORTED_CATALOG_SCHEMA_VERSION:
        logger.warning(
            "Skipping %s: schema_version %d exceeds supported version %d.",
            source_label,
            raw_version,
            SUPPORTED_CATALOG_SCHEMA_VERSION,
        )
        return False
    return True


def _extract_model_entries(payload: Any, source_label: str) -> list[Any] | None:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if not _check_schema_version(payload.get("schema_version"), source_label):
            return None
        if "models" in payload:
            raw_models = payload["models"]
            if not isinstance(raw_models, list):
                logger.warning("Skipping %s: 'models' field must be a list.", source_label)
                return None
            return raw_models
        # Single model manifest
        return [payload]
    logger.warning("Skipping %s: expected JSON object or array.", source_label)
    return None


def _parse_models_payload(
    payload: Any, source_label: str
) -> tuple[dict[str, BaseModelOption], int]:
    """Validate model entries from a catalog payload, skipping invalid or newer-schema items."""
    raw_entries = _extract_model_entries(payload, source_label)
    if raw_entries is None:
        return {}, 0

    valid: dict[str, BaseModelOption] = {}
    skipped = 0
    for idx, entry in enumerate(raw_entries):
        item_label = f"{source_label}[{idx}]"
        if not isinstance(entry, dict):
            logger.warning("Skipping %s: model entry must be a JSON object.", item_label)
            skipped += 1
            continue
        model_id = entry.get("id")
        if isinstance(model_id, str) and model_id.strip():
            item_label = f"{source_label}:{model_id.strip()}"
        if not _check_schema_version(entry.get("schema_version"), item_label):
            skipped += 1
            continue
        try:
            option = BaseModelOption.model_validate(entry)
        except ValidationError as exc:
            logger.warning("Skipping invalid model entry %s: %s", item_label, exc.errors()[0])
            skipped += 1
            continue
        valid[option.id] = option
    return valid, skipped


def _load_json_file(path: Path) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Skipping unreadable catalog file %s: %s", path.name, exc)
        return None


def _load_layered_models() -> tuple[dict[str, BaseModelOption], LayeredCatalogStats]:
    merged: dict[str, BaseModelOption] = dict(BASE_MODELS)
    bundled_count = len(BASE_MODELS)
    remote_count = 0
    custom_count = 0

    # Layer 2: cached remote index.json
    remote_path = get_catalog_dir() / REMOTE_INDEX_FILENAME
    if remote_path.is_file():
        remote_payload = _load_json_file(remote_path)
        if remote_payload is not None:
            remote_models, _ = _parse_models_payload(remote_payload, REMOTE_INDEX_FILENAME)
            remote_count = len(remote_models)
            merged.update(remote_models)

    # Layer 3: local drop-in custom/*.json packs
    custom_dir = get_custom_catalog_dir()
    if custom_dir.is_dir():
        for custom_file in sorted(custom_dir.glob("*.json")):
            custom_payload = _load_json_file(custom_file)
            if custom_payload is None:
                continue
            custom_models, _ = _parse_models_payload(custom_payload, f"custom/{custom_file.name}")
            custom_count += len(custom_models)
            merged.update(custom_models)

    # Keep the built-in "custom" placeholder at the end of iteration order.
    if "custom" in merged:
        custom_placeholder = merged.pop("custom")
        merged["custom"] = custom_placeholder

    stats = LayeredCatalogStats(
        bundled_count=bundled_count,
        remote_count=remote_count,
        custom_count=custom_count,
        total_count=len(merged),
    )
    return merged, stats


def get_base_models(*, force_reload: bool = False) -> dict[str, BaseModelOption]:
    """Return merged base models from bundled JSON, cached remote index, and local custom packs."""
    global _layer_cache_key, _layer_cache_models, _layer_cache_stats
    key = _compute_cache_key()
    if not force_reload and _layer_cache_models is not None and _layer_cache_key == key:
        return _layer_cache_models
    models, stats = _load_layered_models()
    _layer_cache_key = key
    _layer_cache_models = models
    _layer_cache_stats = stats
    return models


def load_layered_catalog_stats() -> LayeredCatalogStats:
    """Return counts for each layer in the current merged model registry."""
    get_base_models()
    assert _layer_cache_stats is not None
    return _layer_cache_stats


_CUSTOM_ARCH_TEMPLATES: dict[str, ToolkitModelTemplate] = {
    "sdxl": ToolkitModelTemplate(
        model_kwargs={"is_xl": True},
        noise_scheduler="ddpm",
        sampler="euler_a",
        guidance_scale=7.0,
        sample_steps=20,
        supports_layer_offloading=False,
        supports_text_embedding_cache=False,
        supports_text_embedding_cache_when_sampling_disabled=True,
    ),
    "sd15": ToolkitModelTemplate(
        model_kwargs={"is_xl": False, "is_v2": False, "is_v_pred": False},
        noise_scheduler="ddpm",
        sampler="euler_a",
        guidance_scale=7.0,
        sample_steps=20,
        supports_layer_offloading=False,
        supports_text_embedding_cache=True,
    ),
    "flux": ToolkitModelTemplate(
        model_kwargs={"is_flux": True},
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=4.0,
        sample_steps=20,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
    ),
    "sd35": ToolkitModelTemplate(
        model_kwargs={"is_v3": True},
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=7.0,
        sample_steps=20,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
    ),
    "wan21": ToolkitModelTemplate(
        model_kwargs={"arch": "wan21"},
        qtype="qfloat8",
        quantize_te=True,
        qtype_te="qfloat8",
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=5.0,
        sample_steps=25,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
        default_num_frames=49,
        default_fps=16,
        default_sample_num_frames=41,
        default_sample_fps=16,
        default_sample_width=832,
        default_sample_height=480,
    ),
    "ltx_video": ToolkitModelTemplate(
        model_kwargs={"arch": "ltx_video"},
        qtype="qfloat8",
        quantize_te=True,
        qtype_te="qfloat8",
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=4.0,
        sample_steps=25,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
        default_num_frames=49,
        default_fps=24,
        default_sample_num_frames=41,
        default_sample_fps=24,
        default_sample_width=768,
        default_sample_height=512,
    ),
    "ltx2": ToolkitModelTemplate(
        model_kwargs={"arch": "ltx2"},
        qtype="qfloat8",
        quantize_te=True,
        qtype_te="qfloat8",
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=4.0,
        sample_steps=25,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
        default_num_frames=49,
        default_fps=24,
        default_sample_num_frames=41,
        default_sample_fps=24,
        default_sample_width=768,
        default_sample_height=512,
    ),
    "hunyuan_video": ToolkitModelTemplate(
        model_kwargs={"arch": "hunyuan_video"},
        qtype="qfloat8",
        quantize_te=True,
        qtype_te="qfloat8",
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=6.0,
        sample_steps=25,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
        default_num_frames=49,
        default_fps=24,
        default_sample_num_frames=41,
        default_sample_fps=24,
        default_sample_width=848,
        default_sample_height=480,
    ),
}


def resolve_toolkit_template(
    model_meta: BaseModelOption,
    custom_arch: str | None,
) -> tuple[str, ToolkitModelTemplate]:
    """Return effective architecture key and ai-toolkit template for curated or custom bases."""
    if model_meta.arch != "custom":
        return model_meta.arch, model_meta.toolkit

    arch = (custom_arch or "sdxl").strip().lower()
    if arch in _CUSTOM_ARCH_TEMPLATES:
        return arch, _CUSTOM_ARCH_TEMPLATES[arch]

    return arch, ToolkitModelTemplate(
        model_kwargs={"arch": arch},
        noise_scheduler="flowmatch",
        sampler="flowmatch",
        guidance_scale=4.0,
        sample_steps=20,
        supports_layer_offloading=True,
        supports_text_embedding_cache=True,
    )
