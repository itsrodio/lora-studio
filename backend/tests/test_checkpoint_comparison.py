from __future__ import annotations

import io
import json
import sys
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.ai_toolkit import training_manager
from backend.runners.ai_toolkit.config_builder import build_ai_toolkit_yaml
from backend.runners.ai_toolkit.storage import _scan_checkpoints, _scan_samples
from backend.runners.compare.manager import training_comparison_manager
from backend.runners.compare.runner_ai_toolkit import run_ai_toolkit_comparison
from backend.runners.compare.schemas import ComparisonItem
from backend.runners.compare.worker_mflux import run_mflux_comparison
from backend.runners.engine_installer import training_engine_manager
from backend.runners.mflux.config_builder import build_mflux_config
from backend.runners.mflux.runner import extract_all_mflux_checkpoints
from backend.runners.presets import build_training_presets
from backend.runners.schedule import resolve_checkpoint_schedule
from backend.runners.schemas import TrainingConfig, TrainingEngineHealth, TrainingJob
from backend.system.capabilities.training_profiles import _build_training_profiles


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "home"))
    training_engine_manager.reset_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    training_engine_manager.reset_for_tests()


def _create_dataset_with_image(
    client: TestClient, tmp_path: Path, *, modality: str = "image"
) -> str:
    ds_id = client.post(
        "/api/datasets",
        json={"name": f"Test {modality} DS", "trigger_word": "ohwx", "modality": modality},
    ).json()["id"]
    img_path = tmp_path / f"sample_{modality}.png"
    Image.new("RGB", (512, 512), color=(90, 110, 150)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", (img_path.name, fh, "image/png"))],
        )
    assert up.status_code == 200
    item_id = up.json()["items"][0]["id"]
    client.patch(f"/api/datasets/{ds_id}/items/{item_id}", json={"caption": "ohwx, portrait"})
    return str(ds_id)


def _wait_for_job(client: TestClient, job_id: str, timeout_s: float = 15.0) -> dict:
    deadline = time.monotonic() + timeout_s
    last: dict = {}
    while time.monotonic() < deadline:
        last = client.get(f"/api/training/jobs/{job_id}").json()
        if last["status"] in ("completed", "failed", "stopped"):
            return last
        time.sleep(0.1)
    return last


def _wait_for_compare(client: TestClient, job_id: str, timeout_s: float = 15.0) -> dict:
    deadline = time.monotonic() + timeout_s
    last: dict = {}
    while time.monotonic() < deadline:
        last = client.get(f"/api/training/jobs/{job_id}/compare").json()
        if last["status"] in ("completed", "failed", "stopped"):
            return last
        time.sleep(0.08)
    return last


def test_presets_and_profiles_preview_mode_defaults(client: TestClient) -> None:
    _ = client
    presets_by_id = {p.id: p for p in build_training_presets().presets}
    assert presets_by_id["8gb"].overrides.preview_mode == "post_training"
    assert presets_by_id["12gb"].overrides.preview_mode == "post_training"
    assert presets_by_id["16gb"].overrides.preview_mode == "during"
    assert presets_by_id["24gb_plus"].overrides.preview_mode == "during"

    for vram_gb, ram_gb in ((8.0, 16.0), (12.0, 32.0), (16.0, 32.0), (24.0, 64.0)):
        profiles = _build_training_profiles(
            has_gpu=True, vram_gb=vram_gb, ram_gb=ram_gb, supports_bf16=True
        )
        for prof in profiles:
            expected = "post_training" if prof.preset_id in ("8gb", "12gb") else "during"
            assert prof.preview_mode == expected, (vram_gb, prof.preset_id, prof.preview_mode)

    apple_profiles = _build_training_profiles(
        has_gpu=True,
        vram_gb=24.0,
        ram_gb=36.0,
        supports_bf16=True,
        is_apple_mflux=True,
    )
    for prof in apple_profiles:
        expected = "post_training" if prof.preset_id in ("8gb", "12gb") else "during"
        assert prof.preview_mode == expected


