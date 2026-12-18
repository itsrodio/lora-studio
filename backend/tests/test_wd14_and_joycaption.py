from __future__ import annotations

import asyncio
import math
import sys
import types
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.autotag_manager import AutotagManager
from backend.dataset.schemas import AutotagStartRequest
from backend.system.capabilities import build_hardware_capabilities
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    OptionCapability,
    SystemInfoResponse,
    VramTier,
)
from backend.workers import _autotag_vlm, autotag_worker
from backend.workers._autotag_wd14 import (
    load_wd14_tags,
    prepare_wd14_image,
    select_wd14_tags,
)


def _make_sys_info(
    *,
    gpu_name: str | None = None,
    vram_mb: int = 0,
    ram_mb: int = 16384,
    supports_bf16: bool = True,
    supports_fp8: bool = False,
    os_name: str = "Windows",
    vendor: str = "nvidia",
    tier: VramTier = "cpu",
) -> SystemInfoResponse:
    gpus = (
        [
            GpuInfo(
                index=0,
                name=gpu_name,
                vendor="amd" if vendor == "amd" else "nvidia",
                vram_total_mb=vram_mb,
                vram_used_mb=256,
                vram_free_mb=max(0, vram_mb - 256),
                compute_capability="8.9" if supports_bf16 else "7.5",
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version="566.03",
                cuda_version="12.6" if vendor == "nvidia" else None,
                rocm_version="6.2" if vendor == "amd" else None,
            )
        ]
        if gpu_name
        else []
    )
    return SystemInfoResponse(
        gpus=gpus,
        gpu_error=None if gpus else "No GPU",
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=25.0,
        ),
        environment=EnvironmentInfo(
            os_name=os_name,
            os_version="11",
            python_version="3.14.0",
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-18T00:00:00Z",
    )


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_prepare_wd14_image_pads_non_square_and_composites_alpha_on_white() -> None:
    # Non-square RGBA image with transparent corners and solid red center
    img = Image.new("RGBA", (200, 100), (0, 0, 0, 0))
    for x in range(80, 120):
        for y in range(25, 75):
            img.putpixel((x, y), (255, 0, 0, 255))

    prepared = prepare_wd14_image(img, target_size=448)
    assert prepared.mode == "RGB"
    assert prepared.size == (448, 448)
    # Top padding & transparent corners must be pure white (255, 255, 255), NOT black
    assert prepared.getpixel((10, 10)) == (255, 255, 255)
    assert prepared.getpixel((224, 20)) == (255, 255, 255)
    # Center pixel retains red
    r, g, b = prepared.getpixel((224, 224))
    assert r > 240 and g < 15 and b < 15


