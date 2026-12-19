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

        default_threshold = low_res_threshold(ds.target_resolution)
        threshold = req.min_short_side or default_threshold
        if req.only_low_res:
            if threshold > default_threshold:
                target_items = [
                    it
                    for it in all_items
                    if min(it.effective_width, it.effective_height) < threshold
                ]
            else:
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

        job_id = uuid.uuid4().hex[:10]

        def _prepare_targets() -> tuple[dict[str, tuple[Path, Path, Path]], list[dict[str, str]]]:
            t_map: dict[str, tuple[Path, Path, Path]] = {}
            m_items: list[dict[str, str]] = []
            for it in target_items:
                target_path, backup_path = service.prepare_managed_edit_target(dataset_id, it)
                staging_path = target_path.with_name(
                    f".staging_{job_id}_{it.id}{target_path.suffix}"
                )
                t_map[it.id] = (staging_path, target_path, backup_path)
                m_items.append(
                    {
                        "id": it.id,
                        "source_path": it.source_path,
                        "target_path": str(staging_path),
                    }
                )
            return t_map, m_items

        target_map, manifest_items = await asyncio.to_thread(_prepare_targets)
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
        target_map: dict[str, tuple[Path, Path, Path]] = context
        paths = target_map.get(item_id)
        if paths is None:
            return None
        staging_path, target_path, backup_path = paths
        if not staging_path.is_file():
            return None
        target_path.parent.mkdir(parents=True, exist_ok=True)
        staging_path.replace(target_path)
        return service.commit_modified_item_image(
            dataset_id,
            item_id,
            target_path,
            backup_path,
            clear_crop=False,
        )

    def _cleanup_context(self, context: Any) -> None:
        if not isinstance(context, dict):
            return
        for entry in context.values():
            if isinstance(entry, tuple) and entry and isinstance(entry[0], Path):
                entry[0].unlink(missing_ok=True)


upscale_manager = UpscaleManager()
