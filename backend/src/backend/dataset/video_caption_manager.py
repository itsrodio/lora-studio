"""Subprocess manager for multi-frame video captioning."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

from backend.config import get_backend_src_dir
from backend.dataset import service
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.schemas import (
    DatasetItem,
    DatasetItemUpdate,
    VideoCaptionJobStatus,
    VideoCaptionStartRequest,
)
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.dataset.worker_base import BaseDatasetWorkerManager
from backend.system.settings import get_app_settings


class VideoCaptionManager(BaseDatasetWorkerManager[VideoCaptionJobStatus]):
    status_cls = VideoCaptionJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "video_caption_worker.py"
    job_label = "video captioning"
    manifest_prefix = "lora_studio_vcap"
    item_progress_verb = "Captioned"
    offline_models = frozenset({"heuristic"})
    cancelled_message = "Video captioning cancelled and VRAM released."
    finished_message = "Video captioning finished."

    async def start(self, dataset_id: str, req: VideoCaptionStartRequest) -> VideoCaptionJobStatus:
        self._check_not_running(dataset_id)

        ds = await asyncio.to_thread(service.get_dataset, dataset_id)
        if ds is None:
            raise service.DatasetNotFoundError("Dataset not found")
        if ds.modality != "video":
            raise ValueError("Video Captioning is only supported for Video LoRA projects.")

        ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
        if not ffmpeg_exe:
            raise RuntimeError("FFmpeg is not available to sample video frames.")

        all_items = [
            it
            for it in await asyncio.to_thread(service.list_items, dataset_id)
            if it.status != "excluded" and it.media_type == "video"
        ]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            all_items = [it for it in all_items if it.id in selected]

        target_items = (
            all_items
            if req.overwrite_existing
            else [it for it in all_items if not it.caption.strip()]
        )
        if not target_items:
            return self._complete_empty(
                dataset_id, req.model, "All selected video clips already have captions."
            )

        job_id = uuid.uuid4().hex[:10]
        trigger_word = req.trigger_word if req.trigger_word is not None else ds.trigger_word
        settings = await asyncio.to_thread(get_app_settings)

        effective_strip_phrases: list[str] = []
        if req.clean_vlm_filler:
            effective_strip_phrases.extend(DEFAULT_VLM_BLACKLIST)
        effective_strip_phrases.extend(p.strip() for p in req.strip_phrases if p.strip())

        manifest_items: list[dict[str, Any]] = []
        for it in target_items:
            dur = it.duration_sec or 1.0
            if req.use_trim_range and it.is_trimmed:
                start_sec = max(0.0, it.trim_start_sec or 0.0)
                end_sec = (
                    min(dur, it.trim_end_sec)
                    if it.trim_end_sec is not None and it.trim_end_sec > start_sec
                    else dur
                )
            else:
                start_sec = 0.0
                end_sec = dur
            manifest_items.append(
                {
                    "id": it.id,
                    "filename": it.filename,
                    "source_path": it.source_path,
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                }
            )

        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "quantization": req.quantization,
            "prompt_style": req.prompt_style,
            "frame_count": req.frame_count,
            "sampling_strategy": req.sampling_strategy,
            "trigger_word": trigger_word,
            "custom_prompt": (req.custom_prompt or "").strip(),
            "ignore_traits": (req.ignore_traits or "").strip(),
            "strip_phrases": effective_strip_phrases,
            "offline_first": settings.hf_offline_first,
            "ffmpeg_exe": ffmpeg_exe,
            "items": manifest_items,
        }
        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name=req.model,
            total=len(manifest_items),
            start_message=f"Starting isolated {req.model} video captioner...",
            manifest=manifest,
        )

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        item_id = str(payload["item_id"])
        caption = str(payload["caption"])
        return service.update_item(dataset_id, item_id, DatasetItemUpdate(caption=caption))


video_caption_manager = VideoCaptionManager()
