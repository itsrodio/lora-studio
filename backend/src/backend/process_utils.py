"""Cross-platform subprocess tree termination helpers."""

from __future__ import annotations

import contextlib
import subprocess
from typing import Any

import psutil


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