def test_image_to_wd14_array_flips_rgb_to_bgr(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.workers._autotag_wd14 import image_to_wd14_array

    # Minimal pure-Python nested-list ndarray supporting image_to_wd14_array ops
    class _MiniArray:
        def __init__(self, data: Any) -> None:
            self.data = data

        @property
        def shape(self) -> tuple[int, ...]:
            cur = self.data
            dims: list[int] = []
            while isinstance(cur, list):
                dims.append(len(cur))
                cur = cur[0] if cur else []
            return tuple(dims)

        def copy(self) -> _MiniArray:
            return _MiniArray(_deep_copy(self.data))

        def __getitem__(self, key: Any) -> _MiniArray:
            # Expect (slice(None), slice(None), slice(None, None, -1))
            if isinstance(key, tuple) and len(key) == 3 and key[2] == slice(None, None, -1):
                flipped = [[list(reversed(px)) for px in row] for row in self.data]
                return _MiniArray(flipped)
            raise NotImplementedError(key)

        def __truediv__(self, other: Any) -> _MiniArray:
            if isinstance(other, _MiniArray):
                return _MiniArray(_broadcast_op(self.data, other.data, lambda a, b: a / b))
            return _MiniArray(_scalar_op(self.data, lambda a: a / float(other)))

        def __sub__(self, other: Any) -> _MiniArray:
            return _MiniArray(_broadcast_op(self.data, other.data, lambda a, b: a - b))

        def reshape(self, *shape: int) -> _MiniArray:
            flat = _flatten(self.data)
            if shape == (1, 1, 3):
                return _MiniArray([[flat]])
            raise NotImplementedError(shape)

    def _deep_copy(x: Any) -> Any:
        return [_deep_copy(v) for v in x] if isinstance(x, list) else float(x)

    def _flatten(x: Any) -> list[float]:
        if isinstance(x, list):
            out: list[float] = []
            for v in x:
                out.extend(_flatten(v))
            return out
        return [float(x)]

    def _scalar_op(x: Any, fn: Any) -> Any:
        return [_scalar_op(v, fn) for v in x] if isinstance(x, list) else fn(float(x))

    def _broadcast_op(a: Any, b: Any, fn: Any) -> Any:
        if isinstance(a, list) and isinstance(b, list):
            if len(b) == 1 and len(a) > 1:
                return [_broadcast_op(ai, b[0], fn) for ai in a]
            return [_broadcast_op(ai, bi, fn) for ai, bi in zip(a, b, strict=True)]
        return fn(float(a), float(b))

    def _asarray(obj: Any, dtype: Any = None) -> _MiniArray:
        if isinstance(obj, Image.Image):
            w, h = obj.size
            get_flat = getattr(obj, "get_flattened_data", obj.getdata)
            pixels = list(get_flat())
            rows = [[list(pixels[y * w + x]) for x in range(w)] for y in range(h)]
            return _MiniArray(rows)
        return _MiniArray(list(obj))

    def _transpose(arr: _MiniArray, axes: tuple[int, int, int]) -> _MiniArray:
        assert axes == (2, 0, 1)
        h = len(arr.data)
        w = len(arr.data[0])
        c = len(arr.data[0][0])
        return _MiniArray(
            [[[arr.data[y][x][ch] for x in range(w)] for y in range(h)] for ch in range(c)]
        )

    def _expand_dims(arr: _MiniArray, axis: int) -> _MiniArray:
        assert axis == 0
        return _MiniArray([arr.data])

    fake_np = types.ModuleType("numpy")
    fake_np.float32 = float  # type: ignore[attr-defined]
    fake_np.asarray = _asarray  # type: ignore[attr-defined]
    fake_np.transpose = _transpose  # type: ignore[attr-defined]
    fake_np.expand_dims = _expand_dims  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "numpy", fake_np)

    red_img = Image.new("RGB", (8, 8), (255, 0, 0))
    arr = image_to_wd14_array(red_img, target_size=8)
    assert arr.shape == (1, 3, 8, 8)
    # After RGB -> BGR flip and (x - 0.5) / 0.5 normalization:
    # Channel 0 (B) must be -1.0, Channel 1 (G) must be -1.0, Channel 2 (R) must be +1.0.
    assert math.isclose(arr.data[0][0][4][4], -1.0, rel_tol=1e-6)
    assert math.isclose(arr.data[0][1][4][4], -1.0, rel_tol=1e-6)
    assert math.isclose(arr.data[0][2][4][4], 1.0, rel_tol=1e-6)


def test_load_wd14_tags_parses_danbooru_categories(tmp_path: Path) -> None:
    csv_file = tmp_path / "selected_tags.csv"
    csv_file.write_text(
        "tag_id,name,category,count\n"
        "999999,general,9,1000\n"
        "999998,sensitive,9,1000\n"
        "470575,1girl,0,500000\n"
        "470576,blue_eyes,0,300000\n"
        "12345,hatsune_miku,4,150000\n"
        "12346,0_0,0,5000\n",
        encoding="utf-8",
    )
    names, general, character, rating = load_wd14_tags(csv_file)
    assert names == ["general", "sensitive", "1girl", "blue_eyes", "hatsune_miku", "0_0"]
    assert rating == [0, 1]
    assert general == [2, 3, 5]
    assert character == [4]


def test_select_wd14_tags_thresholds_sorting_kaomoji_and_ignore_traits() -> None:
    names = [
        "general",
        "sensitive",
        "1girl",
        "blue_eyes",
        "long_hair",
        "0_0",
        ">_<",
        "hatsune_miku",
    ]
    general = [2, 3, 4, 5, 6]
    character = [7]
    rating = [0, 1]
    probs = [0.80, 0.20, 0.95, 0.60, 0.72, 0.50, 0.20, 0.91]

    # Default: character first, general >= 0.35, kaomoji preserved, ignore blue eyes
    tags = select_wd14_tags(
        probs,
        names,
        general,
        character,
        rating,
        general_threshold=0.35,
        character_threshold=0.85,
        include_character_tags=True,
        include_rating_tags=False,
        replace_underscores=True,
        ignore_traits="blue eyes",
    )
    assert tags == "hatsune miku, 1girl, long hair, 0_0"

    # With character disabled, rating enabled, and underscores kept
    tags_no_char = select_wd14_tags(
        probs,
        names,
        general,
        character,
        rating,
        general_threshold=0.35,
        character_threshold=0.85,
        include_character_tags=False,
        include_rating_tags=True,
        replace_underscores=False,
        ignore_traits=None,
    )
    assert tags_no_char == "1girl, long_hair, blue_eyes, 0_0, general"


