from __future__ import annotations

import asyncio
import uuid
from typing import Any

from backend.config import get_backend_src_dir
from backend.dataset import service
from backend.dataset.schemas import (
    AutoCropJobStatus,
    AutoCropStartRequest,
    CropBox,
    DatasetItem,
    DatasetItemUpdate,
)
from backend.dataset.worker_base import BaseDatasetWorkerManager
from backend.system.settings import get_app_settings


class AutoCropManager(BaseDatasetWorkerManager[AutoCropJobStatus]):
    status_cls = AutoCropJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "autocrop_worker.py"
    job_label = "auto-crop"
    manifest_prefix = "lora_studio_autocrop"
    item_progress_verb = "Auto-cropped"
    offline_models = frozenset({"heuristic"})
    cancelled_message = "Auto-crop cancelled and VRAM released."
    finished_message = "Auto-crop finished."

    async def start(self, dataset_id: str, req: AutoCropStartRequest) -> AutoCropJobStatus:
        self._check_not_running(dataset_id)

        ds = await asyncio.to_thread(service.get_dataset, dataset_id)
        if ds is None:
            raise service.DatasetNotFoundError("Dataset not found")

        all_items = [
            it
            for it in await asyncio.to_thread(service.list_items, dataset_id)
            if it.status != "excluded"
        ]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            all_items = [it for it in all_items if it.id in selected]

        target_items = (
            all_items if req.overwrite_existing else [it for it in all_items if it.crop is None]
        )

        if not target_items:
            return self._complete_empty(
                dataset_id, req.model, "All selected images already have crop frames."
            )

        job_id = uuid.uuid4().hex[:10]
        settings = await asyncio.to_thread(get_app_settings)
        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "aspect": req.aspect,
            "framing_preset": req.framing_preset,
            "confidence_threshold": req.confidence_threshold,
            "subject_prompt": req.subject_prompt,
            "padding": req.padding,
            "offline_first": settings.hf_offline_first,
            "items": [
                {
                    "id": it.id,
                    "source_path": it.source_path,
                    "width": it.width,
                    "height": it.height,
                }
                for it in target_items
            ],
        }

        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name=req.model,
            total=len(target_items),
            start_message=f"Starting {req.model} auto-crop worker...",
            manifest=manifest,
        )

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        item_id = str(payload["item_id"])
        crop = CropBox.model_validate(payload["crop"])
        return service.update_item(
            dataset_id,
            item_id,
            DatasetItemUpdate(crop=crop, clear_crop=False),
        )


autocrop_manager = AutoCropManager()
