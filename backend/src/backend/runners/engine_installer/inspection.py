from __future__ import annotations

import contextlib
import os
import platform
import re
import shutil
import sys
from pathlib import Path

from backend.config import (
    get_ai_toolkit_dir,
    get_ml_python,
    get_ml_venv_dir,
    get_venv_python,
)
from backend.path_safety import resolve_local_user_path
from backend.runners.schemas import TrainingEngineHealth
from backend.system.ml_runtime import detect_torch_accelerator
from backend.system.schemas import GpuVendor

_DEFAULT_AI_TOOLKIT_REPO = "https://github.com/ostris/ai-toolkit.git"
_PYTORCH_CU130_INDEX = "https://download.pytorch.org/whl/cu130"
_PYTORCH_CU128_INDEX = "https://download.pytorch.org/whl/cu128"
_PYTORCH_CU126_INDEX = "https://download.pytorch.org/whl/cu126"
_PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"
_PYTORCH_ROCM71_INDEX = "https://download.pytorch.org/whl/rocm7.1"
_PYTORCH_ROCM70_INDEX = "https://download.pytorch.org/whl/rocm7.0"
_PYTORCH_ROCM64_INDEX = "https://download.pytorch.org/whl/rocm6.4"
_PYTORCH_ROCM63_INDEX = "https://download.pytorch.org/whl/rocm6.3"
_PYTORCH_ROCM62_INDEX = "https://download.pytorch.org/whl/rocm6.2"
_AMD_WIN_ROCM_GFX103X_INDEX = "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/"
_AMD_WIN_ROCM_GFX110X_INDEX = "https://rocm.nightlies.amd.com/v2/gfx110X-all/"
_AMD_WIN_ROCM_GFX1151_INDEX = "https://rocm.nightlies.amd.com/v2/gfx1151/"
_AMD_WIN_ROCM_GFX120X_INDEX = "https://rocm.nightlies.amd.com/v2/gfx120X-all/"

_PKG_NORMALIZE_RE = re.compile(r"[-_.]+")
_VERSION_PAIR_RE = re.compile(r"^(\d+)(?:\.(\d+))?")

_CORE_TRAINING_PACKAGES: tuple[str, ...] = (
    "torch",
    "diffusers",
    "transformers",
    "accelerate",
    "peft",
    "safetensors",
    "pyyaml",
)

_PACKAGE_DIR_ALIASES: dict[str, tuple[str, ...]] = {
    "pyyaml": ("yaml",),
}


def _normalize_pkg_name(name: str) -> str:
    return _PKG_NORMALIZE_RE.sub("-", name.strip()).lower()


def _parse_version_pair(raw: str | None) -> tuple[int, int] | None:
    if not raw:
        return None
    match = _VERSION_PAIR_RE.match(raw.strip())
    if not match:
        return None
    major = int(match.group(1))
    minor = int(match.group(2)) if match.group(2) is not None else 0
    return (major, minor)


def select_pytorch_cuda_index(
    cuda_version: str | None = None,
    compute_capability: str | None = None,
    machine: str | None = None,
) -> tuple[str, str]:
    """Choose the best PyTorch CUDA wheel index for the detected NVIDIA driver & GPU."""
    cc = _parse_version_pair(compute_capability)
    cuda = _parse_version_pair(cuda_version)
    arch = (machine if machine is not None else platform.machine()).strip().lower()

    if arch in {"aarch64", "arm64"}:
        if (cuda is not None and cuda >= (13, 0)) or (cc is not None and cc >= (12, 1)):
            return (_PYTORCH_CU130_INDEX, "CUDA 13.0")
        return (_PYTORCH_CU128_INDEX, "CUDA 12.8")

    if (cc is not None and cc >= (12, 0)) or (cuda is not None and cuda >= (12, 8)):
        return (_PYTORCH_CU128_INDEX, "CUDA 12.8")
    if cuda is not None and cuda >= (12, 6):
        return (_PYTORCH_CU126_INDEX, "CUDA 12.6")
    return (_PYTORCH_CU124_INDEX, "CUDA 12.4")


def select_pytorch_rocm_index(
    rocm_version: str | None = None,
    gpu_architecture: str | None = None,
    platform_name: str | None = None,
) -> tuple[str | None, str, bool]:
    """Choose PyTorch ROCm wheel index returning ``(index_url, label, allow_prerelease)``."""
    plat = (platform_name or sys.platform).lower()
    arch = (gpu_architecture or "").strip().lower()

    if plat.startswith("win"):
        if arch.startswith("gfx12"):
            return (_AMD_WIN_ROCM_GFX120X_INDEX, "ROCm Windows (RDNA 4)", True)
        if arch == "gfx1151":
            return (_AMD_WIN_ROCM_GFX1151_INDEX, "ROCm Windows (Strix Halo)", True)
        if arch.startswith("gfx11"):
            return (_AMD_WIN_ROCM_GFX110X_INDEX, "ROCm Windows (RDNA 3)", True)
        if arch.startswith("gfx103"):
            return (_AMD_WIN_ROCM_GFX103X_INDEX, "ROCm Windows (RDNA 2 preview)", True)
        return (None, "CPU (Windows ROCm requires RDNA 2/3/4)", False)

    rocm = _parse_version_pair(rocm_version)
    if rocm is not None and rocm >= (7, 1):
        return (_PYTORCH_ROCM71_INDEX, "ROCm 7.1", False)
    if rocm is not None and rocm >= (7, 0):
        return (_PYTORCH_ROCM70_INDEX, "ROCm 7.0", False)
    if arch.startswith("gfx12") or (rocm is not None and rocm >= (6, 4)):
        return (_PYTORCH_ROCM64_INDEX, "ROCm 6.4", False)
    if rocm is not None and rocm >= (6, 3):
        return (_PYTORCH_ROCM63_INDEX, "ROCm 6.3", False)
    if rocm is not None and rocm >= (6, 2):
        return (_PYTORCH_ROCM62_INDEX, "ROCm 6.2", False)
    return (_PYTORCH_ROCM63_INDEX, "ROCm 6.3", False)


