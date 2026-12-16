from __future__ import annotations

from backend.system.models.discovery import discover_candidate_paths
from backend.system.models.inspectors import inspect_safetensors_file
from backend.system.models.settings import get_effective_hf_home, get_managed_models_dir
from backend.system.models.storage import (
    add_model_path,
    discover_and_scan_model_paths,
    ensure_initial_model_discovery,
    get_model_storage,
    remove_model_path,
    resolve_local_model_path,
    scan_all_model_paths,
    set_managed_models_dir,
    toggle_model_path,
)

__all__ = [
    "add_model_path",
    "discover_and_scan_model_paths",
    "discover_candidate_paths",
    "ensure_initial_model_discovery",
    "get_effective_hf_home",
    "get_managed_models_dir",
    "get_model_storage",
    "inspect_safetensors_file",
    "remove_model_path",
    "resolve_local_model_path",
    "scan_all_model_paths",
    "set_managed_models_dir",
    "toggle_model_path",
]
