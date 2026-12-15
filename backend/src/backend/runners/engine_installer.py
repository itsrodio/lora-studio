from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from backend.config import (
    get_ai_toolkit_dir,
    get_ai_toolkit_python,
    get_ai_toolkit_venv_dir,
    get_engines_dir,
    get_ml_python,
    get_ml_venv_dir,
    get_venv_python,
)
from backend.path_safety import resolve_local_user_path
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    terminate_process_tree,
)
from backend.runners.schemas import TrainingEngineHealth, TrainingEngineInstallStatus
from backend.system.ml_runtime import find_uv, format_exception, resolve_python_312_arg

_DEFAULT_AI_TOOLKIT_REPO = "https://github.com/ostris/ai-toolkit.git"
_PYTORCH_CU128_INDEX = "https://download.pytorch.org/whl/cu128"
_PYTORCH_CU126_INDEX = "https://download.pytorch.org/whl/cu126"
_PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"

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
) -> tuple[str, str]:
    """Choose the best PyTorch CUDA wheel index for the detected NVIDIA driver & GPU."""
    cc = _parse_version_pair(compute_capability)
    cuda = _parse_version_pair(cuda_version)

    if (cc is not None and cc >= (12, 0)) or (cuda is not None and cuda >= (12, 8)):
        return (_PYTORCH_CU128_INDEX, "CUDA 12.8")
    if cuda is not None and cuda >= (12, 6):
        return (_PYTORCH_CU126_INDEX, "CUDA 12.6")
    return (_PYTORCH_CU124_INDEX, "CUDA 12.4")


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
    git_available = find_git() is not None
    uv_available = find_uv() is not None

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
    torch_cuda = bool(torch_version and "+cu" in torch_version)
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
        diffusers_installed=diffusers_installed,
        transformers_installed=transformers_installed,
        peft_installed=peft_installed,
        accelerate_installed=accelerate_installed,
        bitsandbytes_installed=bitsandbytes_installed,
        missing_packages=missing,
    )


class _EngineInstallCancelledError(RuntimeError):
    pass


@dataclass
class _EngineInstallState:
    status: TrainingEngineInstallStatus = field(default_factory=TrainingEngineInstallStatus)
    logs: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    process: subprocess.Popen[str] | None = None
    thread: threading.Thread | None = None
    loop: asyncio.AbstractEventLoop | None = None
    cancelled: bool = False
    cancel_reason: str = "Training engine installation cancelled."
    lock: threading.Lock = field(default_factory=threading.Lock)


