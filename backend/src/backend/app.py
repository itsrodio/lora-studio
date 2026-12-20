from __future__ import annotations

import asyncio
import contextlib
import os
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import APP_NAME, APP_VERSION
from backend.dataset.autocrop_manager import autocrop_manager
from backend.dataset.autotag_manager import autotag_manager
from backend.dataset.router import router as dataset_router
from backend.dataset.service.video_edit import shutdown_keyframe_sessions
from backend.dataset.thumbnails import shutdown_thumbnail_executor
from backend.dataset.upscale_manager import upscale_manager
from backend.dataset.upscale_preview_manager import upscale_preview_manager
from backend.dataset.video_caption_manager import video_caption_manager
from backend.dataset.video_fps_manager import video_fps_manager
from backend.dataset.video_media import shutdown_video_media_executor
from backend.dataset.video_split_manager import video_split_manager
from backend.db import init_db
from backend.runners.ai_toolkit import training_manager
from backend.runners.compare.manager import training_comparison_manager
from backend.runners.engine_installer import training_engine_manager
from backend.runners.router import router as training_router
from backend.system.auth import ApiTokenAuthMiddleware
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.models import ensure_initial_model_discovery
from backend.system.router import router as system_router

_LOCAL_ORIGIN_REGEX = r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$|^tauri://localhost$|^https?://tauri\.localhost$"


def _extra_cors_origins() -> list[str]:
    raw = os.environ.get("LORA_STUDIO_CORS_ORIGINS", "")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    upscale_preview_manager.cleanup_orphaned_previews()
    training_manager.reconcile_orphaned_jobs()
    discovery_cancel = threading.Event()
    discovery_task: asyncio.Task[None] | None = None
    if os.environ.get("LORA_STUDIO_DISABLE_AUTO_DISCOVERY") != "1":
        discovery_task = asyncio.create_task(
            asyncio.to_thread(ensure_initial_model_discovery, discovery_cancel)
        )
    try:
        yield
    finally:
        discovery_cancel.set()
        if discovery_task is not None:
            discovery_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await asyncio.wait_for(discovery_task, timeout=3.0)
        await asyncio.gather(
            training_manager.stop_all_active(),
            training_comparison_manager.stop_all_active(),
            autotag_manager.stop_all_active(),
            autocrop_manager.stop_all_active(),
            upscale_manager.stop_all_active(),
            upscale_preview_manager.stop_all_active(),
            video_split_manager.stop_all_active(),
            video_fps_manager.stop_all_active(),
            video_caption_manager.stop_all_active(),
            ml_runtime_manager.stop_install(reason="Installation cancelled on app exit."),
            training_engine_manager.stop_install(reason="Installation cancelled on app exit."),
            return_exceptions=True,
        )
        shutdown_thumbnail_executor()
        shutdown_video_media_executor()
        shutdown_keyframe_sessions()


def create_app() -> FastAPI:
    app = FastAPI(
        title=APP_NAME,
        version=APP_VERSION,
        description="Local-first studio for Photo LoRA dataset preparation and training.",
        lifespan=lifespan,
    )

    app.add_middleware(ApiTokenAuthMiddleware)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_extra_cors_origins(),
        allow_origin_regex=_LOCAL_ORIGIN_REGEX,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "Content-Range", "Accept-Ranges", "Content-Length"],
    )

    app.include_router(system_router)
    app.include_router(dataset_router)
    app.include_router(training_router)

    # Static WebUI bundle serving (explicit LORA_STUDIO_DIST or built repo apps/web/dist)
    dist_path = _resolve_webui_dist_dir()
    if dist_path is not None:
        assets_dir = dist_path / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        index_file = dist_path / "index.html"

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            candidate = (dist_path / full_path).resolve()
            if full_path and candidate.is_file() and candidate.is_relative_to(dist_path):
                return FileResponse(candidate)
            if not index_file.is_file():
                raise HTTPException(status_code=404, detail="Web UI index not found")
            return FileResponse(index_file)

    return app


def _resolve_webui_dist_dir() -> Path | None:
    """Resolve static WebUI directory from LORA_STUDIO_DIST or local monorepo build."""
    dist_env = os.environ.get("LORA_STUDIO_DIST", "").strip()
    if dist_env:
        dist_path = Path(dist_env).expanduser().resolve()
        return dist_path if dist_path.is_dir() else None

    with contextlib.suppress(IndexError, OSError):
        repo_dist = (Path(__file__).resolve().parents[3] / "apps" / "web" / "dist").resolve()
        if (repo_dist / "index.html").is_file():
            return repo_dist
    return None


app = create_app()
