from __future__ import annotations

import sys
import types
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.system.capabilities.dataset_tools import _build_upscale_models
from backend.workers._upscale_registry import UPSCALE_MODEL_SPECS
from backend.workers.upscale_worker import (
    _MODEL_REGISTRY,
    _tiled_upscale_tensor,
    compute_padded_dimensions,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_upscale_registry_has_all_verified_models() -> None:
    expected = {
        "realesrgan_x2",
        "realesrgan_x4",
        "ultrasharp_x4",
        "nomos8k_sc_x4",
        "lsdir_x4",
        "animesharp_x4",
        "realesrgan_anime_x4",
        "nomos8k_dat_x4",
        "nomos8k_hat_x4",
    }
    assert set(UPSCALE_MODEL_SPECS) == expected
    assert set(_MODEL_REGISTRY) == expected

    for spec in UPSCALE_MODEL_SPECS.values():
        assert "/" in spec.hf_repo
        assert spec.filename.endswith((".pth", ".safetensors"))
        if spec.group == "transformer":
            assert spec.tile_size <= 256


def test_compute_padded_dimensions() -> None:
    assert compute_padded_dimensions(512, 512, multiple_of=16) == (0, 0)
    assert compute_padded_dimensions(510, 700, multiple_of=16) == (2, 4)
    assert compute_padded_dimensions(8, 12, minimum=16) == (8, 4)
    assert compute_padded_dimensions(100, 200, multiple_of=16, square=True) == (108, 8)


def test_tiled_upscale_tensor_pads_to_multiple_and_falls_back_to_replicate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FakeTensor:
        def __init__(self, shape: tuple[int, int, int, int]) -> None:
            self.shape = shape

        def to(self, device: Any, dtype: Any = None) -> _FakeTensor:
            return self

        def clamp(self, lo: float, hi: float) -> _FakeTensor:
            return self

        def float(self) -> _FakeTensor:
            return self

        def cpu(self) -> _FakeTensor:
            return self

        def __getitem__(self, key: Any) -> _FakeTensor:
            b, c, h, w = self.shape
            if isinstance(key, tuple) and len(key) == 4:
                ys, xs = key[2], key[3]
                new_h = len(range(*ys.indices(h))) if isinstance(ys, slice) else h
                new_w = len(range(*xs.indices(w))) if isinstance(xs, slice) else w
                return _FakeTensor((b, c, new_h, new_w))
            return self

        def __setitem__(self, key: Any, value: _FakeTensor) -> None:
            return None

    class _FakeCtx:
        def __enter__(self) -> None:
            return None

        def __exit__(self, *args: Any) -> None:
            return None

    pad_calls: list[tuple[tuple[int, int, int, int], str]] = []
    model_input_shapes: list[tuple[int, int, int, int]] = []

    def _fake_pad(
        tensor: _FakeTensor, pad: tuple[int, int, int, int], mode: str = "constant"
    ) -> _FakeTensor:
        pad_calls.append((pad, mode))
        _, _, h, w = tensor.shape
        return _FakeTensor((tensor.shape[0], tensor.shape[1], h + pad[3], w + pad[1]))

    fake_f = types.SimpleNamespace(pad=_fake_pad)
    fake_nn = types.SimpleNamespace(functional=fake_f)
    fake_torch = types.SimpleNamespace(
        float16="fp16",
        float32="fp32",
        nn=fake_nn,
        zeros=lambda shape, dtype=None: _FakeTensor(shape),
        inference_mode=_FakeCtx,
    )

    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "torch.nn", fake_nn)
    monkeypatch.setitem(sys.modules, "torch.nn.functional", fake_f)

    def _fake_model(x: _FakeTensor) -> _FakeTensor:
        model_input_shapes.append(x.shape)
        assert x.shape[2] % 16 == 0
        assert x.shape[3] % 16 == 0
        return _FakeTensor((x.shape[0], x.shape[1], x.shape[2] * 4, x.shape[3] * 4))

    # 1. Single-tile odd-sized image (101x130) -> padded with reflect to 112x144, cropped to 404x520
    out_single = _tiled_upscale_tensor(
        _fake_model,
        _FakeTensor((1, 3, 101, 130)),
        4,
        device="cpu",
        use_fp16=False,
        tile_size=256,
        multiple_of=16,
    )
    assert model_input_shapes[-1] == (1, 3, 112, 144)
    assert pad_calls[-1] == ((0, 14, 0, 11), "reflect")
    assert out_single.shape == (1, 3, 404, 520)

    # 2. Small edge tile where pad >= dim_size (10x10 with minimum=32 -> pad 22 >= 10) -> replicate
    out_small = _tiled_upscale_tensor(
        _fake_model,
        _FakeTensor((1, 3, 10, 10)),
        4,
        device="cpu",
        use_fp16=False,
        tile_size=256,
        multiple_of=16,
        minimum=32,
    )
    assert model_input_shapes[-1] == (1, 3, 32, 32)
    assert pad_calls[-1] == ((0, 22, 0, 22), "replicate")
    assert out_small.shape == (1, 3, 40, 40)


def test_upscale_capabilities_across_vram_tiers() -> None:
    cpu = {c.id: c for c in _build_upscale_models(has_gpu=False, vram_gb=0.0)}
    assert cpu["lanczos"].support == "supported"
    assert cpu["lanczos"].recommended is True
    assert all(cpu[m].support == "unsupported" for m in UPSCALE_MODEL_SPECS)

    gpu_4gb = {c.id: c for c in _build_upscale_models(has_gpu=True, vram_gb=4.0)}
    for mid in ("realesrgan_x2", "lsdir_x4", "realesrgan_anime_x4"):
        assert gpu_4gb[mid].support == "supported"
    assert gpu_4gb["realesrgan_x2"].recommended is True
    for mid in ("nomos8k_sc_x4", "animesharp_x4", "nomos8k_dat_x4", "nomos8k_hat_x4"):
        assert gpu_4gb[mid].support == "unsupported"

    gpu_6gb = {c.id: c for c in _build_upscale_models(has_gpu=True, vram_gb=6.0)}
    for mid in ("nomos8k_sc_x4", "animesharp_x4", "ultrasharp_x4", "realesrgan_x4"):
        assert gpu_6gb[mid].support == "supported"
    assert gpu_6gb["ultrasharp_x4"].recommended is True
    assert gpu_6gb["nomos8k_dat_x4"].support == "unsupported"
    assert gpu_6gb["nomos8k_hat_x4"].support == "unsupported"

    gpu_8gb = {c.id: c for c in _build_upscale_models(has_gpu=True, vram_gb=8.0)}
    assert all(gpu_8gb[mid].support == "supported" for mid in UPSCALE_MODEL_SPECS)
    assert gpu_8gb["lanczos"].reason_code == "irrational"


def test_upscale_endpoint_accepts_all_new_models(client: TestClient) -> None:
    ds_res = client.post("/api/datasets", json={"name": "Upscale Endpoint"})
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    for model_id in (
        "nomos8k_sc_x4",
        "lsdir_x4",
        "animesharp_x4",
        "realesrgan_anime_x4",
        "nomos8k_dat_x4",
        "nomos8k_hat_x4",
    ):
        res = client.post(
            f"/api/datasets/{ds_id}/upscale/start",
            json={"model": model_id, "scale": 4, "only_low_res": True},
        )
        assert res.status_code == 200
        assert res.json()["model"] == model_id
        assert res.json()["status"] == "completed"