class TrainingEngineManager:
    """Clones and provisions ostris/ai-toolkit inside its own isolated uv Python 3.12 venv."""

    def __init__(self) -> None:
        self._state = _EngineInstallState()

    def get_status(self) -> TrainingEngineInstallStatus:
        with self._state.lock:
            return self._state.status.model_copy()

    def get_recent_logs(self, limit: int = 120) -> list[str]:
        with self._state.lock:
            return list(self._state.logs[-limit:])

    def is_installing(self) -> bool:
        with self._state.lock:
            return self._state.status.status == "installing"

    def _emit(self, loop: asyncio.AbstractEventLoop | None, event: dict[str, Any]) -> None:
        if loop is None:
            return

        def _deliver() -> None:
            for q in list(self._state.subscribers):
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(event)

        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_deliver)

    def _append_log(self, loop: asyncio.AbstractEventLoop, line: str) -> None:
        with self._state.lock:
            self._state.logs.append(line)
            if len(self._state.logs) > 400:
                self._state.logs = self._state.logs[-400:]
        self._emit(loop, {"type": "log", "line": line})

    def _update_status(
        self,
        loop: asyncio.AbstractEventLoop,
        *,
        status: str | None = None,
        stage: str | None = None,
        progress: int | None = None,
        message: str | None = None,
        error: str | None = None,
    ) -> dict[str, Any]:
        with self._state.lock:
            if status is not None:
                self._state.status.status = status  # type: ignore[assignment]
            if stage is not None:
                self._state.status.stage = stage
            if progress is not None:
                self._state.status.progress = progress
            if message is not None:
                self._state.status.message = message
            if error is not None:
                self._state.status.error = error
            snap = self._state.status.model_dump()
        self._emit(loop, {"type": "status", "status": snap})
        return snap

    async def start_install(
        self,
        *,
        has_nvidia_gpu: bool = True,
        cuda_version: str | None = None,
        compute_capability: str | None = None,
        update: bool = False,
    ) -> TrainingEngineInstallStatus:
        loop = asyncio.get_running_loop()
        with self._state.lock:
            if self._state.status.status == "installing" or (
                self._state.thread is not None and self._state.thread.is_alive()
            ):
                return self._state.status.model_copy()

            self._state.logs.clear()
            self._state.cancelled = False
            self._state.cancel_reason = "Training engine installation cancelled."
            self._state.loop = loop
            self._state.status = TrainingEngineInstallStatus(
                status="installing",
                stage="preparing",
                progress=3,
                message="Preparing isolated ostris/ai-toolkit environment...",
                error=None,
            )
            thread = threading.Thread(
                target=self._run_install_thread,
                args=(loop, has_nvidia_gpu, cuda_version, compute_capability, update),
                daemon=True,
                name="training-engine-installer",
            )
            self._state.thread = thread
            initial = self._state.status.model_copy()

        thread.start()
        return initial

    def _run_cmd(
        self,
        loop: asyncio.AbstractEventLoop,
        args: list[str],
        *,
        stage: str,
        step_msg: str,
        start_pct: int,
        end_pct: int,
        cwd: Path | None = None,
    ) -> None:
        with self._state.lock:
            if self._state.cancelled:
                raise _EngineInstallCancelledError(self._state.cancel_reason)

        self._update_status(loop, stage=stage, progress=start_pct, message=step_msg)
        self._append_log(loop, f"$ {' '.join(args)}")

        env = apply_no_color_env(dict(os.environ))
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env["GIT_TERMINAL_PROMPT"] = "0"

        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc: subprocess.Popen[str] | None = None
        try:
            proc = subprocess.Popen(
                args,
                cwd=str(cwd) if cwd is not None else None,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )
            with self._state.lock:
                if self._state.cancelled:
                    self._state.process = None
                    should_abort = True
                    reason = self._state.cancel_reason
                else:
                    self._state.process = proc
                    should_abort = False
                    reason = ""
            if should_abort:
                terminate_process_tree(proc)
                raise _EngineInstallCancelledError(reason)

            pct = start_pct
            tail_lines: list[str] = []
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = clean_subprocess_line(raw)
                if not line:
                    continue
                self._append_log(loop, line)
                tail_lines.append(line)
                if len(tail_lines) > 6:
                    tail_lines = tail_lines[-6:]
                if pct < end_pct:
                    pct = min(end_pct, pct + 1)
                    self._update_status(loop, progress=pct, message=line[:140])

            rc = proc.wait()
            with self._state.lock:
                if self._state.cancelled:
                    raise _EngineInstallCancelledError(self._state.cancel_reason)
            if rc != 0:
                detail = " | ".join(line.strip() for line in tail_lines[-3:] if line.strip())
                suffix = f" — {detail}" if detail else ""
                raise RuntimeError(f"Command failed with exit code {rc}{suffix}")
        finally:
            if proc is not None:
                if proc.poll() is None:
                    terminate_process_tree(proc)
                if proc.stdout is not None:
                    with contextlib.suppress(Exception):
                        proc.stdout.close()
            with self._state.lock:
                if self._state.process is proc:
                    self._state.process = None

    def _run_install_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        has_nvidia_gpu: bool,
        cuda_version: str | None,
        compute_capability: str | None,
        update: bool,
    ) -> None:
        from backend.system.profiler import invalidate_environment_cache

        try:
            uv_bin = find_uv()
            if not uv_bin:
                raise RuntimeError(
                    "`uv` binary was not found on PATH. Install uv (https://docs.astral.sh/uv/) "
                    "and restart LoRA Studio."
                )

            git_bin = find_git()
            target_dir = get_ai_toolkit_dir()
            has_checkout = (target_dir / "run.py").is_file()
            is_git_repo = (target_dir / ".git").exists()

            if (not has_checkout or (update and is_git_repo)) and not git_bin:
                raise RuntimeError(
                    "`git` was not found on PATH. Install Git (https://git-scm.com/downloads) "
                    "and restart LoRA Studio."
                )

            repo_url = (
                os.environ.get("LORA_STUDIO_AI_TOOLKIT_REPO", "").strip()
                or _DEFAULT_AI_TOOLKIT_REPO
            )

            # 1. Clone or update ostris/ai-toolkit
            if not has_checkout:
                if target_dir.exists():
                    engines_root = get_engines_dir().resolve()
                    resolved_target = target_dir.resolve()
                    if (
                        resolved_target.is_relative_to(engines_root)
                        and resolved_target != engines_root
                    ):
                        shutil.rmtree(resolved_target, ignore_errors=True)
                assert git_bin is not None
                self._run_cmd(
                    loop,
                    [
                        git_bin,
                        "clone",
                        "--depth",
                        "1",
                        "--recurse-submodules",
                        repo_url,
                        str(target_dir),
                    ],
                    stage="cloning",
                    step_msg="Cloning ostris/ai-toolkit repository...",
                    start_pct=5,
                    end_pct=20,
                )
            elif update and is_git_repo:
                assert git_bin is not None
                self._run_cmd(
                    loop,
                    [git_bin, "-C", str(target_dir), "pull", "--ff-only"],
                    stage="cloning",
                    step_msg="Updating ostris/ai-toolkit repository...",
                    start_pct=5,
                    end_pct=15,
                )
                self._run_cmd(
                    loop,
                    [
                        git_bin,
                        "-C",
                        str(target_dir),
                        "submodule",
                        "update",
                        "--init",
                        "--recursive",
                    ],
                    stage="cloning",
                    step_msg="Updating ai-toolkit submodules...",
                    start_pct=15,
                    end_pct=20,
                )
            else:
                self._append_log(
                    loop, f"[LoRA Studio] Reusing existing ai-toolkit checkout at {target_dir}"
                )
                self._update_status(
                    loop,
                    stage="cloning",
                    progress=20,
                    message="Detected existing ai-toolkit checkout.",
                )

            # 2. Create dedicated Python 3.12 virtualenv inside engines/ai-toolkit/.venv
            venv_dir = get_ai_toolkit_venv_dir(target_dir)
            py_path = get_ai_toolkit_python(target_dir)
            if py_path is None:
                python_arg = resolve_python_312_arg()
                self._run_cmd(
                    loop,
                    [uv_bin, "venv", str(venv_dir), "--python", python_arg],
                    stage="creating_venv",
                    step_msg="Creating isolated Python 3.12 env (engines/ai-toolkit/.venv)...",
                    start_pct=20,
                    end_pct=30,
                )
                py_path = get_ai_toolkit_python(target_dir)
                if py_path is None:
                    raise RuntimeError(f"Failed to locate Python executable inside {venv_dir}")

            # 3. Install PyTorch (CUDA wheel matching driver/GPU on NVIDIA systems, else CPU)
            cuda_index, cuda_label = select_pytorch_cuda_index(cuda_version, compute_capability)
            torch_cmd = [
                uv_bin,
                "pip",
                "install",
                "--python",
                str(py_path),
                "torch",
                "torchvision",
                "torchaudio",
            ]
            if has_nvidia_gpu:
                torch_cmd.extend(["--index-url", cuda_index])

            self._run_cmd(
                loop,
                torch_cmd,
                stage="installing_torch",
                step_msg=(
                    f"Installing PyTorch ({cuda_label})..."
                    if has_nvidia_gpu
                    else "Installing PyTorch (CPU)..."
                ),
                start_pct=30,
                end_pct=60,
            )

            # 4. Install ostris/ai-toolkit requirements.txt
            req_file = target_dir / "requirements.txt"
            if not req_file.is_file():
                raise RuntimeError(f"requirements.txt was not found inside {target_dir}")

            deps_cmd = [uv_bin, "pip", "install", "--python", str(py_path)]
            if has_nvidia_gpu:
                deps_cmd.extend(
                    [
                        "--extra-index-url",
                        cuda_index,
                        "--index-strategy",
                        "unsafe-best-match",
                    ]
                )
            deps_cmd.extend(["-r", str(req_file)])

            self._run_cmd(
                loop,
                deps_cmd,
                stage="installing_deps",
                step_msg="Installing ai-toolkit deps (diffusers, peft, quanto, bitsandbytes)...",
                start_pct=60,
                end_pct=94,
                cwd=target_dir,
            )

            # 5. Verify installation health
            self._update_status(
                loop,
                stage="verifying",
                progress=96,
                message="Verifying ai-toolkit packages and environment...",
            )
            invalidate_environment_cache()
            health = inspect_ai_toolkit_engine()
            if not health.ready:
                missing_str = ", ".join(health.missing_packages) or "unknown packages"
                raise RuntimeError(
                    f"ai-toolkit install finished, but core packages are missing: {missing_str}"
                )

            snap = self._update_status(
                loop,
                status="ready",
                stage="ready",
                progress=100,
                message="ostris/ai-toolkit training engine is installed and ready!",
            )
            self._emit(loop, {"type": "done", "status": snap, "health": health.model_dump()})
        except _EngineInstallCancelledError as exc:
            invalidate_environment_cache()
            msg = str(exc) or "Training engine installation cancelled."
            self._append_log(loop, f"[Cancelled] {msg}")
            snap = self._update_status(
                loop, status="failed", stage="cancelled", message=msg, error="Cancelled"
            )
            self._emit(loop, {"type": "error", "status": snap})
        except Exception as exc:
            invalidate_environment_cache()
            err = format_exception(exc)
            self._append_log(loop, f"[Error] {err}")
            snap = self._update_status(
                loop, status="failed", stage="failed", message=err, error=err
            )
            self._emit(loop, {"type": "error", "status": snap})
        finally:
            with self._state.lock:
                self._state.process = None
                self._state.thread = None

    async def stop_install(
        self, reason: str = "Training engine installation cancelled by user."
    ) -> bool:
        with self._state.lock:
            proc = self._state.process
            installing = self._state.status.status == "installing" or (
                self._state.thread is not None and self._state.thread.is_alive()
            )
            if not installing:
                return False
            self._state.cancelled = True
            self._state.cancel_reason = reason
            loop = self._state.loop
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with self._state.lock:
            self._state.status.status = "failed"
            self._state.status.stage = "cancelled"
            self._state.status.message = reason
            self._state.status.error = "Cancelled"
            snap = self._state.status.model_dump()
        self._emit(loop or asyncio.get_running_loop(), {"type": "error", "status": snap})
        return True

    def reset_for_tests(self) -> None:
        with self._state.lock:
            self._state.status = TrainingEngineInstallStatus()
            self._state.logs.clear()
            self._state.cancelled = False
            self._state.process = None

    async def subscribe(self) -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._state.subscribers.add(queue)
        try:
            with self._state.lock:
                status_snap = self._state.status.model_dump()
                logs_snap = list(self._state.logs[-120:])
                current_status = self._state.status.status
            snap = {
                "type": "snapshot",
                "status": status_snap,
                "logs": logs_snap,
            }
            yield f"data: {json.dumps(snap, ensure_ascii=False)}\n\n"
            if current_status in ("idle", "ready", "failed"):
                return
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") in ("done", "error"):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self._state.subscribers.discard(queue)


training_engine_manager = TrainingEngineManager()
