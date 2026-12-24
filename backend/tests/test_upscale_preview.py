from __future__ import annotations

import asyncio
import io
import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.config import get_upscale_previews_dir
from backend.dataset.schemas import UpscalePreviewSessionStatus, UpscalePreviewStartRequest
from backend.dataset.upscale_preview_manager import _PreviewSession, upscale_preview_manager


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _create_dataset_with_image(
    client: TestClient,
    *,
    width: int = 64,
    height: int = 64,
    color: tuple[int, int, int] = (40, 120, 200),
) -> tuple[str, dict[str, Any]]:
    ds_res = client.post("/api/datasets", json={"name": "Upscale Preview Test"})
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    buf = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buf, format="PNG")
    buf.seek(0)
    up_res = client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("sample.png", buf.read(), "image/png"))],
    )
    assert up_res.status_code == 200
    items = up_res.json()["items"]
    assert len(items) == 1
    return ds_id, items[0]


def _wait_preview_terminal(
    client: TestClient, ds_id: str, item_id: str, session_id: str, timeout: float = 15.0
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        res = client.get(
            f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}/status"
        )
        assert res.status_code == 200
        body = res.json()
        if body["status"] in ("completed", "failed", "cancelled"):
            return body
        time.sleep(0.05)
    raise AssertionError("Timed out waiting for upscale preview session")


def test_item_original_endpoint_before_and_after_edit(client: TestClient) -> None:
    ds_id, item = _create_dataset_with_image(client, width=64, height=48)
    item_id = item["id"]
    assert item["has_original_backup"] is False
    assert item["original_url"] is None

    orig_before = client.get(f"/api/datasets/{ds_id}/items/{item_id}/original")
    assert orig_before.status_code == 404

    tr_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/transform",
        json={"operation": "rotate_cw"},
    )
    assert tr_res.status_code == 200
    updated = tr_res.json()
    assert updated["has_original_backup"] is True
    assert updated["original_url"] == f"/api/datasets/{ds_id}/items/{item_id}/original"
    assert updated["width"] == 48
    assert updated["height"] == 64

    orig_after = client.get(updated["original_url"])
    assert orig_after.status_code == 200
    with Image.open(io.BytesIO(orig_after.content)) as orig_img:
        assert orig_img.size == (64, 48)


def test_upscale_preview_is_non_destructive_and_discard_cleans_up(client: TestClient) -> None:
    ds_id, item = _create_dataset_with_image(client, width=64, height=64)
    item_id = item["id"]

    start_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/start",
        json={"models": ["lanczos"], "scale": 2},
    )
    assert start_res.status_code == 200
    session_id = start_res.json()["session_id"]

    final = _wait_preview_terminal(client, ds_id, item_id, session_id)
    assert final["status"] == "completed"
    cand = final["candidates"][0]
    assert cand["model"] == "lanczos"
    assert cand["status"] == "completed"
    assert cand["width"] == 128
    assert cand["height"] == 128
    assert cand["file_size"] > 0
    assert cand["elapsed_ms"] >= 1
    assert cand["preview_url"] is not None

    # Original item in DB & on disk must still be untouched
    item_now = client.get(f"/api/datasets/{ds_id}/items/{item_id}").json()
    assert item_now["width"] == 64
    assert item_now["height"] == 64
    assert item_now["has_original_backup"] is False

    # Preview image returns 128x128
    preview_img_res = client.get(cand["preview_url"])
    assert preview_img_res.status_code == 200
    with Image.open(io.BytesIO(preview_img_res.content)) as img:
        assert img.size == (128, 128)

    session_dir = get_upscale_previews_dir() / session_id
    assert session_dir.is_dir()

    # Discard cleans temp files & removes session while keeping item untouched
    del_res = client.delete(f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}")
    assert del_res.status_code == 204
    assert not session_dir.exists()

    after_status = client.get(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}/status"
    )
    assert after_status.status_code == 404

    item_after_discard = client.get(f"/api/datasets/{ds_id}/items/{item_id}").json()
    assert item_after_discard["width"] == 64
    assert item_after_discard["height"] == 64