def test_autotag_manager_manifest_wd14_skips_vlm_blacklist(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    app = create_app()
    with TestClient(app) as tc:
        ds_res = tc.post("/api/datasets", json={"name": "Anime Test", "trigger_word": "miku"})
        assert ds_res.status_code == 201
        ds_id = ds_res.json()["id"]

        img_dir = tmp_path / "imgs"
        img_dir.mkdir()
        Image.new("RGB", (64, 64), (10, 20, 30)).save(img_dir / "a.png")
        imp = tc.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(img_dir)})
        assert imp.status_code == 200

        mgr = AutotagManager()
        captured: dict[str, Any] = {}

        def _fake_launch(**kwargs: Any) -> Any:
            captured.update(kwargs)
            return mgr._complete_empty(ds_id, kwargs["model_name"], "mocked")

        monkeypatch.setattr(mgr, "_launch_worker", _fake_launch)

        req = AutotagStartRequest(
            model="wd14_swinv2",
            clean_vlm_filler=True,
            strip_phrases=["monochrome"],
            wd14_general_threshold=0.42,
            wd14_character_threshold=0.90,
            wd14_replace_underscores=False,
            wd14_include_character_tags=False,
            wd14_include_rating_tags=True,
        )
        asyncio.run(mgr.start(ds_id, req))

        manifest = captured["manifest"]
        assert manifest["model"] == "wd14_swinv2"
        assert manifest["wd14_general_threshold"] == 0.42
        assert manifest["wd14_character_threshold"] == 0.90
        assert manifest["wd14_replace_underscores"] is False
        assert manifest["wd14_include_character_tags"] is False
        assert manifest["wd14_include_rating_tags"] is True
        # VLM filler blacklist must NOT be applied to WD14 tags, while explicit strip_phrases stay
        assert manifest["strip_phrases"] == ["monochrome"]
        assert not any(phrase in manifest["strip_phrases"] for phrase in DEFAULT_VLM_BLACKLIST)


def test_joycaption_beta1_dispatch_and_prompt_styles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[str, str]] = []

    def _fake_run_joycaption(
        items: list[dict[str, Any]],
        cfg: dict[str, Any],
        default_model_id: str = "fancyfeast/llama-joycaption-alpha-two-hf-llava",
    ) -> None:
        calls.append((default_model_id, str(cfg.get("prompt_style", ""))))

    monkeypatch.setattr(autotag_worker, "_run_joycaption", _fake_run_joycaption)
    monkeypatch.setattr(
        autotag_worker.importlib.util,
        "find_spec",
        lambda name: object() if name in ("torch", "transformers") else None,
    )

    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(
        '{"model": "joycaption_beta1", "prompt_style": "booru_tags", '
        '"items": [{"id": "1", "source_path": "x.png"}]}',
        encoding="utf-8",
    )
    monkeypatch.setattr(sys, "argv", ["autotag_worker.py", "--manifest", str(manifest_path)])
    assert autotag_worker.main() == 0
    assert calls == [("fancyfeast/llama-joycaption-beta-one-hf-llava", "booru_tags")]


def test_joycaption_prompt_style_selection_with_mocked_transformers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    img_path = tmp_path / "sample.png"
    Image.new("RGB", (64, 64), (120, 80, 40)).save(img_path)

    captured_prompts: list[str] = []
    loaded_models: list[str] = []

    class _FakeTensor:
        shape = (1, 2)

        def __getitem__(self, key: Any) -> Any:
            return [[1, 2, 3]]

    class _FakeBatch(dict[str, Any]):
        def to(self, device: Any) -> _FakeBatch:
            return self

    class _FakeTokenizer:
        def decode(self, ids: Any, skip_special_tokens: bool = True) -> str:
            return "a detailed test caption"

        def apply_chat_template(self, convo: Any, **kwargs: Any) -> str:
            return str(convo[-1]["content"])

    class _FakeProcessor:
        tokenizer = _FakeTokenizer()

        def apply_chat_template(self, convo: Any, **kwargs: Any) -> str:
            for msg in convo:
                if msg.get("role") == "user":
                    for part in msg["content"]:
                        if part.get("type") == "text":
                            captured_prompts.append(part["text"])
            return "prompt"

        def __call__(self, **kwargs: Any) -> _FakeBatch:
            return _FakeBatch({"input_ids": _FakeTensor()})

        @classmethod
        def from_pretrained(cls, model_id: str, **kwargs: Any) -> _FakeProcessor:
            loaded_models.append(model_id)
            return cls()

    class _FakeModel:
        device = "cpu"
        dtype = "fp32"

        def eval(self) -> None:
            return None

        def generate(self, **kwargs: Any) -> _FakeTensor:
            return _FakeTensor()

        @classmethod
        def from_pretrained(cls, model_id: str, **kwargs: Any) -> _FakeModel:
            return cls()

    class _FakeCtx:
        def __enter__(self) -> None:
            return None

        def __exit__(self, *args: Any) -> None:
            return None

    fake_torch = types.ModuleType("torch")
    fake_torch.bfloat16 = "bf16"  # type: ignore[attr-defined]
    fake_torch.float16 = "fp16"  # type: ignore[attr-defined]
    fake_torch.cuda = types.SimpleNamespace(  # type: ignore[attr-defined]
        is_available=lambda: False,
        is_bf16_supported=lambda: False,
    )
    fake_torch.inference_mode = _FakeCtx  # type: ignore[attr-defined]

    fake_transformers = types.ModuleType("transformers")
    fake_transformers.__version__ = "5.0.0"  # type: ignore[attr-defined]
    fake_transformers.AutoProcessor = _FakeProcessor  # type: ignore[attr-defined]
    fake_transformers.LlavaForConditionalGeneration = _FakeModel  # type: ignore[attr-defined]
    fake_transformers.BitsAndBytesConfig = lambda **kw: kw  # type: ignore[attr-defined]

    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "transformers", fake_transformers)

    items = [{"id": "1", "source_path": str(img_path), "crop": None}]
    _autotag_vlm._run_joycaption(
        items,
        {"quantization": "fp16", "prompt_style": "booru_tags", "offline_first": False},
        default_model_id="fancyfeast/llama-joycaption-beta-one-hf-llava",
    )
    _autotag_vlm._run_joycaption(
        items,
        {"quantization": "fp16", "prompt_style": "concise", "offline_first": False},
        default_model_id="fancyfeast/llama-joycaption-beta-one-hf-llava",
    )

    assert loaded_models == [
        "fancyfeast/llama-joycaption-beta-one-hf-llava",
        "fancyfeast/llama-joycaption-beta-one-hf-llava",
    ]
    assert "Booru-style tags" in captured_prompts[0]
    assert "straightforward, concise caption" in captured_prompts[1]