def test_resolve_checkpoint_schedule_preserves_all_checkpoints() -> None:
    c1 = TrainingConfig(dataset_id="d", name="n", steps=1000, checkpoint_count=1)
    s1 = resolve_checkpoint_schedule(c1)
    assert s1.save_every == 1000
    assert s1.planned_steps == [1000]
    assert s1.max_step_saves_to_keep >= 2

    c3 = TrainingConfig(dataset_id="d", name="n", steps=900, checkpoint_count=3)
    s3 = resolve_checkpoint_schedule(c3)
    assert s3.save_every == 300
    assert s3.planned_steps == [300, 600, 900]
    assert s3.max_step_saves_to_keep >= 4

    c4 = TrainingConfig(dataset_id="d", name="n", steps=1000, checkpoint_count=4)
    s4 = resolve_checkpoint_schedule(c4)
    assert s4.save_every == 250
    assert s4.planned_steps == [250, 500, 750, 1000]
    assert s4.max_step_saves_to_keep >= 5

    c6 = TrainingConfig(dataset_id="d", name="n", steps=1500, checkpoint_count=6)
    s6 = resolve_checkpoint_schedule(c6)
    assert s6.save_every == 250
    assert len(s6.planned_steps) == 6
    assert s6.max_step_saves_to_keep >= 7

    c_none = TrainingConfig(
        dataset_id="d", name="n", steps=2000, save_every=250, checkpoint_count=None
    )
    s_none = resolve_checkpoint_schedule(c_none)
    assert s_none.save_every == 250
    assert s_none.max_step_saves_to_keep >= 9


def test_ai_toolkit_yaml_preview_mode_and_schedule(client: TestClient) -> None:
    _ = client
    for base_model in ("sdxl", "wan21-1.3b"):
        cfg_post = TrainingConfig(
            dataset_id="d",
            name="post-run",
            base_model=base_model,
            steps=1200,
            low_vram=True,
            preview_mode="post_training",
            checkpoint_count=6,
        )
        proc = yaml.safe_load(build_ai_toolkit_yaml(cfg_post, "/ds", "/out").yaml_content)[
            "config"
        ]["process"][0]
        assert proc["train"]["disable_sampling"] is True
        assert "skip_first_sample" not in proc["train"]
        assert proc["save"]["save_every"] == 200
        assert proc["save"]["max_step_saves_to_keep"] >= 7

        cfg_off = cfg_post.model_copy(update={"preview_mode": "off"})
        proc_off = yaml.safe_load(build_ai_toolkit_yaml(cfg_off, "/ds", "/out").yaml_content)[
            "config"
        ]["process"][0]
        assert proc_off["train"]["disable_sampling"] is True
        assert "skip_first_sample" not in proc_off["train"]

        cfg_during = cfg_post.model_copy(update={"preview_mode": "during"})
        proc_during = yaml.safe_load(build_ai_toolkit_yaml(cfg_during, "/ds", "/out").yaml_content)[
            "config"
        ]["process"][0]
        assert "disable_sampling" not in proc_during["train"]
        assert proc_during["train"]["skip_first_sample"] is True


def test_mflux_config_preview_mode_and_multi_zip_extraction(tmp_path: Path) -> None:
    ds_dir = tmp_path / "ds"
    out_dir = tmp_path / "out"
    ds_dir.mkdir()
    out_dir.mkdir()
    Image.new("RGB", (512, 512), color=(40, 60, 80)).save(ds_dir / "0001.png")
    (ds_dir / "0001.txt").write_text("ohwx portrait", encoding="utf-8")

    cfg_post = TrainingConfig(
        dataset_id="d",
        name="mflux-post",
        base_model="flux-dev",
        steps=100,
        preview_mode="post_training",
        checkpoint_count=4,
    )
    data_post = json.loads(build_mflux_config(cfg_post, str(ds_dir), str(out_dir)).yaml_content)
    assert "generate_image_frequency" not in data_post["instrumentation"]
    assert "validation_prompt" not in data_post["instrumentation"]

    cfg_off = cfg_post.model_copy(update={"preview_mode": "off"})
    data_off = json.loads(build_mflux_config(cfg_off, str(ds_dir), str(out_dir)).yaml_content)
    assert "generate_image_frequency" not in data_off["instrumentation"]

    cfg_during = cfg_post.model_copy(update={"preview_mode": "during"})
    data_during = json.loads(build_mflux_config(cfg_during, str(ds_dir), str(out_dir)).yaml_content)
    assert "generate_image_frequency" in data_during["instrumentation"]
    assert "validation_prompt" in data_during["instrumentation"]

    # Multi-zip extraction preserves separate step-named files and rejects Zip Slip
    for step in (250, 500):
        zp = out_dir / f"checkpoint_{step:04d}.zip"
        with zipfile.ZipFile(zp, "w") as zf:
            zf.writestr("adapter/lora_weights.safetensors", f"STEP_{step}".encode())
            zf.writestr("../../evil.safetensors", b"EVIL")

    extracted = extract_all_mflux_checkpoints(out_dir)
    names = sorted(p.name for p in extracted)
    assert names == ["checkpoint_0250.safetensors", "checkpoint_0500.safetensors"]
    assert (out_dir / "checkpoint_0250.safetensors").read_bytes() == b"STEP_250"
    assert (out_dir / "checkpoint_0500.safetensors").read_bytes() == b"STEP_500"
    assert not (tmp_path / "evil.safetensors").exists()