def test_upscale_preview_apply_commits_chosen_model_and_preserves_backup(
    client: TestClient,
) -> None:
    ds_id, item = _create_dataset_with_image(client, width=64, height=64)
    item_id = item["id"]

    start_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/start",
        json={"models": ["lanczos"], "scale": 2},
    )
    assert start_res.status_code == 200
    session_id = start_res.json()["session_id"]
    final = _wait_preview_terminal(client, ds_id, item_id, session_id)
    assert final["status"] == "completed"

    apply_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}/apply",
        json={"model": "lanczos"},
    )
    assert apply_res.status_code == 200
    updated = apply_res.json()
    assert updated["width"] == 128
    assert updated["height"] == 128
    assert updated["has_original_backup"] is True
    assert updated["original_url"] == f"/api/datasets/{ds_id}/items/{item_id}/original"

    orig_res = client.get(updated["original_url"])
    assert orig_res.status_code == 200
    with Image.open(io.BytesIO(orig_res.content)) as orig_img:
        assert orig_img.size == (64, 64)

    cur_res = client.get(updated["image_url"])
    assert cur_res.status_code == 200
    with Image.open(io.BytesIO(cur_res.content)) as cur_img:
        assert cur_img.size == (128, 128)

    assert not (get_upscale_previews_dir() / session_id).exists()


def test_upscale_preview_multi_model_sequential_and_partial_failure(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    req = UpscalePreviewStartRequest(models=["lanczos", "realesrgan_x2", "lanczos"], scale=2)
    assert req.models == ["lanczos", "realesrgan_x2"]

    ds_id, item = _create_dataset_with_image(client, width=48, height=48)
    item_id = item["id"]

    def _fake_run_single(
        _loop: Any,
        session: Any,
        _candidate_idx: int,
        model_name: str,
        target_path: Path,
    ) -> tuple[bool, str | None]:
        if model_name == "realesrgan_x2":
            return False, "Simulated missing weights"
        with Image.open(session.source_path) as src:
            src.resize((96, 96), Image.Resampling.LANCZOS).save(target_path, format="PNG")
        return True, None

    monkeypatch.setattr(upscale_preview_manager, "_run_single_model", _fake_run_single)

    start_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/start",
        json={"models": ["realesrgan_x2", "lanczos", "realesrgan_x2"], "scale": 2},
    )
    assert start_res.status_code == 200
    session_id = start_res.json()["session_id"]

    final = _wait_preview_terminal(client, ds_id, item_id, session_id)
    assert final["status"] == "completed"
    by_model = {c["model"]: c for c in final["candidates"]}
    assert set(by_model) == {"realesrgan_x2", "lanczos"}
    assert by_model["realesrgan_x2"]["status"] == "failed"
    assert by_model["realesrgan_x2"]["error"] == "Simulated missing weights"
    assert by_model["lanczos"]["status"] == "completed"
    assert by_model["lanczos"]["width"] == 96

    # Applying the failed model fails with 404, while applying the completed model succeeds
    fail_apply = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}/apply",
        json={"model": "realesrgan_x2"},
    )
    assert fail_apply.status_code == 404

    ok_apply = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}/apply",
        json={"model": "lanczos"},
    )
    assert ok_apply.status_code == 200
    assert ok_apply.json()["width"] == 96


def test_upscale_preview_rejects_invalid_session_or_item_mismatch(client: TestClient) -> None:
    ds_id, item_a = _create_dataset_with_image(client, width=40, height=40)
    _, item_b = _create_dataset_with_image(client, width=40, height=40)

    bad_seg = client.get(
        f"/api/datasets/{ds_id}/items/{item_a['id']}/upscale-preview/..%5Cevil/status"
    )
    assert bad_seg.status_code in (400, 404)

    start_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_a['id']}/upscale-preview/start",
        json={"models": ["lanczos"], "scale": 2},
    )
    assert start_res.status_code == 200
    session_id = start_res.json()["session_id"]
    _wait_preview_terminal(client, ds_id, item_a["id"], session_id)

    mismatch = client.get(
        f"/api/datasets/{ds_id}/items/{item_b['id']}/upscale-preview/{session_id}/status"
    )
    assert mismatch.status_code == 404

    client.delete(f"/api/datasets/{ds_id}/items/{item_a['id']}/upscale-preview/{session_id}")


