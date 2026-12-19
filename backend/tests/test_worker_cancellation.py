from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from backend.dataset import service
from backend.dataset.schemas import (
    DatasetCreate,
    DatasetItem,
    UpscaleJobStatus,
    UpscaleStartRequest,
)
from backend.dataset.upscale_manager import upscale_manager
from backend.dataset.worker_base import BaseDatasetWorkerManager, WorkerSession
from backend.dataset.worker_runner import _handle_worker_event
from backend.db import init_db


class _DummyWorkerManager(BaseDatasetWorkerManager[UpscaleJobStatus]):
    status_cls = UpscaleJobStatus
    worker_script = Path("unused.py")
    job_label = "dummy"
    manifest_prefix = "lora_studio_dummy"
    item_progress_verb = "Processed"

    def __init__(self) -> None:
        super().__init__()
        self.handled_items: list[dict[str, Any]] = []

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        self.handled_items.append(payload)
        return None


def test_stop_does_not_clobber_completed_worker_status() -> None:
    manager = _DummyWorkerManager()
    session = WorkerSession(
        status=UpscaleJobStatus(
            job_id="job-1",
            dataset_id="ds-1",
            status="completed",
            model="ultrasharp_x4",
            processed=1,
            total=1,
            message="Upscaled 1 image(s). VRAM released.",
        )
    )
    manager._sessions["ds-1"] = session

    result = asyncio.run(manager.stop("ds-1"))

    assert result.status == "completed"
    assert result.processed == 1
    assert result.message == "Upscaled 1 image(s). VRAM released."


def test_cancelled_session_ignores_late_item_and_error_events() -> None:
    async def _run() -> tuple[_DummyWorkerManager, WorkerSession[UpscaleJobStatus]]:
        manager = _DummyWorkerManager()
        session = WorkerSession(
            status=UpscaleJobStatus(
                job_id="job-2",
                dataset_id="ds-2",
                status="running",
                model="ultrasharp_x4",
                processed=0,
                total=2,
                message="Starting...",
            ),
            cancelled=True,
        )
        loop = asyncio.get_running_loop()
        _handle_worker_event(
            manager,
            loop,
            "ds-2",
            session,
            {"type": "item", "item_id": "i1", "processed": 1, "total": 2},
            None,
        )
        _handle_worker_event(
            manager,
            loop,
            "ds-2",
            session,
            {"type": "status", "message": "Upscaling 2/2"},
            None,
        )
        _handle_worker_event(
            manager,
            loop,
            "ds-2",
            session,
            {"type": "error", "message": "terminated"},
            None,
        )
        _handle_worker_event(
            manager,
            loop,
            "ds-2",
            session,
            {"type": "done", "processed": 2, "total": 2},
            None,
        )
        await asyncio.sleep(0)
        return manager, session

    manager, session = asyncio.run(_run())

    assert manager.handled_items == []
    assert session.status.processed == 0
    assert session.status.status == "running"


def _seed_dataset_with_image(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[str, DatasetItem]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    init_db()
    ds = service.create_dataset(DatasetCreate(name="cancel-test", trigger_word="subj"))
    img_path = tmp_path / "sample.png"
    Image.new("RGB", (256, 256), (40, 80, 120)).save(img_path)
    res = service.import_paths(ds.id, [str(img_path)])
    assert res.imported_count == 1
    return ds.id, res.items[0]


def test_upscale_stages_output_and_preserves_original_on_cancel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ds_id, item = _seed_dataset_with_image(tmp_path, monkeypatch)
    captured: dict[str, Any] = {}

    def _fake_launch_worker(
        *,
        dataset_id: str,
        job_id: str,
        model_name: str,
        total: int,
        start_message: str,
        manifest: dict[str, Any],
        context: Any = None,
    ) -> UpscaleJobStatus:
        captured["manifest"] = manifest
        captured["context"] = context
        return UpscaleJobStatus(
            job_id=job_id,
            dataset_id=dataset_id,
            status="running",
            model=model_name,
            processed=0,
            total=total,
            message=start_message,
        )

    monkeypatch.setattr(upscale_manager, "_launch_worker", _fake_launch_worker)
    asyncio.run(
        upscale_manager.start(
            ds_id,
            UpscaleStartRequest(model="lanczos", scale=2, only_low_res=False),
        )
    )

    staging_path = Path(captured["manifest"]["items"][0]["target_path"])
    assert staging_path != Path(item.source_path)

    Image.new("RGB", (512, 512), (200, 100, 50)).save(staging_path)
    upscale_manager._cleanup_context(captured["context"])

    assert not staging_path.exists()
    with Image.open(item.source_path) as live_img:
        assert live_img.size == (256, 256)
    refreshed = service.get_item(ds_id, item.id)
    assert refreshed is not None
    assert (refreshed.width, refreshed.height) == (256, 256)


def test_upscale_commit_promotes_staging_file_atomically(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ds_id, item = _seed_dataset_with_image(tmp_path, monkeypatch)
    captured: dict[str, Any] = {}

    def _fake_launch_worker(
        *,
        dataset_id: str,
        job_id: str,
        model_name: str,
        total: int,
        start_message: str,
        manifest: dict[str, Any],
        context: Any = None,
    ) -> UpscaleJobStatus:
        captured["manifest"] = manifest
        captured["context"] = context
        return UpscaleJobStatus(
            job_id=job_id,
            dataset_id=dataset_id,
            status="running",
            model=model_name,
            processed=0,
            total=total,
            message=start_message,
        )

    monkeypatch.setattr(upscale_manager, "_launch_worker", _fake_launch_worker)
    asyncio.run(
        upscale_manager.start(
            ds_id,
            UpscaleStartRequest(model="lanczos", scale=2, only_low_res=False),
        )
    )

    staging_path = Path(captured["manifest"]["items"][0]["target_path"])
    assert staging_path != Path(item.source_path)

    Image.new("RGB", (512, 512), (200, 100, 50)).save(staging_path)
    updated = upscale_manager._handle_item_event(ds_id, {"item_id": item.id}, captured["context"])
    assert updated is not None
    assert (updated.width, updated.height) == (512, 512)
    assert not staging_path.exists()
    upscale_manager._cleanup_context(captured["context"])