def test_dry_run_checkpoints_preview_modes_export_and_comparison(
    client: TestClient, tmp_path: Path
) -> None:
    ds_id = _create_dataset_with_image(client, tmp_path)

    # post_training dry-run: multiple checkpoints, zero inline samples
    resp = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "post-dry",
            "base_model": "sdxl",
            "steps": 100,
            "checkpoint_count": 4,
            "preview_mode": "post_training",
            "dry_run": True,
        },
    )
    assert resp.status_code == 201
    job_id = resp.json()["id"]

    # Conflict check while training is still running
    busy_cmp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={"prompts": ["ohwx portrait"], "include_base": True},
    )
    assert busy_cmp.status_code == 409

    job = _wait_for_job(client, job_id)
    assert job["status"] == "completed", job.get("error_message")
    assert len(job["samples"]) == 0
    assert len(job["checkpoints"]) == 4
    assert any(cp["is_final"] for cp in job["checkpoints"])

    # Single checkpoint download + path traversal / ADS rejection
    first_cp = job["checkpoints"][0]["filename"]
    dl = client.get(f"/api/training/jobs/{job_id}/checkpoints/{first_cp}")
    assert dl.status_code == 200
    assert len(dl.content) > 8
    assert client.get(
        f"/api/training/jobs/{job_id}/checkpoints/..%2Fsecret.safetensors"
    ).status_code in (400, 404)
    assert client.get(
        f"/api/training/jobs/{job_id}/checkpoints/foo:bar.safetensors"
    ).status_code in (400, 404)

    # Multi-checkpoint ZIP export
    selected = [cp["filename"] for cp in job["checkpoints"][:2]]
    zip_resp = client.post(
        f"/api/training/jobs/{job_id}/checkpoints/export-zip",
        json={"filenames": selected},
    )
    assert zip_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
        assert sorted(zf.namelist()) == sorted(selected)

    # Validation error: no checkpoints and include_base=False
    bad_cmp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={"prompts": ["ohwx portrait"], "checkpoint_filenames": [], "include_base": False},
    )
    # Empty checkpoint_filenames defaults to all checkpoints (valid); test explicit missing name
    assert bad_cmp.status_code == 200
    _wait_for_compare(client, job_id)

    missing_cmp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={"prompts": ["ohwx portrait"], "checkpoint_filenames": ["missing.safetensors"]},
    )
    assert missing_cmp.status_code == 400

    # Run comparison #1 with include_base=True and 2 prompts
    cmp1_resp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={
            "prompts": ["ohwx studio portrait", "ohwx beach sunset"],
            "checkpoint_filenames": selected,
            "include_base": True,
            "seed": 123,
        },
    )
    assert cmp1_resp.status_code == 200
    old_run_id = cmp1_resp.json()["run_id"]
    cmp1 = _wait_for_compare(client, job_id)
    assert cmp1["status"] == "completed"
    assert len(cmp1["items"]) == 6  # (base + 2 ckpts) * 2 prompts
    assert all(it["status"] == "ready" for it in cmp1["items"])

    # Serve generated comparison media and reject traversal
    first_url = cmp1["items"][0]["url"]
    assert client.get(first_url).status_code == 200
    assert client.get(
        f"/api/training/jobs/{job_id}/compare/media/../manifest.json"
    ).status_code in (400, 404)

    # Comparisons dir must never leak into inline samples or checkpoints
    work_dir = Path(job["work_dir"])
    assert _scan_samples(job_id, work_dir) == []
    assert len(_scan_checkpoints(job_id, work_dir, total_steps=100, is_completed=True)) == 4

    # Regenerate with edited prompt; old run directory is cleaned up and manifest persists
    cmp2_resp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={
            "prompts": ["ohwx cyberpunk neon"],
            "checkpoint_filenames": [selected[0]],
            "include_base": False,
            "seed": 999,
        },
    )
    assert cmp2_resp.status_code == 200
    new_run_id = cmp2_resp.json()["run_id"]
    cmp2 = _wait_for_compare(client, job_id)
    assert cmp2["status"] == "completed"
    assert cmp2["prompts"] == ["ohwx cyberpunk neon"]
    assert not (work_dir / "comparisons" / old_run_id).exists()
    assert (work_dir / "comparisons" / new_run_id).is_dir()

    # Persisted manifest reloads identically
    reloaded = client.get(f"/api/training/jobs/{job_id}/compare").json()
    assert reloaded["run_id"] == new_run_id
    assert reloaded["prompts"] == ["ohwx cyberpunk neon"]