def test_hardware_capabilities_include_wd14_and_joycaption_beta1() -> None:
    cpu_caps = build_hardware_capabilities(
        _make_sys_info(tier="cpu"), hide_unsupported_options=True
    )
    cpu_at = _by_id(cpu_caps.dataset.autotag_models)
    assert cpu_at["wd14_swinv2"].support == "supported"
    assert cpu_at["wd14_eva02"].support == "warning"
    assert cpu_at["wd14_eva02"].reason_code == "cpu_slow"
    assert cpu_at["joycaption_beta1"].support == "unsupported"
    assert cpu_at["heuristic"].recommended is True

    gpu_8gb = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 4060",
            vram_mb=8192,
            supports_bf16=True,
            tier="8gb",
        ),
        hide_unsupported_options=True,
    )
    at_8gb = _by_id(gpu_8gb.dataset.autotag_models)
    assert at_8gb["wd14_swinv2"].support == "supported"
    assert at_8gb["wd14_eva02"].support == "supported"
    assert at_8gb["joycaption_beta1"].support == "warning"
    assert at_8gb["joycaption_beta1"].reason_code == "insufficient_vram"

    wd14_quants = _by_id(gpu_8gb.dataset.autotag_model_quantizations["wd14_swinv2"])
    assert wd14_quants["bf16"].support == "supported"
    assert wd14_quants["bf16"].recommended is True
    assert wd14_quants["4bit"].support == "unsupported"
    assert wd14_quants["4bit"].reason_code == "irrational"

    beta1_quants = _by_id(gpu_8gb.dataset.autotag_model_quantizations["joycaption_beta1"])
    assert beta1_quants["4bit"].support == "supported"
    assert beta1_quants["4bit"].recommended is True
    assert beta1_quants["bf16"].support == "unsupported"

    amd_win = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="AMD Radeon RX 7800 XT",
            vram_mb=16384,
            supports_bf16=True,
            os_name="Windows",
            vendor="amd",
            tier="16gb",
        ),
        hide_unsupported_options=True,
    )
    assert _by_id(amd_win.dataset.autotag_models)["wd14_swinv2"].support == "supported"
    assert _by_id(amd_win.dataset.autotag_models)["joycaption_beta1"].support == "unsupported"


def test_autotag_endpoint_accepts_new_models(client: TestClient) -> None:
    ds_res = client.post("/api/datasets", json={"name": "Endpoint Test"})
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    for model_id in ("wd14_swinv2", "wd14_eva02", "joycaption_beta1"):
        res = client.post(
            f"/api/datasets/{ds_id}/autotag/start",
            json={
                "model": model_id,
                "wd14_general_threshold": 0.4,
                "wd14_character_threshold": 0.8,
                "wd14_replace_underscores": True,
                "wd14_include_character_tags": True,
                "wd14_include_rating_tags": False,
            },
        )
        assert res.status_code == 200
        assert res.json()["model"] == model_id
        assert res.json()["status"] == "completed"
