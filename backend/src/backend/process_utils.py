"""Cross-platform subprocess helpers (tree termination, ANSI log sanitization)."""

from __future__ import annotations

import contextlib
import re
import subprocess
from typing import Any

import psutil

# Linear-time ANSI / terminal control stripping patterns (ReDoS-safe)
_ANSI_OSC_RE = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
_ANSI_CSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
_ANSI_SINGLE_RE = re.compile(r"\x1b[@-Z\\-_]")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


_INHERITED_PYTHON_ENV_VARS: tuple[str, ...] = (
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
    "CONDA_DEFAULT_ENV",
    "PYTHONHOME",
    "PYTHONPATH",
)


def strip_inherited_python_env(env: dict[str, str]) -> dict[str, str]:
    """Strip parent virtualenv/conda variables so subprocesses do not inherit host envs."""
    for key in _INHERITED_PYTHON_ENV_VARS:
        env.pop(key, None)
    return env


def apply_no_color_env(env: dict[str, str]) -> dict[str, str]:
    """Configure subprocess environment variables to disable ANSI color & cursor sequences."""
    env["NO_COLOR"] = "1"
    env["CLICOLOR"] = "0"
    env["CLICOLOR_FORCE"] = "0"
    env["FORCE_COLOR"] = "0"
    env["UV_NO_COLOR"] = "1"
    env["TERM"] = "dumb"
    return env


def clean_subprocess_line(raw_line: str) -> str:
    """Strip ANSI escape codes, cursor moves, and carriage-return overwrites from a log line."""
    # Handle tqdm / progress bars that overwrite via '\r' within a single line
    if "\r" in raw_line:
        parts = [p for p in raw_line.split("\r") if p.strip()]
        text = parts[-1] if parts else ""
    else:
        text = raw_line

    text = _ANSI_OSC_RE.sub("", text)
    text = _ANSI_CSI_RE.sub("", text)
    text = _ANSI_SINGLE_RE.sub("", text)
    text = _CONTROL_CHARS_RE.sub("", text)
    return text.rstrip()


def terminate_process_tree(proc: subprocess.Popen[Any] | None, timeout: float = 5.0) -> None:
    """Gracefully terminate a subprocess and all its descendants, then force-kill survivors."""
    if proc is None:
        return

    if proc.poll() is not None:
        with contextlib.suppress(Exception):
            proc.wait(timeout=0.5)
        return

    children: list[psutil.Process] = []
    parent: psutil.Process | None = None
    with contextlib.suppress(psutil.Error, OSError):
        parent = psutil.Process(proc.pid)
        children = parent.children(recursive=True)

    # 1. Request graceful termination (children first, then parent)
    for child in children:
        with contextlib.suppress(psutil.Error, OSError):
            child.terminate()
    with contextlib.suppress(OSError):
        proc.terminate()

    # 2. Wait for children + parent
    targets: list[psutil.Process] = [*children]
    if parent is not None:
        targets.append(parent)
    alive: list[psutil.Process] = []
    if targets:
        with contextlib.suppress(psutil.Error, OSError):
            _, alive = psutil.wait_procs(targets, timeout=timeout)
    else:
        with contextlib.suppress(subprocess.TimeoutExpired):
            proc.wait(timeout=timeout)

    # 3. Force-kill any remaining survivors and always reap the Popen handle
    for survivor in alive:
        with contextlib.suppress(psutil.Error, OSError):
            survivor.kill()
    if alive:
        with contextlib.suppress(psutil.Error, OSError):
            psutil.wait_procs(alive, timeout=2.0)

    if proc.poll() is None:
        with contextlib.suppress(OSError):
            proc.kill()
    with contextlib.suppress(Exception):
        proc.wait(timeout=2.0)