def test_dry_run_during_mode_emits_inline_samples(client: TestClient, tmp_path: Path) -> None:
    ds_id = _create_dataset_with_image(client, tmp_path)
    resp = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "during-dry",
            "base_model": "sdxl",
            "steps": 100,
            "checkpoint_count": 3,
            "preview_mode": "during",
            "dry_run": True,
        },
    )
    assert resp.status_code == 201
    job = _wait_for_job(client, resp.json()["id"])
    assert job["status"] == "completed"
    assert len(job["samples"]) >= 2
    assert len(job["checkpoints"]) >= 3


def test_compare_conflict_and_stop_endpoint(client: TestClient, tmp_path: Path) -> None:
    ds_id = _create_dataset_with_image(client, tmp_path)
    job_id = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "stop-cmp",
            "base_model": "sdxl",
            "steps": 100,
            "checkpoint_count": 4,
            "preview_mode": "post_training",
            "dry_run": True,
        },
    ).json()["id"]
    _wait_for_job(client, job_id)

    start = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={
            "prompts": [f"ohwx p{i}" for i in range(6)],
            "include_base": True,
        },
    )
    assert start.status_code == 200
    dup = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={"prompts": ["ohwx again"], "include_base": True},
    )
    assert dup.status_code == 409

    stopped = client.post(f"/api/training/jobs/{job_id}/compare/stop")
    assert stopped.status_code == 200
    assert stopped.json()["status"] in ("stopped", "completed")
    assert training_comparison_manager.get_state(job_id) is not None
    assert training_manager.get_job(job_id) is not None


