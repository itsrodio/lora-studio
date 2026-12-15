from __future__ import annotations

import asyncio
import contextlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psutil
import yaml
from PIL import Image, ImageDraw, ImageOps

from backend.config import get_engines_dir, get_jobs_dir
from backend.dataset import service as dataset_service
from backend.db import get_conn
from backend.path_safety import safe_subpath
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    terminate_process_tree,
)
from backend.runners.diagnostics import (
    diagnose_training_failure,
    find_cached_base_model,
    resolve_job_log_path,
    safe_read_log_tail,
)
from backend.runners.engine_installer import (
    inspect_ai_toolkit_engine,
    resolve_ai_toolkit_dir,
    resolve_ai_toolkit_python,
)
from backend.runners.presets import BASE_MODELS
from backend.runners.schemas import (
    SampleImage,
    TrainingConfig,
    TrainingDiagnosis,
    TrainingJob,
    TrainingMetricPoint,
    TrainingPhase,
    YamlPreviewResponse,
)
from backend.system.ml_runtime import format_exception
from backend.system.profiler import collect_system_info
from backend.system.settings import build_hf_env

_STEP_LOSS_RE = re.compile(
    r"(?P<step>\d+)\s*/\s*(?P<total>\d+).*?loss[:=\s]+(?P<loss>[0-9]+(?:\.[0-9]+)?(?:e[+-]?\d+)?)",
    re.IGNORECASE,
)
_LR_RE = re.compile(r"lr[:=\s]+(?P<lr>[0-9]+(?:\.[0-9]+)?(?:e[+-]?\d+)?)", re.IGNORECASE)
_IT_PER_SEC_RE = re.compile(r"(?P<rate>[0-9]+(?:\.[0-9]+)?)\s*it/s", re.IGNORECASE)
_SEC_PER_IT_RE = re.compile(r"(?P<rate>[0-9]+(?:\.[0-9]+)?)\s*s/it", re.IGNORECASE)
_STEP_FROM_FILENAME_RE = re.compile(r"(?:step[_-]?|_)(?P<step>\d{2,6})", re.IGNORECASE)
_PCT_RE = re.compile(r"(?P<pct>\d{1,3})%")
_TRANSFER_SIZE_RE = re.compile(
    r"(?P<size>\d+(?:\.\d+)?\s*[KMGT]?i?B(?:\s*/\s*\d+(?:\.\d+)?\s*[KMGT]?i?B)?)"
    r"(?:,\s*(?P<speed>\d+(?:\.\d+)?\s*[KMGT]?i?B/s))?",
    re.IGNORECASE,
)
_FETCHING_FILES_RE = re.compile(
    r"fetching\s+\d+\s+files?.*?(?P<pct>\d{1,3})%.*?(?P<done>\d+/\d+)",
    re.IGNORECASE,
)
_DOWNLOAD_FILE_RE = re.compile(
    r"(?:downloading|reconstructing|model|diffusion|transformer|unet|vae|text_encoder|"
    r"\.safetensors|\.bin|\.pt|\.json)",
    re.IGNORECASE,
)
_TQDM_BAR_RE = re.compile(r"^(?P<label>.*?):\s*\d{1,3}%\|[^|]*\|\s*(?P<count>[^\s\[]+)")


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


_PROGRESS_LINE_PREFIXES: tuple[str, ...] = (
    "downloading bytes:",
    "reconstructing (",
    "fetching ",
    "loading checkpoint shards:",
)


def _progress_line_bucket(line: str) -> str | None:
    lower = line.lstrip().lower()
    for prefix in _PROGRESS_LINE_PREFIXES:
        if lower.startswith(prefix):
            return prefix
    return None


def format_subprocess_exit_error(rc: int, recent_logs: list[str]) -> str:
    """Turn a non-zero ai-toolkit exit code + recent logs into an actionable error message."""
    # Windows STATUS_ACCESS_VIOLATION (0xC0000005) — unsigned or signed 32-bit
    if rc in (3221225477, -1073741819):
        return (
            "ai-toolkit crashed with Windows Access Violation (0xC0000005 / code 3221225477). "
            "On 8–16 GB RAM systems this usually happens when loading or quantizing a large "
            "model (like FLUX 23.8 GB) runs out of system RAM / pagefile. Try SDXL 1.0 Base "
            "or increase Windows virtual memory (pagefile)."
        )
    # Windows STATUS_STACK_BUFFER_OVERRUN (0xC0000409)
    if rc in (3221226505, -1073740791):
        return (
            "ai-toolkit crashed with Windows native fatal error (0xC0000409). "
            "Check VRAM/RAM headroom and GPU driver compatibility."
        )
    # POSIX SIGKILL (OOM killer)
    if rc in (-9, 137):
        return (
            f"ai-toolkit was killed by the OS (exit code {rc}), typically due to running out "
            "of system RAM (OOM killer). Try a smaller model or lower VRAM/RAM preset."
        )

    # Extract last concrete Python/HF error line when present
    for line in reversed(recent_logs[-40:]):
        stripped = line.strip()
        if any(
            token in stripped
            for token in (
                "GatedRepoError:",
                "OutOfMemoryError:",
                "CUDA out of memory",
                "RuntimeError:",
                "ValueError:",
                "OSError:",
                "ModuleNotFoundError:",
                "ImportError:",
                "Error running job:",
            )
        ):
            return f"ai-toolkit exited with code {rc}: {stripped[:260]}"

    return f"ai-toolkit exited with code {rc}"


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip()).strip("_")
    return slug[:60] or "lora_run"


def parse_training_log_line(line: str) -> dict[str, Any] | None:
    """Parse ai-toolkit / tqdm progress lines into structured training telemetry."""
    match = _STEP_LOSS_RE.search(line)
    if not match:
        return None

    step = int(match.group("step"))
    total = int(match.group("total"))
    loss = float(match.group("loss"))

    lr: float | None = None
    lr_match = _LR_RE.search(line)
    if lr_match:
        lr = float(lr_match.group("lr"))

    steps_per_sec: float | None = None
    it_match = _IT_PER_SEC_RE.search(line)
    if it_match:
        steps_per_sec = round(float(it_match.group("rate")), 3)
    else:
        sit_match = _SEC_PER_IT_RE.search(line)
        if sit_match:
            sec_per_it = float(sit_match.group("rate"))
            if sec_per_it > 0:
                steps_per_sec = round(1.0 / sec_per_it, 3)

    return {
        "step": step,
        "total_steps": total,
        "loss": loss,
        "learning_rate": lr,
        "steps_per_sec": steps_per_sec,
    }


def _extract_percent(line: str) -> int | None:
    match = _PCT_RE.search(line)
    if not match:
        return None
    return max(0, min(100, int(match.group("pct"))))


def _format_transfer_suffix(line: str) -> str:
    match = _TRANSFER_SIZE_RE.search(line)
    if not match:
        return ""
    size_part = " ".join(match.group("size").split())
    speed_part = match.group("speed")
    if speed_part:
        return f" ({size_part}, {speed_part})"
    return f" ({size_part})"


