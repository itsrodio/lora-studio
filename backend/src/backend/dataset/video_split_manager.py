"""Subprocess manager for FFmpeg scene-cut splitting."""

from __future__ import annotations

import asyncio
import shutil
import uuid
from pathlib import Path
from typing import Any

from backend.config import get_backend_src_dir, get_uploads_dir
from backend.dataset import service
from backend.dataset.schemas import (
    DatasetItem,
    DatasetItemUpdate,
    VideoSceneSplitJobStatus,
    VideoSceneSplitStartRequest,
)
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.dataset.worker_base import BaseDatasetWorkerManager
from backend.db import get_conn
from backend.path_safety import safe_subpath


class VideoSplitManager(BaseDatasetWorkerManager[VideoSceneSplitJobStatus]):
    status_cls = VideoSceneSplitJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "video_split_worker.py"
    job_label = "scene split"
    manifest_prefix = "lora_studio_vsplit"
    item_progress_verb = "Scanned"
    offline_models = frozenset({"ffmpeg_scene"})
    cancelled_message = "Scene split cancelled."
    finished_message = "Scene split finished."

    async def start(
        self, dataset_id: str, req: VideoSceneSplitStartRequest
    ) -> VideoSceneSplitJobStatus:
        self._check_not_running(dataset_id)

        ds = await asyncio.to_thread(service.get_dataset, dataset_id)
        if ds is None:
            raise service.DatasetNotFoundError("Dataset not found")
        if ds.modality != "video":
            raise ValueError("Scene Split is only supported for Video LoRA projects.")
        if req.max_clip_sec is not None and req.max_clip_sec < req.min_clip_sec:
            raise ValueError("Max clip duration must be greater than or equal to min duration.")

        ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
        if not ffmpeg_exe:
            raise RuntimeError("FFmpeg is not available to split video clips.")

        all_items = [
            it
            for it in await asyncio.to_thread(service.list_items, dataset_id)
            if it.status != "excluded" and it.media_type == "video"
        ]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            target_items = [it for it in all_items if it.id in selected]
        elif req.only_long_clips:
            target_items = [
                it
                for it in all_items
                if (it.effective_duration_sec or it.duration_sec or 0.0)
                >= req.min_source_duration_sec
            ]
        else:
            target_items = all_items

        if not target_items:
            return self._complete_empty(
                dataset_id, "ffmpeg_scene", "No video clips match the scene split criteria."
            )

        job_id = uuid.uuid4().hex[:10]
        output_dir = safe_subpath(get_uploads_dir(), dataset_id, f"split_{job_id}")
        manifest_items: list[dict[str, Any]] = []
        source_captions: dict[str, str] = {}
        for it in target_items:
            dur = it.duration_sec or 0.0
            start_sec = max(0.0, it.trim_start_sec or 0.0)
            end_sec = (
                min(dur, it.trim_end_sec)
                if it.trim_end_sec is not None and it.trim_end_sec > start_sec
                else dur
            )
            if end_sec - start_sec < 0.2:
                continue
            manifest_items.append(
                {
                    "id": it.id,
                    "filename": it.filename,
                    "source_path": it.source_path,
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                }
            )
            source_captions[it.id] = it.caption

        if not manifest_items:
            return self._complete_empty(
                dataset_id, "ffmpeg_scene", "Selected clips have no valid duration to split."
            )

        context = {
            "target_resolution": ds.target_resolution,
            "output_dir": output_dir,
            "source_action": req.source_action,
            "copy_caption": req.copy_caption,
            "source_captions": source_captions,
        }
        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "output_dir": str(output_dir),
            "threshold": req.threshold,
            "min_clip_sec": req.min_clip_sec,
            "max_clip_sec": req.max_clip_sec,
            "ffmpeg_exe": ffmpeg_exe,
            "items": manifest_items,
        }
        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name="ffmpeg_scene",
            total=len(manifest_items),
            start_message="Starting FFmpeg scene split worker...",
            manifest=manifest,
            context=context,
        )

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        item_id = str(payload["item_id"])
        raw_paths = payload.get("created_paths") or []
        output_dir: Path = context["output_dir"].resolve()
        target_resolution: int = context["target_resolution"]
        source_action: str = context["source_action"]
        copy_caption: bool = context["copy_caption"]
        parent_caption = str(context["source_captions"].get(item_id, "")).strip()

        with get_conn() as conn:
            rows = conn.execute(
                "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
                (dataset_id,),
            ).fetchall()
        existing_paths = {row["source_path"] for row in rows}

        created_items: list[DatasetItem] = []
        for raw_path in raw_paths:
            candidate = Path(str(raw_path)).resolve()
            if not candidate.is_relative_to(output_dir) or not candidate.is_file():
                continue
            item, _err = service.ingest_video_file(
                dataset_id, target_resolution, candidate, existing_paths
            )
            if item is not None:
                if copy_caption and parent_caption:
                    updated = service.update_item(
                        dataset_id, item.id, DatasetItemUpdate(caption=parent_caption)
                    )
                    if updated is not None:
                        item = updated
                created_items.append(item)

        if created_items:
            if source_action == "exclude":
                service.update_item(dataset_id, item_id, DatasetItemUpdate(status="excluded"))
            elif source_action == "delete":
                service.delete_items(dataset_id, [item_id])
            return created_items[-1]

        return service.get_item(dataset_id, item_id)

    def _cleanup_context(self, context: Any) -> None:
        if not isinstance(context, dict):
            return
        output_dir = context.get("output_dir")
        if isinstance(output_dir, Path) and output_dir.is_dir():
            try:
                if not any(output_dir.iterdir()):
                    shutil.rmtree(output_dir, ignore_errors=True)
            except OSError:
                pass


video_split_manager = VideoSplitManager()
