from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.dataset import service as dataset_service
from backend.dataset.autocrop_manager import autocrop_manager
from backend.dataset.autotag_manager import autotag_manager
from backend.dataset.upscale_manager import upscale_manager
from backend.dataset.video_caption_manager import video_caption_manager
from backend.dataset.video_fps_manager import video_fps_manager
from backend.dataset.video_split_manager import video_split_manager
from backend.db import init_db
from backend.runners.ai_toolkit import training_manager
from backend.system.auth import invalidate_host_api_token_cache
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.profiler import invalidate_environment_cache


@pytest.fixture(autouse=True)
def _isolate_app_data_dir(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Give every test an initialized database in a throwaway data directory.

    Some code paths read app settings directly (e.g. ``build_hf_env`` and the
    default for ``hide_unsupported_options``), so tests must never depend on a
    developer's real database already existing.
    """
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    init_db()


@pytest.fixture(autouse=True)
def _isolate_test_singletons(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Prevent startup host model discovery and isolate module-level singletons between tests."""
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    invalidate_host_api_token_cache()
    invalidate_environment_cache()
    yield
    dataset_service.clear_batch_undo_store()
    autotag_manager.clear_sessions()
    autocrop_manager.clear_sessions()
    upscale_manager.clear_sessions()
    video_split_manager.clear_sessions()
    video_fps_manager.clear_sessions()
    video_caption_manager.clear_sessions()
    training_manager.clear_active_for_tests()
    ml_runtime_manager.reset_for_tests()
    invalidate_host_api_token_cache()
    invalidate_environment_cache()


@pytest.fixture
def api_client(tmp_path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    app = create_app()
    with TestClient(app) as tc:
        yield tc
