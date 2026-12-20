from __future__ import annotations

from fastapi import APIRouter

from backend.dataset.router.batch import router as batch_router
from backend.dataset.router.datasets import router as datasets_router
from backend.dataset.router.items import router as items_router
from backend.dataset.router.upscale_preview import router as upscale_preview_router
from backend.dataset.router.video_workers import router as video_workers_router
from backend.dataset.router.workers import router as workers_router

router = APIRouter(tags=["datasets"])

router.include_router(datasets_router)
router.include_router(items_router)
router.include_router(batch_router)
router.include_router(workers_router)
router.include_router(video_workers_router)
router.include_router(upscale_preview_router)

__all__ = ["router"]