def select_pytorch_index(
    gpu_vendor: GpuVendor,
    *,
    cuda_version: str | None = None,
    compute_capability: str | None = None,
    rocm_version: str | None = None,
    gpu_architecture: str | None = None,
    platform_name: str | None = None,
    machine: str | None = None,
) -> tuple[str | None, str, bool]:
    """Select the PyTorch wheel index for the detected GPU vendor or custom override."""
    custom_index = os.environ.get("LORA_STUDIO_PYTORCH_INDEX_URL", "").strip()
    if custom_index:
        return (custom_index, "Custom PyTorch Index", "nightly" in custom_index.lower())

    if gpu_vendor == "nvidia":
        url, label = select_pytorch_cuda_index(
            cuda_version,
            compute_capability,
            machine=machine,
        )
        return (url, label, False)
    if gpu_vendor == "amd":
        return select_pytorch_rocm_index(rocm_version, gpu_architecture, platform_name)
    if gpu_vendor == "apple":
        return (None, "Apple Silicon (Metal MPS)", False)
    return (None, "CPU", False)


def find_git() -> str | None:
    env_git = os.environ.get("LORA_STUDIO_GIT_BIN", "").strip()
    if env_git and Path(env_git).is_file():
        return env_git
    return shutil.which("git")


def resolve_ai_toolkit_dir(custom_path: str | None = None) -> Path | None:
    """Resolve an existing ostris/ai-toolkit checkout directory containing run.py."""
    candidates: list[Path] = []
    if custom_path:
        with contextlib.suppress(ValueError):
            candidates.append(resolve_local_user_path(custom_path))
    env_path = os.environ.get("AI_TOOLKIT_PATH", "").strip()
    if env_path:
        with contextlib.suppress(ValueError):
            candidates.append(resolve_local_user_path(env_path))
    candidates.append(get_ai_toolkit_dir())
    candidates.append(Path.home() / "ai-toolkit")

    for candidate in candidates:
        run_py = candidate / "run.py"
        if run_py.is_file():
            return candidate.resolve()
    return None


def resolve_ai_toolkit_python(engine_dir: Path) -> tuple[Path | None, bool, Path | None]:
    """Resolve the preferred Python interpreter for an ai-toolkit directory.

    Returns ``(python_path, uses_dedicated_venv, venv_dir)`` preferring a dedicated
    ``.venv`` or ``venv`` inside ``engine_dir``, then falling back to the shared ``ml-venv``.
    """
    for venv_name in (".venv", "venv"):
        venv_dir = engine_dir / venv_name
        py = get_venv_python(venv_dir)
        if py is not None:
            return (py, True, venv_dir)

    ml_py = get_ml_python()
    if ml_py is not None:
        return (ml_py, False, get_ml_venv_dir())

    return (None, False, None)


def _site_packages_dir(venv_dir: Path) -> Path | None:
    if sys.platform == "win32":
        candidate = venv_dir / "Lib" / "site-packages"
        return candidate if candidate.is_dir() else None
    for candidate in venv_dir.glob("lib/python*/site-packages"):
        if candidate.is_dir():
            return candidate
    return None


def _scan_venv_packages(venv_dir: Path) -> dict[str, str]:
    """Quickly scan installed packages in a virtualenv without spawning Python."""
    site_packages = _site_packages_dir(venv_dir)
    if site_packages is None:
        return {}

    installed: dict[str, str] = {}
    top_level_dirs: set[str] = set()

    try:
        entries = list(site_packages.iterdir())
    except OSError:
        return {}

    for entry in entries:
        name = entry.name
        if name.endswith(".dist-info") and entry.is_dir():
            dist_stem = name.removesuffix(".dist-info")
            raw_name, sep, fallback_ver = dist_stem.rpartition("-")
            pkg_key = _normalize_pkg_name(raw_name if sep else dist_stem)
            version = fallback_ver if sep else "installed"
            meta = entry / "METADATA"
            if meta.is_file():
                with contextlib.suppress(OSError):
                    for line in meta.read_text(encoding="utf-8", errors="ignore").splitlines():
                        if line.startswith("Version:"):
                            version = line.split(":", 1)[1].strip() or version
                            break
            installed[pkg_key] = version
        elif entry.is_dir() and not name.startswith((".", "_")):
            top_level_dirs.add(_normalize_pkg_name(name))

    for pkg in (*_CORE_TRAINING_PACKAGES, "bitsandbytes"):
        if pkg in installed:
            continue
        aliases = (pkg, *_PACKAGE_DIR_ALIASES.get(pkg, ()))
        if any(_normalize_pkg_name(alias) in top_level_dirs for alias in aliases):
            installed[pkg] = "installed"

    return installed


