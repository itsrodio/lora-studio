from __future__ import annotations

import asyncio
import uuid
from typing import Any

from backend.config import get_backend_src_dir
from backend.dataset import service
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.schemas import (
    AutotagJobStatus,
    AutotagStartRequest,
    DatasetItem,
    DatasetItemUpdate,
)
from backend.dataset.worker_base import (
    BaseDatasetWorkerManager,
)
from backend.dataset.worker_base import (
    format_tqdm_status as _format_tqdm_status,
)
from backend.system.settings import get_app_settings

_WD14_MODELS = frozenset({"wd14_swinv2", "wd14_eva02"})

__all__ = ["AutotagManager", "autotag_manager", "_format_tqdm_status"]


class AutotagManager(BaseDatasetWorkerManager[AutotagJobStatus]):
    status_cls = AutotagJobStatus
    worker_script = get_backend_src_dir() / "backend" / "workers" / "autotag_worker.py"
    job_label = "auto-tagging"
    manifest_prefix = "lora_studio_autotag"
    item_progress_verb = "Processed"
    offline_models = frozenset({"heuristic"})
    cancelled_message = "Auto-tagging cancelled and VRAM released."
    finished_message = "Auto-tagging finished."

    async def start(self, dataset_id: str, req: AutotagStartRequest) -> AutotagJobStatus:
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
            all_items
            if req.overwrite_existing
            else [it for it in all_items if not it.caption.strip()]
        )

        if not target_items:
            return self._complete_empty(
                dataset_id, req.model, "All selected images already have captions."
            )

        job_id = uuid.uuid4().hex[:10]
        trigger_word = req.trigger_word if req.trigger_word is not None else ds.trigger_word
        settings = await asyncio.to_thread(get_app_settings)

        effective_strip_phrases: list[str] = []
        if req.clean_vlm_filler and req.model not in _WD14_MODELS:
            effective_strip_phrases.extend(DEFAULT_VLM_BLACKLIST)
        effective_strip_phrases.extend(p.strip() for p in req.strip_phrases if p.strip())

        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "quantization": req.quantization,
            "prompt_style": req.prompt_style,
            "trigger_word": trigger_word,
            "custom_prompt": (req.custom_prompt or "").strip(),
            "ignore_traits": (req.ignore_traits or "").strip(),
            "strip_phrases": effective_strip_phrases,
            "wd14_general_threshold": req.wd14_general_threshold,
            "wd14_character_threshold": req.wd14_character_threshold,
            "wd14_replace_underscores": req.wd14_replace_underscores,
            "wd14_include_character_tags": req.wd14_include_character_tags,
            "wd14_include_rating_tags": req.wd14_include_rating_tags,
            "offline_first": settings.hf_offline_first,
            "items": [
                {
                    "id": it.id,
                    "source_path": it.source_path,
                    "crop": it.crop.model_dump() if it.crop is not None else None,
                }
                for it in target_items
            ],
        }

        return self._launch_worker(
            dataset_id=dataset_id,
            job_id=job_id,
            model_name=req.model,
            total=len(target_items),
            start_message=f"Starting isolated {req.model} worker...",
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


autotag_manager = AutotagManager()
