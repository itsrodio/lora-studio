from __future__ import annotations

import asyncio
import os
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
from backend.dataset.upscale_manager import upscale_manager
from backend.db import init_db
from backend.runners.ai_toolkit import training_manager
from backend.runners.router import router as training_router
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.models import ensure_initial_model_discovery
from backend.system.router import router as system_router


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    discovery_task = asyncio.create_task(asyncio.to_thread(ensure_initial_model_discovery))
    try:
        yield
    finally:
        discovery_task.cancel()
        await training_manager.stop_all_active()
        await autotag_manager.stop_all_active()
        await autocrop_manager.stop_all_active()
        await upscale_manager.stop_all_active()
        await ml_runtime_manager.stop_install()


def create_app() -> FastAPI:
    app = FastAPI(
        title=APP_NAME,
        version=APP_VERSION,
        description="Local-first studio for Photo LoRA dataset preparation and training.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    app.include_router(system_router)
    app.include_router(dataset_router)
    app.include_router(training_router)

    # Optional static WebUI bundle serving (used in headless Linux release via LORA_STUDIO_DIST)
    dist_env = os.environ.get("LORA_STUDIO_DIST")
    if dist_env:
        dist_path = Path(dist_env).expanduser().resolve()
        if dist_path.is_dir():
            assets_dir = dist_path / "assets"
            if assets_dir.is_dir():
                app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

            index_file = dist_path / "index.html"

            @app.get("/{full_path:path}", include_in_schema=False)
            async def serve_spa(full_path: str) -> FileResponse:
                if full_path.startswith("api/"):
                    raise HTTPException(status_code=404, detail="Not found")
                candidate = (dist_path / full_path).resolve()
                if full_path and candidate.is_file() and str(candidate).startswith(str(dist_path)):
                    return FileResponse(candidate)
                return FileResponse(index_file)

    return app


app = create_app()