def write_torch_constraints_file(venv_dir: Path) -> Path | None:
    """Write a constraints file pinning installed torch and ROCm SDK package versions."""
    packages = _scan_venv_packages(venv_dir)
    lines: list[str] = []
    for pkg in ("torch", "torchvision", "torchaudio"):
        ver = packages.get(pkg)
        if ver and ver != "installed":
            lines.append(f"{pkg}=={ver}")
    for pkg in sorted(packages):
        if pkg == "rocm" or pkg.startswith("rocm-sdk-"):
            ver = packages[pkg]
            if ver and ver != "installed":
                lines.append(f"{pkg}=={ver}")
    if not lines:
        return None
    constraints_path = venv_dir / ".lora-studio-torch-constraints.txt"
    constraints_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return constraints_path


def _read_git_commit(engine_dir: Path) -> str | None:
    """Read the short git commit SHA directly from .git/HEAD without spawning git."""
    git_dir = engine_dir / ".git"
    head_file = git_dir / "HEAD"
    if not head_file.is_file():
        return None
    try:
        head_text = head_file.read_text(encoding="utf-8", errors="ignore").strip()
    except OSError:
        return None
    if not head_text:
        return None

    if not head_text.startswith("ref:"):
        return head_text[:8] if re.fullmatch(r"[0-9a-fA-F]{7,40}", head_text) else None

    ref_name = head_text.removeprefix("ref:").strip()
    if not ref_name or ".." in ref_name.replace("\\", "/").split("/"):
        return None

    try:
        git_root = git_dir.resolve()
        ref_path = (git_dir / ref_name).resolve()
        if ref_path.is_relative_to(git_root) and ref_path.is_file():
            sha = ref_path.read_text(encoding="utf-8", errors="ignore").strip()
            if re.fullmatch(r"[0-9a-fA-F]{7,40}", sha):
                return sha[:8]

        packed_refs = git_dir / "packed-refs"
        if packed_refs.is_file():
            for line in packed_refs.read_text(encoding="utf-8", errors="ignore").splitlines():
                if not line or line.startswith(("#", "^")):
                    continue
                parts = line.split()
                if len(parts) >= 2 and parts[1] == ref_name:
                    return parts[0][:8]
    except OSError:
        return None
    return None


def inspect_ai_toolkit_engine(custom_path: str | None = None) -> TrainingEngineHealth:
    """Inspect ostris/ai-toolkit installation & isolated venv readiness."""
    from backend.runners import engine_installer as _pkg

    git_available = _pkg.find_git() is not None
    uv_available = _pkg.find_uv() is not None

    engine_dir = resolve_ai_toolkit_dir(custom_path)
    if engine_dir is None:
        return TrainingEngineHealth(
            installed=False,
            ready=False,
            is_managed=False,
            git_available=git_available,
            uv_available=uv_available,
            missing_packages=list(_CORE_TRAINING_PACKAGES),
        )

    managed_dir = get_ai_toolkit_dir().resolve()
    is_managed = engine_dir == managed_dir
    python_path, uses_dedicated_venv, venv_dir = resolve_ai_toolkit_python(engine_dir)
    packages = _scan_venv_packages(venv_dir) if venv_dir is not None else {}

    torch_version = packages.get("torch")
    torch_installed = torch_version is not None
    torch_cuda, torch_rocm = detect_torch_accelerator(torch_version)
    diffusers_installed = "diffusers" in packages
    transformers_installed = "transformers" in packages
    peft_installed = "peft" in packages
    accelerate_installed = "accelerate" in packages
    bitsandbytes_installed = "bitsandbytes" in packages

    missing = [pkg for pkg in _CORE_TRAINING_PACKAGES if pkg not in packages]
    ready = python_path is not None and len(missing) == 0

    return TrainingEngineHealth(
        installed=True,
        ready=ready,
        is_managed=is_managed,
        engine_path=str(engine_dir),
        python_path=str(python_path) if python_path else None,
        uses_dedicated_venv=uses_dedicated_venv,
        git_commit=_read_git_commit(engine_dir),
        git_available=git_available,
        uv_available=uv_available,
        torch_installed=torch_installed,
        torch_version=torch_version,
        torch_cuda_available=torch_cuda,
        torch_rocm_available=torch_rocm,
        diffusers_installed=diffusers_installed,
        transformers_installed=transformers_installed,
        peft_installed=peft_installed,
        accelerate_installed=accelerate_installed,
        bitsandbytes_installed=bitsandbytes_installed,
        missing_packages=missing,
    )