def _format_tqdm_phase_message(line: str, fallback_label: str | None = None) -> str:
    """Convert raw tqdm bar lines into a clean '<Label> (<done>/<total>)' summary."""
    match = _TQDM_BAR_RE.match(line)
    if match:
        raw_label = match.group("label").rstrip(".").strip()
        label = fallback_label or raw_label or "Working"
        count = match.group("count").strip()
        return f"{label} ({count})" if count else label
    cleaned = re.sub(r"\|[█▉▊▋▌▍▎▏#\s]+\|", "", line)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return (fallback_label or cleaned)[:110]


def parse_training_phase_line(
    line: str,
    current_step: int = 0,
) -> tuple[TrainingPhase, str, int | None] | None:
    """Detect model download, loading, caching, sampling, and checkpoint-saving phases from logs."""
    stripped = line.strip()
    if not stripped or stripped.startswith(('"', "{", "}", "[", "]")):
        return None
    lower = stripped.lower()

    # 1. Hugging Face / Xet weight downloads (most common before step 1)
    fetch_match = _FETCHING_FILES_RE.search(stripped)
    if fetch_match:
        pct = max(0, min(100, int(fetch_match.group("pct"))))
        done = fetch_match.group("done")
        return ("downloading", f"Fetching base model files ({done})", pct)

    if "reconstructing" in lower or "downloading bytes" in lower or "downloading (" in lower:
        pct = _extract_percent(stripped)
        suffix = _format_transfer_suffix(stripped)
        return ("downloading", f"Downloading base model weights{suffix}", pct)

    if current_step == 0 and "%" in stripped and _DOWNLOAD_FILE_RE.search(stripped):
        has_size_or_bar = "|" in stripped or _TRANSFER_SIZE_RE.search(stripped) is not None
        if has_size_or_bar:
            pct = _extract_percent(stripped)
            suffix = _format_transfer_suffix(stripped)
            return ("downloading", f"Downloading base model weights{suffix}", pct)

    # 2. Caching latents / text embeddings
    if (
        "caching latents" in lower
        or "cache_latents" in lower
        or "caching text" in lower
        or "caching embeddings" in lower
    ):
        pct = _extract_percent(stripped)
        label = (
            "Caching text embeddings"
            if ("text" in lower or "embedding" in lower)
            else "Caching dataset latents"
        )
        return ("caching", _format_tqdm_phase_message(stripped, label), pct)

    # 3. Loading / quantizing base model into VRAM
    if current_step == 0 and any(
        token in lower
        for token in (
            "loading model",
            "loading flux",
            "loading sd",
            "loading transformer",
            "loading unet",
            "loading vae",
            "loading text encoder",
            "loading pipeline components",
            "loading weights",
            "loading checkpoint shards",
            "quantizing",
            "creating lora",
            "create lora network",
            "moving model",
            "preparing model",
            "loading adapter",
        )
    ):
        pct = _extract_percent(stripped)
        return ("loading_model", _format_tqdm_phase_message(stripped), pct)

    # 4. Baseline or mid-training sampling & checkpoint saving
    if (
        "generating baseline samples" in lower
        or "generating images" in lower
        or "generating sample" in lower
    ):
        pct = _extract_percent(stripped)
        return (
            "sampling",
            _format_tqdm_phase_message(stripped, "Generating validation samples"),
            pct,
        )

    if (
        current_step > 0
        and "saving" in lower
        and any(token in lower for token in ("checkpoint", "lora", "safetensors", "model"))
    ):
        return ("saving", "Saving LoRA checkpoint...", None)

    return None


def build_ai_toolkit_yaml(
    config: TrainingConfig,
    dataset_export_dir: str,
    output_dir: str,
) -> YamlPreviewResponse:
    """Translate clean Pydantic TrainingConfig into a valid ostris/ai-toolkit YAML."""
    model_meta = BASE_MODELS[config.base_model]
    model_path = (
        config.custom_model_path or find_cached_base_model(model_meta.hf_repo) or model_meta.hf_repo
    )
    job_slug = _slugify(config.name)
    warnings: list[str] = []

    sys_info = collect_system_info()
    vram_gb = (sys_info.gpus[0].vram_total_mb / 1024.0) if sys_info.gpus else 0.0
    if sys_info.gpus and vram_gb < model_meta.min_vram_gb:
        warnings.append(
            f"{model_meta.name} typically recommends {model_meta.min_vram_gb} GB VRAM "
            f"(detected {vram_gb:.1f} GB). Quantization and low_vram offloading are advised."
        )
    if sys_info.gpus and config.dtype == "bf16" and not sys_info.gpus[0].supports_bf16:
        warnings.append("Detected GPU does not support native bf16; consider switching to fp16.")
    if config.base_model.startswith("flux") and not config.quantize and vram_gb < 22:
        warnings.append("FLUX.1 without quantization usually exceeds 16 GB VRAM.")
    if config.base_model.startswith("flux") and sys_info.memory.total_mb < 22_000:
        ram_gb = sys_info.memory.total_mb / 1024.0
        warnings.append(
            f"FLUX.1 needs ~24 GB system RAM to load & quantize its 23.8 GB transformer "
            f"(detected {ram_gb:.1f} GB RAM). Use SDXL 1.0 Base or increase pagefile size."
        )

    prompts = [p.strip() for p in config.sample_prompts if p.strip()]
    if config.trigger_word.strip():
        tw = config.trigger_word.strip()
        prompts = [p if tw.lower() in p.lower() else f"{tw}, {p}" for p in prompts]

    model_section: dict[str, Any] = {
        "name_or_path": model_path,
        "quantize": config.quantize,
        "low_vram": config.low_vram,
    }
    if model_meta.arch == "flux":
        model_section["is_flux"] = True
        if config.low_vram:
            model_section["layer_offloading"] = True
        if config.base_model == "flux-schnell":
            model_section["assistant_lora_path"] = "ostris/FLUX.1-schnell-training-adapter"
    elif model_meta.arch == "sdxl":
        model_section["is_xl"] = True
    elif model_meta.arch == "sd35":
        model_section["is_v3"] = True
        if config.low_vram:
            model_section["layer_offloading"] = True

    train_section: dict[str, Any] = {
        "batch_size": config.batch_size,
        "steps": config.steps,
        "gradient_accumulation_steps": config.gradient_accumulation,
        "train_unet": True,
        "train_text_encoder": False,
        "gradient_checkpointing": config.gradient_checkpointing,
        "noise_scheduler": "flowmatch" if model_meta.arch in ("flux", "sd35") else "ddpm",
        "optimizer": config.optimizer,
        "lr": config.learning_rate,
        "ema_config": {"use_ema": not config.low_vram, "ema_decay": 0.99},
        "dtype": config.dtype,
    }
    if config.low_vram:
        train_section["skip_first_sample"] = True
    # ai-toolkit replaces unloaded text encoders with FakeTextEncoder, which breaks
    # StableDiffusionXLPipeline sampling (missing text_encoder_2.config.projection_dim).
    if config.cache_text_embeddings and model_meta.arch != "sdxl":
        train_section["cache_text_embeddings"] = True

    if config.resolution:
        sample_height = min(config.resolution) if config.low_vram else max(config.resolution)
    else:
        sample_height = 512 if config.low_vram else 1024
    sample_width = sample_height

    payload = {
        "job": "extension",
        "config": {
            "name": job_slug,
            "process": [
                {
                    "type": "sd_trainer",
                    "training_folder": output_dir,
                    "device": "cuda:0",
                    "trigger_word": config.trigger_word or None,
                    "network": {
                        "type": "lora",
                        "linear": config.lora_rank,
                        "linear_alpha": config.lora_alpha,
                    },
                    "save": {
                        "dtype": "float16",
                        "save_every": config.save_every,
                        "max_step_saves_to_keep": 4,
                    },
                    "datasets": [
                        {
                            "folder_path": dataset_export_dir,
                            "caption_ext": "txt",
                            "caption_dropout_rate": 0.05,
                            "shuffle_tokens": False,
                            "cache_latents_to_disk": True,
                            "resolution": config.resolution,
                        }
                    ],
                    "train": train_section,
                    "model": model_section,
                    "sample": {
                        "sampler": (
                            "flowmatch" if model_meta.arch in ("flux", "sd35") else "euler_a"
                        ),
                        "sample_every": config.sample_every,
                        "width": sample_width,
                        "height": sample_height,
                        "prompts": prompts,
                        "neg": "",
                        "seed": config.seed,
                        "walk_seed": True,
                        "guidance_scale": 4 if model_meta.arch == "flux" else 7,
                        "sample_steps": 4 if config.base_model == "flux-schnell" else 20,
                    },
                }
            ],
        },
        "meta": {
            "name": job_slug,
            "version": "1.0",
        },
    }

    yaml_text = yaml.safe_dump(payload, sort_keys=False, allow_unicode=True)
    return YamlPreviewResponse(yaml_content=yaml_text, warnings=warnings)