def test_mocked_ai_toolkit_comparison_worker_protocol(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.runners.ai_toolkit as ai_pkg
    import backend.runners.compare.runner_ai_toolkit as runner_mod

    work_dir = tmp_path / "job"
    run_dir = work_dir / "comparisons" / "r1"
    work_dir.mkdir(parents=True)
    (work_dir / "config.yaml").write_text("config:\n  process: [{}]\n", encoding="utf-8")
    ckpt = work_dir / "lora_000100.safetensors"
    ckpt.write_bytes(b"FAKE")

    fake_worker = tmp_path / "fake_worker.py"
    fake_worker.write_text(
        "\n".join(
            [
                "import json, sys",
                "from pathlib import Path",
                "req = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))",
                "run_dir = Path(req['run_dir'])",
                "def emit(p): print('__LORA_COMPARE_EVENT__:' + json.dumps(p), flush=True)",
                "for idx, it in enumerate(req['items']):",
                "    emit({'type': 'item_start', 'item_id': it['id']})",
                "    if idx == 1:",
                "        emit({'type': 'item_error', 'item_id': it['id'], 'error': 'boom'})",
                "    else:",
                "        fname = it['id'] + '.png'",
                "        (run_dir / fname).write_bytes(b'PNG')",
                "        emit({'type': 'item_done', 'item_id': it['id'],",
                "              'filename': fname, 'media_type': 'image'})",
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(runner_mod, "_WORKER_SCRIPT", fake_worker)
    monkeypatch.setattr(
        runner_mod, "_resolve_ai_toolkit_run_py", lambda _cp=None: tmp_path / "run.py"
    )
    monkeypatch.setattr(
        runner_mod,
        "inspect_ai_toolkit_engine",
        lambda _cp=None: TrainingEngineHealth(engine="ai-toolkit", installed=True, ready=True),
    )
    monkeypatch.setattr(
        ai_pkg,
        "resolve_ai_toolkit_python",
        lambda _dir: (Path(sys.executable), True, None),
    )

    updates: list[ComparisonItem] = []
    job = TrainingJob(
        id="j1",
        dataset_id="d",
        name="n",
        base_model="sdxl",
        status="completed",
        config=TrainingConfig(dataset_id="d", name="n"),
        yaml_config="",
        work_dir=str(work_dir),
        created_at="2026-12-20T00:00:00Z",
    )
    items = [
        ComparisonItem(
            id="c00_p00",
            checkpoint_label="Base",
            is_base=True,
            prompt_index=0,
            prompt="p0",
            seed=42,
        ),
        ComparisonItem(
            id="c01_p00",
            checkpoint_filename=ckpt.name,
            checkpoint_label="Step 100",
            step=100,
            prompt_index=0,
            prompt="p0",
            seed=42,
        ),
    ]
    ok, err = run_ai_toolkit_comparison(
        job=job,
        work_dir=work_dir,
        run_id="r1",
        run_dir=run_dir,
        items=items,
        ckpt_paths={ckpt.name: ckpt},
        defaults={"is_video": False, "sampler": "euler_a"},
        width=512,
        height=512,
        sample_steps=20,
        guidance_scale=7.0,
        num_frames=None,
        fps=None,
        is_cancelled=lambda: False,
        set_process=lambda _p: None,
        on_item_update=updates.append,
        on_log=lambda _l: None,
    )
    assert ok is True
    assert err is None
    final_by_id = {u.id: u for u in updates if u.status in ("ready", "failed")}
    assert final_by_id["c00_p00"].status == "ready"
    assert final_by_id["c00_p00"].url == "/api/training/jobs/j1/compare/media/r1/c00_p00.png"
    assert final_by_id["c01_p00"].status == "failed"
    assert final_by_id["c01_p00"].error == "boom"


def test_mocked_mflux_comparison_runner_flags(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.runners.compare.worker_mflux as mflux_cmp

    work_dir = tmp_path / "job"
    run_dir = work_dir / "comparisons" / "r1"
    work_dir.mkdir(parents=True)
    (work_dir / "train.json").write_text(json.dumps({"model": "dev", "quantize": 4}))
    ckpt = work_dir / "checkpoint_0010.safetensors"
    ckpt.write_bytes(b"MLX")
    captured_args: list[list[str]] = []

    fake_gen = tmp_path / "fake_mflux_gen.py"
    fake_gen.write_text(
        "\n".join(
            [
                "import json, sys",
                "from pathlib import Path",
                "args = sys.argv[1:]",
                "out_idx = args.index('--output') + 1",
                "out_path = Path(args[out_idx])",
                "out_path.write_bytes(b'IMG')",
                f"log = Path({str(tmp_path / 'calls.jsonl')!r})",
                "with log.open('a', encoding='utf-8') as f: f.write(json.dumps(args) + '\\n')",
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(
        mflux_cmp,
        "inspect_mflux_engine",
        lambda _cp=None: TrainingEngineHealth(engine="mflux", installed=True, ready=True),
    )
    monkeypatch.setattr(
        mflux_cmp,
        "resolve_mflux_generate_cmd",
        lambda _cp=None: [sys.executable, str(fake_gen)],
    )

    updates: list[ComparisonItem] = []
    items = [
        ComparisonItem(
            id="c00_p00", checkpoint_label="Base", is_base=True, prompt_index=0, prompt="a", seed=1
        ),
        ComparisonItem(
            id="c01_p00",
            checkpoint_filename=ckpt.name,
            checkpoint_label="Step 10",
            step=10,
            prompt_index=0,
            prompt="a",
            seed=1,
        ),
    ]
    ok, err = run_mflux_comparison(
        job_id="jm",
        run_id="r1",
        work_dir=work_dir,
        run_dir=run_dir,
        custom_path=None,
        items=items,
        checkpoint_paths={ckpt.name: ckpt},
        width=512,
        height=512,
        sample_steps=16,
        guidance_scale=3.5,
        is_cancelled=lambda: False,
        set_process=lambda _p: None,
        on_item_update=updates.append,
        on_log=lambda _l: None,
    )
    assert ok is True
    assert err is None
    lines = (tmp_path / "calls.jsonl").read_text(encoding="utf-8").splitlines()
    captured_args = [json.loads(line) for line in lines]
    assert len(captured_args) == 2
    assert "--lora-paths" not in captured_args[0]
    assert "--lora-paths" in captured_args[1]
    assert str(ckpt) in captured_args[1]
    assert "--lora-scales" in captured_args[1]


def test_active_comparison_reported_and_stopped_via_system_active_tasks(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    import backend.runners.compare.manager as cmp_manager

    ds_id = _create_dataset_with_image(client, tmp_path, modality="image")
    resp = client.post(
        "/api/training/jobs",
        json={
            "name": "cmp-active-task-test",
            "dataset_id": ds_id,
            "base_model": "sdxl",
            "trigger_word": "ohwx",
            "steps": 100,
            "checkpoint_count": 2,
            "preview_mode": "post_training",
            "dry_run": True,
        },
    )
    assert resp.status_code == 201
    job_id = resp.json()["id"]
    job = _wait_for_job(client, job_id)
    assert job["status"] == "completed", job.get("error_message")

    from collections.abc import Callable

    async def _stub_dry_run(
        *,
        items: list[ComparisonItem],
        is_cancelled: Callable[[], bool],
        on_item_update: Callable[[ComparisonItem], None],
        **_kwargs: object,
    ) -> None:
        first = items[0].model_copy(update={"status": "running"})
        on_item_update(first)
        deadline = time.monotonic() + 10.0
        while not is_cancelled() and time.monotonic() < deadline:
            await asyncio.sleep(0.05)

    monkeypatch.setattr(cmp_manager, "run_dry_run_comparison", _stub_dry_run)

    start_resp = client.post(
        f"/api/training/jobs/{job_id}/compare",
        json={
            "prompts": ["ohwx portrait"],
            "checkpoint_filenames": [cp["filename"] for cp in job["checkpoints"]],
            "include_base": False,
            "seed": 42,
        },
    )
    assert start_resp.status_code == 200
    expected_total = len(start_resp.json()["items"])
    first_label = start_resp.json()["items"][0]["checkpoint_label"]

    try:
        deadline = time.monotonic() + 5.0
        cmp_state: dict = {}
        while time.monotonic() < deadline:
            cmp_state = client.get(f"/api/training/jobs/{job_id}/compare").json()
            if any(it["status"] == "running" for it in cmp_state.get("items", [])):
                break
            time.sleep(0.05)

        assert first_label in cmp_state.get("message", "")

        active_resp = client.get("/api/system/active-tasks")
        assert active_resp.status_code == 200
        active_data = active_resp.json()
        assert active_data["has_active_tasks"] is True
        cmp_tasks = [t for t in active_data["tasks"] if t["kind"] == "comparison"]
        assert len(cmp_tasks) == 1
        task = cmp_tasks[0]
        assert task["id"] == job_id
        assert task["dataset_id"] == ds_id
        assert task["total"] == expected_total
        assert first_label in task["detail"]

        stop_resp = client.post("/api/system/stop-active-tasks")
        assert stop_resp.status_code == 200
        assert stop_resp.json()["has_active_tasks"] is False

        stopped = _wait_for_compare(client, job_id)
        assert stopped["status"] == "stopped"
    finally:
        client.post(f"/api/training/jobs/{job_id}/compare/stop")
