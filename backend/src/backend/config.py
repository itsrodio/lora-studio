from __future__ import annotations

import importlib.metadata
import os
import sys
from pathlib import Path


def _resolve_app_version() -> str:
    try:
        return importlib.metadata.version("backend")
    except importlib.metadata.PackageNotFoundError:
        return "0.1.0"


APP_VERSION = _resolve_app_version()
APP_NAME = "LoRA Studio"


def get_data_dir() -> Path:
    """Resolve persistent application data directory."""
    env_dir = os.environ.get("LORA_STUDIO_DATA_DIR")
    if env_dir:
        base = Path(env_dir).expanduser().resolve()
    elif sys.platform == "win32":
        appdata = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA")
        base = Path(appdata) / "lora-studio" if appdata else Path.home() / ".lora-studio"
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "lora-studio"
    else:
        xdg = os.environ.get("XDG_DATA_HOME")
        base = (
            Path(xdg) / "lora-studio" if xdg else Path.home() / ".local" / "share" / "lora-studio"
        )

    base.mkdir(parents=True, exist_ok=True)
    return base


def get_db_path() -> Path:
    return get_data_dir() / "lora_studio.db"


def get_thumbs_dir() -> Path:
    path = get_data_dir() / "thumbs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_uploads_dir() -> Path:
    path = get_data_dir() / "uploads"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_upscale_previews_dir() -> Path:
    path = get_data_dir() / "upscale_previews"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_jobs_dir() -> Path:
    path = get_data_dir() / "jobs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_catalog_dir() -> Path:
    path = get_data_dir() / "catalog"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_custom_catalog_dir() -> Path:
    path = get_catalog_dir() / "custom"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_engines_dir() -> Path:
    path = get_data_dir() / "engines"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_ai_toolkit_dir() -> Path:
    return get_engines_dir() / "ai-toolkit"


def get_venv_python(venv_dir: Path) -> Path | None:
    candidate = (
        venv_dir / "Scripts" / "python.exe"
        if sys.platform == "win32"
        else venv_dir / "bin" / "python"
    )
    return candidate if candidate.is_file() else None


def get_ai_toolkit_venv_dir(engine_dir: Path | None = None) -> Path:
    base = engine_dir if engine_dir is not None else get_ai_toolkit_dir()
    return base / ".venv"


def get_ai_toolkit_python(engine_dir: Path | None = None) -> Path | None:
    """Locate a dedicated Python interpreter inside an ai-toolkit directory (.venv or venv)."""
    base = engine_dir if engine_dir is not None else get_ai_toolkit_dir()
    for venv_name in (".venv", "venv"):
        py = get_venv_python(base / venv_name)
        if py is not None:
            return py
    return None


def get_mflux_dir() -> Path:
    return get_engines_dir() / "mflux"


def get_mflux_venv_dir(engine_dir: Path | None = None) -> Path:
    base = engine_dir if engine_dir is not None else get_mflux_dir()
    return base / ".venv"


def get_mflux_python(engine_dir: Path | None = None) -> Path | None:
    return get_venv_python(get_mflux_venv_dir(engine_dir))


def get_mflux_train_bin(engine_dir: Path | None = None) -> Path | None:
    venv_dir = get_mflux_venv_dir(engine_dir)
    candidate = (
        venv_dir / "Scripts" / "mflux-train.exe"
        if sys.platform == "win32"
        else venv_dir / "bin" / "mflux-train"
    )
    return candidate if candidate.is_file() else None


def get_mflux_generate_bin(engine_dir: Path | None = None) -> Path | None:
    venv_dir = get_mflux_venv_dir(engine_dir)
    candidate = (
        venv_dir / "Scripts" / "mflux-generate.exe"
        if sys.platform == "win32"
        else venv_dir / "bin" / "mflux-generate"
    )
    return candidate if candidate.is_file() else None


def get_ml_venv_dir() -> Path:
    return get_data_dir() / "ml-venv"


def get_ml_python() -> Path | None:
    return get_venv_python(get_ml_venv_dir())


def get_backend_src_dir() -> Path:
    # config.py lives at <backend>/src/backend/config.py -> parents[1] is <backend>/src
    return Path(__file__).resolve().parents[1]