def export_dataset_for_training(
    dataset_id: str,
    export_dir: Path,
    trigger_word: str = "",
) -> int:
    """Export non-excluded dataset images (applying custom crops) + .txt captions."""
    export_dir.mkdir(parents=True, exist_ok=True)
    items = [it for it in dataset_service.list_items(dataset_id) if it.status != "excluded"]
    if not items:
        raise ValueError("Dataset has no active images to export.")

    exported = 0
    tw = trigger_word.strip()

    for idx, item in enumerate(items, start=1):
        src = Path(item.source_path)
        if not src.is_file():
            continue

        stem = f"{idx:04d}_{_slugify(src.stem)}"
        ext = (
            src.suffix.lower()
            if src.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
            else ".png"
        )
        dst_img = export_dir / f"{stem}{ext}"

        with Image.open(src) as img:
            img = ImageOps.exif_transpose(img)
            if item.crop is not None:
                left = int(round(item.crop.x * img.width))
                top = int(round(item.crop.y * img.height))
                right = int(round((item.crop.x + item.crop.width) * img.width))
                bottom = int(round((item.crop.y + item.crop.height) * img.height))
                left = max(0, min(left, img.width - 1))
                top = max(0, min(top, img.height - 1))
                right = max(left + 1, min(right, img.width))
                bottom = max(top + 1, min(bottom, img.height))
                img = img.crop((left, top, right, bottom))
            if ext in (".jpg", ".jpeg") and img.mode != "RGB":
                img = img.convert("RGB")
            img.save(dst_img)

        caption = item.caption.strip()
        if tw and tw.lower() not in caption.lower():
            caption = f"{tw}, {caption}" if caption else tw

        (export_dir / f"{stem}.txt").write_text(caption, encoding="utf-8")
        exported += 1

    if exported == 0:
        raise ValueError("No valid source image files could be exported.")
    return exported


def _resolve_ai_toolkit_run_py(custom_path: str | None) -> Path | None:
    engine_dir = resolve_ai_toolkit_dir(custom_path)
    if engine_dir is None:
        return None
    run_py = engine_dir / "run.py"
    return run_py.resolve() if run_py.is_file() else None


_SAMPLE_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
_UPDATABLE_JOB_COLUMNS = frozenset(
    {
        "status",
        "current_step",
        "total_steps",
        "last_loss",
        "steps_per_sec",
        "eta_seconds",
        "output_path",
        "error_message",
        "started_at",
        "finished_at",
    }
)


