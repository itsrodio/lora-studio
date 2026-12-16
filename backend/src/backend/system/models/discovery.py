from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import yaml

from backend.system.models.settings import get_managed_models_dir
from backend.system.schemas import ModelPathSource


def _parse_comfy_yaml_paths(yaml_file: Path) -> list[tuple[Path, str]]:
    """Extract base_path and explicit model directories from ComfyUI YAML configs."""
    if not yaml_file.is_file():
        return []
    try:
        data = yaml.safe_load(yaml_file.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return []
    if not isinstance(data, dict):
        return []

    found: list[tuple[Path, str]] = []
    for section_name, section in data.items():
        if not isinstance(section, dict):
            continue
        base_raw = section.get("base_path")
        if isinstance(base_raw, str) and base_raw.strip():
            base = Path(base_raw.strip()).expanduser()
            models_sub = base / "models"
            target = models_sub if models_sub.is_dir() else base
            if target.is_dir():
                found.append((target, f"ComfyUI ({section_name})"))
    return found


def _parse_stability_matrix_paths() -> list[tuple[Path, str]]:
    """Locate Stability Matrix shared Models directory from its settings.json."""
    candidates: list[Path] = []
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            candidates.append(Path(appdata) / "StabilityMatrix" / "settings.json")
    elif sys.platform == "darwin":
        candidates.append(
            Path.home() / "Library" / "Application Support" / "StabilityMatrix" / "settings.json"
        )
    else:
        candidates.append(Path.home() / ".local" / "share" / "StabilityMatrix" / "settings.json")

    found: list[tuple[Path, str]] = []
    for cfg in candidates:
        if not cfg.is_file():
            continue
        try:
            payload = json.loads(cfg.read_text(encoding="utf-8", errors="replace"))
        except Exception:
            continue
        if not isinstance(payload, dict):
            continue
        lib_dir = payload.get("LibraryDir")
        if isinstance(lib_dir, str) and lib_dir.strip():
            models_dir = Path(lib_dir.strip()).expanduser() / "Models"
            if models_dir.is_dir():
                found.append((models_dir, "Stability Matrix Models"))
    return found


def discover_candidate_paths() -> list[tuple[str, str, ModelPathSource]]:
    """Auto-discover popular local model directories without creating symlinks."""
    raw_candidates: list[tuple[Path, str, ModelPathSource]] = []

    # 1. Hugging Face Hub cache (env vars + default)
    env_hub = (os.environ.get("HUGGINGFACE_HUB_CACHE") or "").strip()
    if env_hub:
        raw_candidates.append((Path(env_hub), "Hugging Face Hub Cache (env)", "hf_cache"))
    env_hf_home = (os.environ.get("HF_HOME") or "").strip()
    if env_hf_home:
        hub = Path(env_hf_home) / "hub"
        raw_candidates.append(
            (hub if hub.is_dir() else Path(env_hf_home), "Hugging Face Cache (HF_HOME)", "hf_cache")
        )
    managed = get_managed_models_dir()
    if managed:
        hub = Path(managed) / "hub"
        raw_candidates.append(
            (hub if hub.is_dir() else Path(managed), "LoRA Studio Managed Cache", "hf_cache")
        )
    raw_candidates.append(
        (Path.home() / ".cache" / "huggingface" / "hub", "Hugging Face Global Cache", "hf_cache")
    )

    # 2. ComfyUI Desktop official installer config
    comfy_configs: list[Path] = []
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            comfy_configs.append(Path(appdata) / "ComfyUI" / "extra_models_config.yaml")
    elif sys.platform == "darwin":
        comfy_configs.append(
            Path.home() / "Library" / "Application Support" / "ComfyUI" / "extra_models_config.yaml"
        )
    else:
        comfy_configs.append(Path.home() / ".config" / "ComfyUI" / "extra_models_config.yaml")

    for cfg in comfy_configs:
        for path, label in _parse_comfy_yaml_paths(cfg):
            raw_candidates.append((path, label, "comfyui"))

    # 3. ComfyUI Portable / Manual installations + extra_model_paths.yaml
    comfy_roots: list[Path] = [Path.home() / "ComfyUI"]
    if sys.platform == "win32":
        for drive in ("C:", "D:", "E:"):
            comfy_roots.append(Path(f"{drive}/ComfyUI_windows_portable/ComfyUI"))
            comfy_roots.append(Path(f"{drive}/ComfyUI"))
    for root in comfy_roots:
        models_dir = root / "models"
        if models_dir.is_dir():
            raw_candidates.append((models_dir, "ComfyUI Models", "comfyui"))
        for path, label in _parse_comfy_yaml_paths(root / "extra_model_paths.yaml"):
            raw_candidates.append((path, label, "comfyui"))

    # 4. Stability Matrix
    for path, label in _parse_stability_matrix_paths():
        raw_candidates.append((path, label, "stability_matrix"))

    # 5. A1111 / Forge
    webui_roots: list[tuple[Path, str, ModelPathSource]] = [
        (Path.home() / "stable-diffusion-webui" / "models", "A1111 WebUI Models", "a1111"),
        (
            Path.home() / "stable-diffusion-webui-forge" / "models",
            "Forge WebUI Models",
            "forge",
        ),
    ]
    if sys.platform == "win32":
        webui_roots.extend(
            [
                (Path("C:/stable-diffusion-webui/models"), "A1111 WebUI Models", "a1111"),
                (Path("C:/stable-diffusion-webui-forge/models"), "Forge WebUI Models", "forge"),
            ]
        )
    raw_candidates.extend(webui_roots)

    seen: set[str] = set()
    results: list[tuple[str, str, ModelPathSource]] = []
    for path, label, source in raw_candidates:
        try:
            resolved = path.expanduser().resolve()
        except OSError:
            continue
        if not resolved.is_dir():
            continue
        key = str(resolved).lower() if sys.platform == "win32" else str(resolved)
        if key in seen:
            continue
        seen.add(key)
        results.append((str(resolved), label, source))
    return results
