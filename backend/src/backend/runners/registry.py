from __future__ import annotations

import json
from pathlib import Path

from backend.runners.schemas import BaseModelOption, ToolkitModelTemplate

_REGISTRY_PATH = Path(__file__).with_name("base_models.json")


def _load_base_models() -> dict[str, BaseModelOption]:
    raw_entries = json.loads(_REGISTRY_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw_entries, list):
        raise ValueError("base_models.json must contain a JSON array.")
    models: dict[str, BaseModelOption] = {}
    for entry in raw_entries:
        option = BaseModelOption.model_validate(entry)
        models[option.id] = option
    return models


BASE_MODELS: dict[str, BaseModelOption] = _load_base_models()

_CUSTOM_ARCH_TEMPLATES: dict[str, ToolkitModelTemplate] = {
    "sdxl": ToolkitModelTemplate(
        model_kwargs={"is_xl": True},
        noise_scheduler="ddpm",
        sampler="euler_a",
        guidance_scale=7.0,
        sample_steps=20,
        supports_layer_offloading=False,
        supports_text_embedding_cache=False,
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