def _scan_samples(job_id: str, work_dir: Path | None) -> list[SampleImage]:
    if work_dir is None or not work_dir.is_dir():
        return []
    output_dir = work_dir / "output"
    scan_root = output_dir if output_dir.is_dir() else work_dir
    images: list[SampleImage] = []
    for path in sorted(scan_root.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in _SAMPLE_IMAGE_EXTS:
            continue
        try:
            rel_parts = path.relative_to(work_dir).parts
            if rel_parts and rel_parts[0] == "dataset":
                continue
            stat = path.stat()
        except OSError, ValueError:
            continue
        step_match = _STEP_FROM_FILENAME_RE.search(path.stem)
        step = int(step_match.group("step")) if step_match else None
        images.append(
            SampleImage(
                filename=path.name,
                step=step,
                url=f"/api/training/jobs/{job_id}/samples/{path.name}",
                created_at=datetime.fromtimestamp(stat.st_mtime, tz=UTC).isoformat(),
            )
        )
    return images


def _find_latest_safetensors(work_dir: Path | None) -> Path | None:
    if work_dir is None or not work_dir.is_dir():
        return None
    output_dir = work_dir / "output"
    scan_root = output_dir if output_dir.is_dir() else work_dir
    files: list[tuple[float, Path]] = []
    for p in scan_root.rglob("*.safetensors"):
        try:
            if p.is_file():
                files.append((p.stat().st_mtime, p))
        except OSError:
            continue
    if not files:
        return None
    files.sort(key=lambda pair: pair[0], reverse=True)
    return files[0][1]


@dataclass
class _ActiveJob:
    process: subprocess.Popen[str] | None = None
    task: asyncio.Task[None] | None = None
    cancelled: bool = False
    current_step: int = 0
    phase: TrainingPhase | None = None
    phase_message: str | None = None
    phase_progress: int | None = None
    log_path: Path | None = None
    logs: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    lock: threading.Lock = field(default_factory=threading.Lock)


class TrainingManager:
    def __init__(self) -> None:
        self._active: dict[str, _ActiveJob] = {}

    def _broadcast(self, job_id: str, event: dict[str, Any]) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        for queue in list(active.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _row_to_job(self, row: dict[str, Any], include_details: bool = True) -> TrainingJob:
        job_id = row["id"]
        work_dir = Path(row["work_dir"]) if row["work_dir"] else None
        metrics: list[TrainingMetricPoint] = []
        samples: list[SampleImage] = []

        if include_details:
            with get_conn() as conn:
                m_rows = conn.execute(
                    """
                    SELECT step, loss, learning_rate, steps_per_sec, timestamp
                    FROM training_metrics
                    WHERE job_id = ?
                    ORDER BY step ASC, id ASC
                    """,
                    (job_id,),
                ).fetchall()
            metrics = [
                TrainingMetricPoint(
                    step=int(m["step"]),
                    loss=float(m["loss"]),
                    learning_rate=m["learning_rate"],
                    steps_per_sec=m["steps_per_sec"],
                    timestamp=m["timestamp"],
                )
                for m in m_rows
            ]
            samples = _scan_samples(job_id, work_dir)

        artifact = (
            Path(row["output_path"])
            if row["output_path"]
            else (_find_latest_safetensors(work_dir) if include_details else None)
        )
        has_artifact = bool(artifact and artifact.is_file())
        log_path = resolve_job_log_path(work_dir) if include_details else None
        has_log = log_path is not None

        phase: TrainingPhase | None = None
        phase_message: str | None = None
        phase_progress: int | None = None
        active = self._active.get(job_id)
        if active is not None and row["status"] in ("pending", "exporting", "running"):
            with active.lock:
                phase = active.phase
                phase_message = active.phase_message
                phase_progress = active.phase_progress

        diagnosis: TrainingDiagnosis | None = None
        if include_details and row["status"] in ("failed", "stopped"):
            diag_logs: list[str] = []
            if active is not None and active.logs:
                diag_logs = list(active.logs[-200:])
            elif log_path is not None:
                diag_logs = safe_read_log_tail(log_path, max_lines=200)
            diagnosis = diagnose_training_failure(
                row["error_message"],
                diag_logs,
                base_model=str(row["base_model"]),
                status=str(row["status"]),
            )

        return TrainingJob(
            id=job_id,
            dataset_id=row["dataset_id"],
            name=row["name"],
            engine=row["engine"],
            base_model=row["base_model"],
            status=row["status"],
            config=TrainingConfig.model_validate_json(row["config_json"]),
            yaml_config=row["yaml_config"],
            work_dir=row["work_dir"],
            current_step=int(row["current_step"]),
            total_steps=int(row["total_steps"]),
            last_loss=row["last_loss"],
            steps_per_sec=row["steps_per_sec"],
            eta_seconds=row["eta_seconds"],
            phase=phase,
            phase_message=phase_message,
            phase_progress=phase_progress,
            has_artifact=has_artifact,
            artifact_filename=artifact.name if has_artifact and artifact else None,
            has_log=has_log,
            error_message=row["error_message"],
            diagnosis=diagnosis,
            metrics=metrics,
            samples=samples,
            created_at=row["created_at"],
            started_at=row["started_at"],
            finished_at=row["finished_at"],
        )

    def list_jobs(self) -> list[TrainingJob]:
        with get_conn() as conn:
            rows = conn.execute("SELECT * FROM training_jobs ORDER BY created_at DESC").fetchall()
        return [self._row_to_job(dict(r), include_details=True) for r in rows]

    def get_job(self, job_id: str) -> TrainingJob | None:
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM training_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return None
        return self._row_to_job(dict(row), include_details=True)

    def get_sample_path(self, job_id: str, filename: str) -> Path | None:
        safe_name = Path(filename).name
        if safe_name != filename or Path(safe_name).suffix.lower() not in _SAMPLE_IMAGE_EXTS:
            return None
        job = self.get_job(job_id)
        if job is None or not job.work_dir:
            return None
        work_dir = Path(job.work_dir).resolve()
        scan_root = (work_dir / "output") if (work_dir / "output").is_dir() else work_dir
        for path in scan_root.rglob("*"):
            if path.name != safe_name or not path.is_file():
                continue
            try:
                resolved = path.resolve()
                if not resolved.is_relative_to(work_dir):
                    continue
                if resolved.relative_to(work_dir).parts[0] == "dataset":
                    continue
                return resolved
            except OSError, ValueError:
                continue
        return None

    def get_artifact_path(self, job_id: str) -> Path | None:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT output_path, work_dir FROM training_jobs WHERE id = ?", (job_id,)
            ).fetchone()
        if row is None:
            return None
        if row["output_path"]:
            p = Path(row["output_path"])
            if p.is_file():
                return p
        work_dir = Path(row["work_dir"]) if row["work_dir"] else None
        return _find_latest_safetensors(work_dir)

    def get_log_path(self, job_id: str) -> tuple[Path, str] | None:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT name, work_dir FROM training_jobs WHERE id = ?", (job_id,)
            ).fetchone()
        if row is None or not row["work_dir"]:
            return None
        log_path = resolve_job_log_path(Path(row["work_dir"]))
        if log_path is None:
            return None
        return (log_path, f"{_slugify(str(row['name']))}_{job_id}.log")

    def delete_job(self, job_id: str) -> bool:
        active = self._active.get(job_id)
        if active is not None:
            with active.lock:
                proc_running = active.process is not None and active.process.poll() is None
                task_running = active.task is not None and not active.task.done()
            if proc_running or task_running:
                raise RuntimeError("Cannot delete a running training job. Stop it first.")

        with get_conn(immediate=True) as conn:
            row = conn.execute(
                "SELECT status, work_dir FROM training_jobs WHERE id = ?", (job_id,)
            ).fetchone()
            if row is None:
                return False
            if row["status"] in ("pending", "exporting", "running"):
                raise RuntimeError("Cannot delete a running training job. Stop it first.")
            cursor = conn.execute("DELETE FROM training_jobs WHERE id = ?", (job_id,))
            deleted = cursor.rowcount > 0

        if deleted:
            self._active.pop(job_id, None)
            if row["work_dir"]:
                try:
                    work_dir = Path(row["work_dir"]).resolve()
                    jobs_root = get_jobs_dir().resolve()
                    if work_dir.is_relative_to(jobs_root) and work_dir != jobs_root:
                        shutil.rmtree(work_dir, ignore_errors=True)
                except OSError:
                    pass
        return deleted

    def _update_job_fields(self, job_id: str, **fields: Any) -> None:
        if not fields:
            return
        invalid = set(fields) - _UPDATABLE_JOB_COLUMNS
        if invalid:
            raise ValueError(f"Unsupported training_jobs column(s): {', '.join(sorted(invalid))}")
        set_clause = ", ".join(f"{k} = ?" for k in fields)
        values = [*fields.values(), job_id]
        with get_conn() as conn:
            conn.execute(f"UPDATE training_jobs SET {set_clause} WHERE id = ?", values)

    def _record_metric(
        self,
        job_id: str,
        step: int,
        total_steps: int,
        loss: float,
        lr: float | None,
        steps_per_sec: float | None,
    ) -> TrainingMetricPoint:
        ts = _now_iso()
        eta: int | None = None
        if steps_per_sec and steps_per_sec > 0 and total_steps > step:
            eta = int((total_steps - step) / steps_per_sec)

        with get_conn() as conn:
            existing = conn.execute(
                "SELECT id FROM training_metrics WHERE job_id = ? AND step = ? "
                "ORDER BY id DESC LIMIT 1",
                (job_id, step),
            ).fetchone()
            if existing is not None:
                conn.execute(
                    """
                    UPDATE training_metrics
                    SET loss = ?, learning_rate = ?, steps_per_sec = ?, timestamp = ?
                    WHERE id = ?
                    """,
                    (loss, lr, steps_per_sec, ts, int(existing["id"])),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO training_metrics
                        (job_id, step, loss, learning_rate, steps_per_sec, timestamp)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (job_id, step, loss, lr, steps_per_sec, ts),
                )
            conn.execute(
                """
                UPDATE training_jobs
                SET current_step = ?, total_steps = ?, last_loss = ?,
                    steps_per_sec = ?, eta_seconds = ?
                WHERE id = ?
                """,
                (step, total_steps, loss, steps_per_sec, eta, job_id),
            )
        return TrainingMetricPoint(
            step=step,
            loss=loss,
            learning_rate=lr,
            steps_per_sec=steps_per_sec,
            timestamp=ts,
        )

    async def start_job(self, config: TrainingConfig) -> TrainingJob:
        ds = await asyncio.to_thread(dataset_service.get_dataset, config.dataset_id)
        if ds is None:
            raise ValueError("Dataset not found")

        job_id = uuid.uuid4().hex[:12]
        work_dir = get_jobs_dir() / job_id
        dataset_dir = work_dir / "dataset"
        output_dir = work_dir / "output"
        output_dir.mkdir(parents=True, exist_ok=True)

        preview = await asyncio.to_thread(
            build_ai_toolkit_yaml, config, str(dataset_dir), str(output_dir)
        )
        now = _now_iso()

        def _insert_job() -> None:
            with get_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO training_jobs (
                        id, dataset_id, name, engine, base_model, status, config_json,
                        yaml_config, work_dir, current_step, total_steps, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        job_id,
                        config.dataset_id,
                        config.name.strip(),
                        "ai-toolkit",
                        config.base_model,
                        "exporting",
                        config.model_dump_json(),
                        preview.yaml_content,
                        str(work_dir),
                        0,
                        config.steps,
                        now,
                    ),
                )

        await asyncio.to_thread(_insert_job)

        log_path = safe_subpath(work_dir, "train.log")
        with contextlib.suppress(OSError):
            log_path.write_text("", encoding="utf-8")

        active = _ActiveJob(log_path=log_path)
        self._active[job_id] = active
        active.task = asyncio.create_task(
            self._execute_job(
                job_id, config, work_dir, dataset_dir, output_dir, preview.yaml_content
            ),
            name=f"training-{job_id}",
        )

        job = await asyncio.to_thread(self.get_job, job_id)
        assert job is not None
        return job

    async def resume_job(self, job_id: str) -> TrainingJob | None:
        """Resume a stopped/failed job from its latest checkpoint, or re-run it cleanly in-place."""
        job = await asyncio.to_thread(self.get_job, job_id)
        if job is None:
            return None

        if self._is_state_live(self._active.get(job_id)) or job.status in (
            "pending",
            "exporting",
            "running",
        ):
            raise RuntimeError("Training job is already running.")

        if job.status == "completed":
            raise RuntimeError(
                "Completed training runs cannot be resumed in-place. Use Edit & Re-run instead."
            )

        jobs_root = get_jobs_dir()
        work_dir = safe_subpath(jobs_root, Path(job.work_dir).name if job.work_dir else job.id)
        dataset_dir = safe_subpath(work_dir, "dataset")
        output_dir = safe_subpath(work_dir, "output")
        output_dir.mkdir(parents=True, exist_ok=True)

        has_exported_images = dataset_dir.is_dir() and any(
            p.is_file() and p.suffix.lower() in _SAMPLE_IMAGE_EXTS for p in dataset_dir.iterdir()
        )
        if not has_exported_images:
            ds = await asyncio.to_thread(dataset_service.get_dataset, job.dataset_id)
            if ds is None:
                raise ValueError("Source dataset no longer exists.")

        has_checkpoint = (await asyncio.to_thread(_find_latest_safetensors, work_dir)) is not None
        preview = await asyncio.to_thread(
            build_ai_toolkit_yaml, job.config, str(dataset_dir), str(output_dir)
        )

        def _reset_job_for_resume() -> None:
            with get_conn(immediate=True) as conn:
                if not has_checkpoint:
                    conn.execute("DELETE FROM training_metrics WHERE job_id = ?", (job_id,))
                    conn.execute(
                        """
                        UPDATE training_jobs
                        SET status = 'exporting',
                            yaml_config = ?,
                            work_dir = ?,
                            current_step = 0,
                            total_steps = ?,
                            last_loss = NULL,
                            steps_per_sec = NULL,
                            eta_seconds = NULL,
                            output_path = NULL,
                            error_message = NULL,
                            finished_at = NULL
                        WHERE id = ?
                        """,
                        (preview.yaml_content, str(work_dir), job.config.steps, job_id),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE training_jobs
                        SET status = 'exporting',
                            yaml_config = ?,
                            work_dir = ?,
                            total_steps = ?,
                            error_message = NULL,
                            finished_at = NULL
                        WHERE id = ?
                        """,
                        (preview.yaml_content, str(work_dir), job.config.steps, job_id),
                    )

        await asyncio.to_thread(_reset_job_for_resume)

        log_path = safe_subpath(work_dir, "train.log")
        if has_checkpoint:
            with contextlib.suppress(OSError), log_path.open("a", encoding="utf-8") as fh:
                fh.write(f"\n[LoRA Studio] --- Resuming run at {_now_iso()} ---\n")
        else:
            with contextlib.suppress(OSError):
                log_path.write_text("", encoding="utf-8")

        active = _ActiveJob(
            current_step=job.current_step if has_checkpoint else 0,
            log_path=log_path,
        )
        self._active[job_id] = active
        active.task = asyncio.create_task(
            self._execute_job(
                job_id,
                job.config,
                work_dir,
                dataset_dir,
                output_dir,
                preview.yaml_content,
                reuse_existing_export=has_exported_images,
                resuming=has_checkpoint,
            ),
            name=f"training-{job_id}",
        )

        refreshed = await asyncio.to_thread(self.get_job, job_id)
        assert refreshed is not None
        return refreshed

    def _emit_log(self, job_id: str, line: str) -> None:
        active = self._active.get(job_id)
        replaced = False
        if active is not None:
            bucket = _progress_line_bucket(line)
            if (
                bucket is not None
                and active.logs
                and _progress_line_bucket(active.logs[-1]) == bucket
            ):
                active.logs[-1] = line
                replaced = True
            else:
                active.logs.append(line)
                if len(active.logs) > 500:
                    active.logs = active.logs[-500:]
            if not replaced and active.log_path is not None:
                with (
                    contextlib.suppress(OSError),
                    active.log_path.open("a", encoding="utf-8") as fh,
                ):
                    fh.write(line + "\n")
        self._broadcast(job_id, {"type": "log", "line": line, "replace_last": replaced})

    def _set_phase(
        self,
        job_id: str,
        phase: TrainingPhase,
        message: str | None,
        progress: int | None = None,
        preserve_progress_if_none: bool = False,
    ) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        with active.lock:
            effective_progress = progress
            if (
                preserve_progress_if_none
                and effective_progress is None
                and active.phase == phase
                and active.phase_progress is not None
            ):
                effective_progress = active.phase_progress
            if (
                active.phase == phase
                and active.phase_message == message
                and active.phase_progress == effective_progress
            ):
                return
            active.phase = phase
            active.phase_message = message
            active.phase_progress = effective_progress
        self._broadcast(
            job_id,
            {
                "type": "phase",
                "phase": phase,
                "phase_message": message,
                "phase_progress": effective_progress,
            },
        )

    def _maybe_evict_active(self, job_id: str) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        with active.lock:
            done = (
                active.process is None
                and (active.task is None or active.task.done())
                and not active.subscribers
            )
        if done:
            self._active.pop(job_id, None)

    async def _execute_job(
        self,
        job_id: str,
        config: TrainingConfig,
        work_dir: Path,
        dataset_dir: Path,
        output_dir: Path,
        yaml_content: str,
        *,
        reuse_existing_export: bool = False,
        resuming: bool = False,
    ) -> None:
        active = self._active.setdefault(job_id, _ActiveJob())
        try:
            if reuse_existing_export:
                existing_count = sum(
                    1
                    for p in dataset_dir.iterdir()
                    if p.is_file() and p.suffix.lower() in _SAMPLE_IMAGE_EXTS
                )
                self._set_phase(
                    job_id,
                    "exporting",
                    "Reusing exported dataset & cached latents..."
                    if resuming
                    else "Reusing exported dataset...",
                )
                self._emit_log(
                    job_id,
                    f"[LoRA Studio] Reusing {existing_count} exported image(s) in {dataset_dir}",
                )
            else:
                self._set_phase(job_id, "exporting", "Exporting dataset images and captions...")
                self._emit_log(job_id, f"[LoRA Studio] Exporting dataset '{config.dataset_id}'...")
                exported_count = await asyncio.to_thread(
                    export_dataset_for_training,
                    config.dataset_id,
                    dataset_dir,
                    config.trigger_word,
                )
                self._emit_log(
                    job_id,
                    f"[LoRA Studio] Exported {exported_count} image/caption pair(s) "
                    f"to {dataset_dir}",
                )

            with active.lock:
                cancelled_after_export = active.cancelled
            if cancelled_after_export:
                await asyncio.to_thread(
                    self._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
                )
                self._broadcast(job_id, {"type": "status", "status": "stopped"})
                return

            config_file = work_dir / "config.yaml"
            await asyncio.to_thread(config_file.write_text, yaml_content, "utf-8")
            self._emit_log(job_id, f"[LoRA Studio] Wrote ai-toolkit config to {config_file}")

            await asyncio.to_thread(
                self._update_job_fields, job_id, status="running", started_at=_now_iso()
            )
            self._set_phase(
                job_id,
                "training" if config.dry_run else "starting",
                "Running dry-run verification..."
                if config.dry_run
                else "Starting ostris/ai-toolkit & preparing model...",
            )
            self._broadcast(job_id, {"type": "status", "status": "running"})

            if config.dry_run:
                await self._run_dry_run(job_id, config, work_dir, output_dir, active)
                return

            run_py = _resolve_ai_toolkit_run_py(config.ai_toolkit_path)
            if run_py is None:
                err = (
                    "ostris/ai-toolkit was not found. Click 'Install ai-toolkit' in Training "
                    f"Studio to install it into {get_engines_dir() / 'ai-toolkit'} "
                    "(or set AI_TOOLKIT_PATH), or enable Dry-Run Verification to test the pipeline."
                )
                self._emit_log(job_id, f"[Error] {err}")
                await asyncio.to_thread(
                    self._update_job_fields,
                    job_id,
                    status="failed",
                    error_message=err,
                    finished_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
                return

            engine_health = await asyncio.to_thread(
                inspect_ai_toolkit_engine, config.ai_toolkit_path
            )
            resolved_py, uses_dedicated_venv, venv_dir = resolve_ai_toolkit_python(run_py.parent)
            if resolved_py is None or not engine_health.ready:
                missing_str = ", ".join(engine_health.missing_packages)
                detail = (
                    f"Missing required packages: {missing_str}."
                    if missing_str
                    else "No isolated Python environment was found for ai-toolkit."
                )
                err = (
                    f"ostris/ai-toolkit environment at {run_py.parent} is not ready. {detail} "
                    "Use 'Install / Repair Dependencies' in Training Studio."
                )
                self._emit_log(job_id, f"[Error] {err}")
                await asyncio.to_thread(
                    self._update_job_fields,
                    job_id,
                    status="failed",
                    error_message=err,
                    finished_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
                return

            runner_py = str(resolved_py)
            venv_kind = "dedicated ai-toolkit .venv" if uses_dedicated_venv else "shared ml-venv"
            self._emit_log(
                job_id,
                f"[LoRA Studio] Launching ({venv_kind}): {runner_py} {run_py} {config_file}",
            )
            loop = asyncio.get_running_loop()
            rc = await asyncio.to_thread(
                self._run_ai_toolkit_subprocess,
                loop,
                job_id,
                active,
                runner_py,
                venv_dir,
                run_py,
                config_file,
                work_dir,
            )
            artifact = await asyncio.to_thread(_find_latest_safetensors, work_dir)
            with active.lock:
                was_cancelled = active.cancelled
            if was_cancelled:
                await asyncio.to_thread(
                    self._update_job_fields,
                    job_id,
                    status="stopped",
                    output_path=str(artifact) if artifact else None,
                    finished_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "status", "status": "stopped"})
            elif rc == 0:
                await asyncio.to_thread(
                    self._update_job_fields,
                    job_id,
                    status="completed",
                    current_step=config.steps,
                    output_path=str(artifact) if artifact else None,
                    finished_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "status", "status": "completed"})
            else:
                err = format_subprocess_exit_error(rc, list(active.logs))
                self._emit_log(job_id, f"[Error] {err}")
                await asyncio.to_thread(
                    self._update_job_fields,
                    job_id,
                    status="failed",
                    error_message=err,
                    output_path=str(artifact) if artifact else None,
                    finished_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
        except Exception as exc:
            err = format_exception(exc)
            self._emit_log(job_id, f"[Error] {err}")
            await asyncio.to_thread(
                self._update_job_fields,
                job_id,
                status="failed",
                error_message=err,
                finished_at=_now_iso(),
            )
            self._broadcast(job_id, {"type": "status", "status": "failed", "error": err})
        finally:
            with active.lock:
                active.process = None

    def _run_ai_toolkit_subprocess(
        self,
        loop: asyncio.AbstractEventLoop,
        job_id: str,
        active: _ActiveJob,
        runner_py: str,
        venv_dir: Path | None,
        run_py: Path,
        config_file: Path,
        work_dir: Path,
    ) -> int:
        with active.lock:
            if active.cancelled:
                return 0

        env = apply_no_color_env(build_hf_env())
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        if venv_dir is not None:
            env.pop("PYTHONPATH", None)
            env.pop("PYTHONHOME", None)
            env["VIRTUAL_ENV"] = str(venv_dir)
            bin_dir = venv_dir / ("Scripts" if sys.platform == "win32" else "bin")
            if bin_dir.is_dir():
                existing_path = env.get("PATH", "")
                env["PATH"] = (
                    f"{bin_dir}{os.pathsep}{existing_path}" if existing_path else str(bin_dir)
                )

        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc: subprocess.Popen[str] | None = None
        try:
            proc = subprocess.Popen(
                [runner_py, str(run_py), str(config_file)],
                cwd=str(run_py.parent),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=1,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )
            with active.lock:
                if active.cancelled:
                    active.process = None
                    should_abort = True
                else:
                    active.process = proc
                    should_abort = False
            if should_abort:
                terminate_process_tree(proc)
                return 0

            seen_samples: set[str] = set()
            last_sample_scan = 0.0

            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = clean_subprocess_line(raw_line)
                if not line:
                    continue
                with contextlib.suppress(RuntimeError):
                    loop.call_soon_threadsafe(self._emit_log, job_id, line)
                parsed = parse_training_log_line(line)
                if parsed:
                    with active.lock:
                        active.current_step = parsed["step"]
                    point = self._record_metric(
                        job_id,
                        step=parsed["step"],
                        total_steps=parsed["total_steps"],
                        loss=parsed["loss"],
                        lr=parsed["learning_rate"],
                        steps_per_sec=parsed["steps_per_sec"],
                    )
                    with contextlib.suppress(RuntimeError):
                        loop.call_soon_threadsafe(self._set_phase, job_id, "training", None, None)
                        loop.call_soon_threadsafe(
                            self._broadcast,
                            job_id,
                            {
                                "type": "metric",
                                "metric": point.model_dump(),
                                "current_step": parsed["step"],
                                "total_steps": parsed["total_steps"],
                                "steps_per_sec": parsed["steps_per_sec"],
                            },
                        )
                else:
                    with active.lock:
                        cur_step = active.current_step
                    phase_info = parse_training_phase_line(line, cur_step)
                    if phase_info is not None:
                        phase_name, phase_msg, phase_pct = phase_info
                        with contextlib.suppress(RuntimeError):
                            loop.call_soon_threadsafe(
                                self._set_phase,
                                job_id,
                                phase_name,
                                phase_msg,
                                phase_pct,
                                True,
                            )

                now_mono = time.monotonic()
                if now_mono - last_sample_scan >= 2.5 or "sample" in line.lower():
                    last_sample_scan = now_mono
                    for sample in _scan_samples(job_id, work_dir):
                        if sample.filename not in seen_samples:
                            seen_samples.add(sample.filename)
                            with contextlib.suppress(RuntimeError):
                                loop.call_soon_threadsafe(
                                    self._broadcast,
                                    job_id,
                                    {"type": "sample", "sample": sample.model_dump()},
                                )

            # Final sample pass after process exit
            for sample in _scan_samples(job_id, work_dir):
                if sample.filename not in seen_samples:
                    seen_samples.add(sample.filename)
                    with contextlib.suppress(RuntimeError):
                        loop.call_soon_threadsafe(
                            self._broadcast,
                            job_id,
                            {"type": "sample", "sample": sample.model_dump()},
                        )

            return proc.wait()
        finally:
            if proc is not None:
                if proc.poll() is None:
                    terminate_process_tree(proc)
                if proc.stdout is not None:
                    with contextlib.suppress(Exception):
                        proc.stdout.close()
            with active.lock:
                if active.process is proc:
                    active.process = None

    async def _run_dry_run(
        self,
        job_id: str,
        config: TrainingConfig,
        work_dir: Path,
        output_dir: Path,
        active: _ActiveJob,
    ) -> None:
        """Runs a lightweight end-to-end pipeline verification without GPU weights."""
        samples_dir = safe_subpath(output_dir, _slugify(config.name), "samples")
        samples_dir.mkdir(parents=True, exist_ok=True)
        total = config.steps
        num_ticks = 20
        step_inc = max(1, total // num_ticks)

        self._emit_log(job_id, "[Dry-Run] Validated exported dataset and ai-toolkit YAML config.")
        for tick in range(1, num_ticks + 1):
            if active.cancelled:
                await asyncio.to_thread(
                    self._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
                )
                self._broadcast(job_id, {"type": "status", "status": "stopped"})
                return
            await asyncio.sleep(0.25)
            step = min(total, tick * step_inc)
            if tick == num_ticks:
                step = total
            loss = round(
                0.45 * math.exp(-2.1 * (step / max(total, 1))) + 0.045 + 0.012 * math.sin(tick), 4
            )
            rate = 1.85
            remaining = num_ticks - tick
            line = (
                f"{step}/{total} [00:{tick:02d}<00:{remaining:02d}, "
                f"{rate:.2f}it/s, lr: {config.learning_rate:.1e} loss: {loss:.4f}]"
            )
            self._emit_log(job_id, line)
            point = await asyncio.to_thread(
                self._record_metric, job_id, step, total, loss, config.learning_rate, rate
            )
            self._broadcast(
                job_id,
                {
                    "type": "metric",
                    "metric": point.model_dump(),
                    "current_step": step,
                    "total_steps": total,
                    "steps_per_sec": rate,
                },
            )
            if tick in (5, 10, 15, 20):
                sample_file = samples_dir / f"sample_step_{step:05d}.png"
                await asyncio.to_thread(
                    self._create_dry_run_sample, sample_file, config.name, step, loss
                )
                sample = SampleImage(
                    filename=sample_file.name,
                    step=step,
                    url=f"/api/training/jobs/{job_id}/samples/{sample_file.name}",
                    created_at=_now_iso(),
                )
                self._broadcast(job_id, {"type": "sample", "sample": sample.model_dump()})

        # Write a minimal valid safetensors header file (8-byte header len + JSON metadata)
        artifact_path = output_dir / _slugify(config.name) / f"{_slugify(config.name)}.safetensors"
        header = json.dumps(
            {
                "__metadata__": {
                    "lora_studio_dry_run": "true",
                    "base_model": config.base_model,
                    "trigger_word": config.trigger_word,
                    "rank": str(config.lora_rank),
                }
            }
        ).encode("utf-8")
        await asyncio.to_thread(
            artifact_path.write_bytes, len(header).to_bytes(8, "little") + header
        )

        self._emit_log(job_id, f"[Dry-Run] Saved checkpoint artifact: {artifact_path.name}")
        await asyncio.to_thread(
            self._update_job_fields,
            job_id,
            status="completed",
            current_step=total,
            output_path=str(artifact_path),
            finished_at=_now_iso(),
        )
        self._broadcast(job_id, {"type": "status", "status": "completed"})

    @staticmethod
    def _create_dry_run_sample(path: Path, name: str, step: int, loss: float) -> None:
        img = Image.new("RGB", (512, 512), color=(24, 24, 30))
        draw = ImageDraw.Draw(img)
        accent = (80 + (step % 140), 140, 220)
        draw.rectangle([28, 28, 484, 484], outline=accent, width=4)
        draw.text((48, 56), "LoRA Studio Dry-Run Sample", fill=(240, 240, 245))
        draw.text((48, 96), f"Run: {name}", fill=(180, 190, 210))
        draw.text((48, 132), f"Step: {step}", fill=accent)
        draw.text((48, 168), f"Loss: {loss:.4f}", fill=(160, 230, 180))
        img.save(path, format="PNG")

    @staticmethod
    def _is_state_live(state: _ActiveJob | None) -> bool:
        if state is None:
            return False
        with state.lock:
            if state.cancelled:
                return False
            task_alive = state.task is not None and not state.task.done()
            proc_alive = state.process is not None and state.process.poll() is None
            return task_alive or proc_alive

    def _terminate_orphaned_job_processes(self, job_ids: set[str]) -> int:
        """Terminate lingering ai-toolkit subprocesses referencing orphaned jobs on disk."""
        if not job_ids:
            return 0
        jobs_root_str = str(get_jobs_dir().resolve()).lower()
        target_markers = [
            f"{jobs_root_str}{os.sep}{jid.lower()}{os.sep}config.yaml" for jid in job_ids
        ]
        killed = 0
        for proc in psutil.process_iter(["pid", "cmdline"]):
            try:
                cmdline = proc.info.get("cmdline") or []
                joined = " ".join(cmdline).lower()
                if not any(marker in joined for marker in target_markers):
                    continue
                for child in proc.children(recursive=True):
                    with contextlib.suppress(psutil.Error, OSError):
                        child.kill()
                proc.kill()
                killed += 1
            except psutil.Error, OSError:
                continue
        return killed

    def reconcile_orphaned_jobs(self) -> int:
        """Mark stale DB jobs left in active states from a prior process as stopped."""
        now = _now_iso()
        interrupted_msg = "Interrupted because the backend restarted before this run finished."
        with get_conn(immediate=True) as conn:
            rows = conn.execute(
                "SELECT id FROM training_jobs WHERE status IN ('pending', 'exporting', 'running')"
            ).fetchall()
            orphan_ids = [
                str(r["id"])
                for r in rows
                if not self._is_state_live(self._active.get(str(r["id"])))
            ]
            if not orphan_ids:
                return 0
            placeholders = ",".join("?" for _ in orphan_ids)
            conn.execute(
                f"UPDATE training_jobs "
                f"SET status = 'stopped', "
                f"    error_message = COALESCE(error_message, ?), "
                f"    finished_at = COALESCE(finished_at, ?) "
                f"WHERE id IN ({placeholders})",
                [interrupted_msg, now, *orphan_ids],
            )
        self._terminate_orphaned_job_processes(set(orphan_ids))
        for jid in orphan_ids:
            self._active.pop(jid, None)
        return len(orphan_ids)

    def list_active_jobs(self) -> list[TrainingJob]:
        active_ids = [
            job_id for job_id, state in list(self._active.items()) if self._is_state_live(state)
        ]
        if not active_ids:
            return []
        placeholders = ",".join("?" for _ in active_ids)
        with get_conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM training_jobs WHERE id IN ({placeholders}) "
                f"AND status IN ('pending', 'exporting', 'running') ORDER BY created_at DESC",
                active_ids,
            ).fetchall()
        return [self._row_to_job(dict(r), include_details=False) for r in rows]

    async def stop_all_active(self) -> int:
        active_jobs = await asyncio.to_thread(self.list_active_jobs)
        for job in active_jobs:
            await self.stop_job(job.id)
        return len(active_jobs)

    async def stop_job(self, job_id: str) -> TrainingJob | None:
        active = self._active.get(job_id)
        if active is not None:
            with active.lock:
                active.cancelled = True
                proc = active.process
            if proc is not None and proc.poll() is None:
                await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        job = await asyncio.to_thread(self.get_job, job_id)
        if job is None:
            return None
        if job.status in ("pending", "exporting", "running"):
            await asyncio.to_thread(
                self._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
            )
            self._broadcast(job_id, {"type": "status", "status": "stopped"})
        return await asyncio.to_thread(self.get_job, job_id)

    def clear_active_for_tests(self) -> None:
        self._active.clear()

    async def subscribe(self, job_id: str) -> AsyncIterator[str]:
        job = await asyncio.to_thread(self.get_job, job_id)
        if job is None:
            yield f"data: {json.dumps({'type': 'error', 'error': 'Job not found'})}\n\n"
            return

        active = self._active.get(job_id)
        if job.status in ("pending", "exporting", "running") and not self._is_state_live(active):
            await asyncio.to_thread(
                self._update_job_fields,
                job_id,
                status="stopped",
                error_message=job.error_message
                or "Interrupted because the backend restarted before this run finished.",
                finished_at=job.finished_at or _now_iso(),
            )
            refreshed = await asyncio.to_thread(self.get_job, job_id)
            if refreshed is not None:
                job = refreshed
            active = None

        if job.status in ("completed", "stopped", "failed") or active is None:
            if active is not None and active.logs:
                logs_snap = list(active.logs[-300:])
            else:
                work_dir = Path(job.work_dir) if job.work_dir else None
                log_path = resolve_job_log_path(work_dir)
                logs_snap = (
                    await asyncio.to_thread(safe_read_log_tail, log_path, 300)
                    if log_path is not None
                    else []
                )
            snap = json.dumps({"type": "snapshot", "job": job.model_dump(), "logs": logs_snap})
            yield f"data: {snap}\n\n"
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=512)
        active.subscribers.add(queue)
        try:
            snap = json.dumps(
                {"type": "snapshot", "job": job.model_dump(), "logs": active.logs[-300:]}
            )
            yield f"data: {snap}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") == "status" and event.get("status") in (
                        "completed",
                        "stopped",
                        "failed",
                    ):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            active.subscribers.discard(queue)
            self._maybe_evict_active(job_id)


training_manager = TrainingManager()