def test_get_active_upscale_preview_persists_until_discard_or_apply(client: TestClient) -> None:
    ds_id, item = _create_dataset_with_image(client, width=48, height=48)
    item_id = item["id"]

    empty_res = client.get(f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/active")
    assert empty_res.status_code == 200
    assert empty_res.json() is None

    start_res = client.post(
        f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/start",
        json={"models": ["lanczos"], "scale": 2},
    )
    assert start_res.status_code == 200
    session_id = start_res.json()["session_id"]
    final = _wait_preview_terminal(client, ds_id, item_id, session_id)
    assert final["status"] == "completed"

    # Reopening modal queries /active and recovers the cached session & candidates
    active_res = client.get(f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/active")
    assert active_res.status_code == 200
    active_body = active_res.json()
    assert active_body is not None
    assert active_body["session_id"] == session_id
    assert active_body["status"] == "completed"
    assert active_body["candidates"][0]["status"] == "completed"

    del_res = client.delete(f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/{session_id}")
    assert del_res.status_code == 204

    after_del = client.get(f"/api/datasets/{ds_id}/items/{item_id}/upscale-preview/active")
    assert after_del.status_code == 200
    assert after_del.json() is None


def test_broadcast_delivers_terminal_event_when_subscriber_queue_is_full(
    tmp_path: Path,
) -> None:
    status = UpscalePreviewSessionStatus(
        session_id="fullqueue001",
        dataset_id="ds-1",
        item_id="item-1",
        scale=2,
        status="running",
        original_width=64,
        original_height=64,
        original_file_size=1024,
        message="Running...",
        candidates=[],
    )
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
    for i in range(256):
        queue.put_nowait({"type": "status", "seq": i, "status": {"status": "running"}})
    session = _PreviewSession(
        status=status,
        session_dir=tmp_path,
        source_path=tmp_path / "src.png",
        candidate_paths={},
        subscribers={queue},
    )

    upscale_preview_manager._broadcast(session, {"type": "done", "status": {"status": "completed"}})

    drained: list[dict[str, Any]] = []
    while not queue.empty():
        drained.append(queue.get_nowait())
    assert drained[-1]["type"] == "done"
    assert drained[-1]["status"]["status"] == "completed"


def test_subscribe_ends_immediately_on_cancelled_status_event(tmp_path: Path) -> None:
    async def _run() -> list[dict[str, Any]]:
        status = UpscalePreviewSessionStatus(
            session_id="cancel000001",
            dataset_id="ds-1",
            item_id="item-1",
            scale=2,
            status="running",
            original_width=64,
            original_height=64,
            original_file_size=1024,
            message="Running...",
            candidates=[],
        )
        session = _PreviewSession(
            status=status,
            session_dir=tmp_path,
            source_path=tmp_path / "src.png",
            candidate_paths={},
        )
        with upscale_preview_manager._sessions_lock:
            upscale_preview_manager._sessions[status.session_id] = session
        try:
            events: list[dict[str, Any]] = []
            gen = upscale_preview_manager.subscribe("ds-1", "item-1", status.session_id)
            first = await gen.__anext__()
            events.append(json.loads(first.removeprefix("data: ").strip()))

            # Push cancelled status while status field on session object stays running
            # to verify subscribe terminates strictly on the received event payload.
            upscale_preview_manager._broadcast(
                session,
                {
                    "type": "status",
                    "status": {**status.model_dump(), "status": "cancelled"},
                },
            )
            async for chunk in gen:
                if chunk.startswith("data: "):
                    events.append(json.loads(chunk.removeprefix("data: ").strip()))
            return events
        finally:
            with upscale_preview_manager._sessions_lock:
                upscale_preview_manager._sessions.pop(status.session_id, None)

    events = asyncio.run(asyncio.wait_for(_run(), timeout=1.0))
    assert events[-1]["status"]["status"] == "cancelled"
