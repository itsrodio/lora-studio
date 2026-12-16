from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import Any

from backend.config import get_backend_src_dir
from backend.dataset import service
from backend.dataset.buckets import assign_bucket, bucket_low_res_threshold, low_res_threshold
from backend.dataset.schemas import DatasetItem, UpscaleJobStatus, UpscaleStartRequest
from backend.dataset.worker_base import BaseDatasetWorkerManager
from backend.system.settings import get_app_settings


class UpscaleManager(BaseDatasetWorkerManager[UpscaleJobStatus]):
    status_cls = UpscaleJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "upscale_worker.py"
    job_label = "upscaling"
    manifest_prefix = "lora_studio_upscale"
    item_progress_verb = "Upscaled"
    offline_models = frozenset({"lanczos"})
    cancelled_message = "Upscaling cancelled and VRAM released."
    finished_message = "Upscaling finished."

    async def start(self, dataset_id: str, req: UpscaleStartRequest) -> UpscaleJobStatus:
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

        threshold = req.min_short_side or low_res_threshold(ds.target_resolution)
        if req.only_low_res:
            target_items = [
                it
                for it in all_items
                if min(it.effective_width, it.effective_height)
                < bucket_low_res_threshold(
                    assign_bucket(it.width, it.height, ds.target_resolution, it.crop)[0],
                    threshold,
                )
            ]
        else:
            target_items = all_items

        if not target_items:
            return self._complete_empty(
                dataset_id, req.model, f"No images below {threshold}px require upscaling."
            )

        def _prepare_targets() -> tuple[dict[str, tuple[Path, Path]], list[dict[str, str]]]:
            t_map: dict[str, tuple[Path, Path]] = {}
            m_items: list[dict[str, str]] = []
            for it in target_items:
                target_path, backup_path = service.prepare_managed_edit_target(dataset_id, it)
                t_map[it.id] = (target_path, backup_path)
                m_items.append(
                    {
                        "id": it.id,
                        "source_path": it.source_path,
                        "target_path": str(target_path),
                    }
                )
            return t_map, m_items

        target_map, manifest_items = await asyncio.to_thread(_prepare_targets)
        job_id = uuid.uuid4().hex[:10]
        settings = await asyncio.to_thread(get_app_settings)

        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "scale": req.scale,
            "offline_first": settings.hf_offline_first,
            "items": manifest_items,
        }

        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name=req.model,
            total=len(target_items),
            start_message=f"Starting {req.model} upscaler...",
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
        target_map: dict[str, tuple[Path, Path]] = context
        paths = target_map.get(item_id)
        if paths is None:
            return None
        target_path, backup_path = paths
        return service.commit_modified_item_image(
            dataset_id,
            item_id,
            target_path,
            backup_path,
            clear_crop=False,
        )


upscale_manager = UpscaleManager()
