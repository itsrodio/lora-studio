"""Subprocess manager for FFmpeg frame-rate resampling."""

from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import Any

from backend.config import get_backend_src_dir
from backend.dataset import service
from backend.dataset.schemas import (
    DatasetItem,
    VideoResampleFpsJobStatus,
    VideoResampleFpsStartRequest,
)
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.dataset.worker_base import BaseDatasetWorkerManager


class VideoFpsManager(BaseDatasetWorkerManager[VideoResampleFpsJobStatus]):
    status_cls = VideoResampleFpsJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "video_fps_worker.py"
    job_label = "FPS resampling"
    manifest_prefix = "lora_studio_vfps"
    item_progress_verb = "Resampled"
    offline_models = frozenset({"ffmpeg_fps"})
    cancelled_message = "FPS resampling cancelled."
    finished_message = "FPS resampling finished."

    async def start(
        self, dataset_id: str, req: VideoResampleFpsStartRequest
    ) -> VideoResampleFpsJobStatus:
        self._check_not_running(dataset_id)

        ds = await asyncio.to_thread(service.get_dataset, dataset_id)
        if ds is None:
            raise service.DatasetNotFoundError("Dataset not found")
        if ds.modality != "video":
            raise ValueError("Resample FPS is only supported for Video LoRA projects.")

        ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
        if not ffmpeg_exe:
            raise RuntimeError("FFmpeg is not available to resample video clips.")

        all_items = [
            it
            for it in await asyncio.to_thread(service.list_items, dataset_id)
            if it.status != "excluded" and it.media_type == "video"
        ]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            all_items = [it for it in all_items if it.id in selected]

        if req.only_mismatched:
            target_items = [
                it for it in all_items if it.fps is None or abs(it.fps - req.target_fps) > 0.5
            ]
        else:
            target_items = all_items

        if not target_items:
            return self._complete_empty(
                dataset_id,
                "ffmpeg_fps",
                f"All selected clips already match {req.target_fps:g} fps.",
            )

        job_id = uuid.uuid4().hex[:10]

        def _prepare_targets() -> tuple[dict[str, tuple[Path, Path, Path]], list[dict[str, Any]]]:
            t_map: dict[str, tuple[Path, Path, Path]] = {}
            m_items: list[dict[str, Any]] = []
            for it in target_items:
                target_path, backup_path = service.prepare_managed_edit_target(dataset_id, it)
                staging_path = target_path.with_name(
                    f".staging_{job_id}_{it.id}{target_path.suffix}"
                )
                t_map[it.id] = (staging_path, target_path, backup_path)
                start_sec: float | None = None
                end_sec: float | None = None
                if req.apply_trim and it.is_trimmed:
                    dur = it.duration_sec or 0.0
                    start_sec = max(0.0, it.trim_start_sec or 0.0)
                    end_sec = min(dur, it.trim_end_sec) if it.trim_end_sec is not None else dur
                m_items.append(
                    {
                        "id": it.id,
                        "filename": it.filename,
                        "source_path": it.source_path,
                        "target_path": str(staging_path),
                        "start_sec": start_sec,
                        "end_sec": end_sec,
                    }
                )
            return t_map, m_items

        target_map, manifest_items = await asyncio.to_thread(_prepare_targets)
        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "target_fps": req.target_fps,
            "ffmpeg_exe": ffmpeg_exe,
            "items": manifest_items,
        }
        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name="ffmpeg_fps",
            total=len(manifest_items),
            start_message=f"Starting FFmpeg FPS resampler ({req.target_fps:g} fps)...",
            manifest=manifest,
            context=target_map,
        )

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        item_id = str(payload["item_id"])
        target_map: dict[str, tuple[Path, Path, Path]] = context
        paths = target_map.get(item_id)
        if paths is None:
            return None
        staging_path, target_path, backup_path = paths
        if not staging_path.is_file():
            return None
        target_path.parent.mkdir(parents=True, exist_ok=True)
        staging_path.replace(target_path)
        return service.commit_modified_video_item(dataset_id, item_id, target_path, backup_path)

    def _cleanup_context(self, context: Any) -> None:
        if not isinstance(context, dict):
            return
        for entry in context.values():
            if isinstance(entry, tuple) and entry and isinstance(entry[0], Path):
                entry[0].unlink(missing_ok=True)


video_fps_manager = VideoFpsManager()
