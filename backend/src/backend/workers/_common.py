"""Shared helpers for isolated ML CLI workers.

Imported both when running a worker script directly (with PYTHONPATH stripped
in the isolated Python 3.12 ml-venv) and when imported as `backend.workers._common`.
"""

from __future__ import annotations

import json
from typing import Any


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def from_pretrained_cached(
    loader: Any,
    model_id: str,
    *,
    offline_first: bool = True,
    label: str = "model",
    **kwargs: Any,
) -> Any:
    """Load from local Hugging Face cache first to avoid unnecessary Hub API calls."""
    if offline_first:
        try:
            return loader.from_pretrained(model_id, local_files_only=True, **kwargs)
        except OSError:
            emit(
                {
                    "type": "status",
                    "message": f"Downloading {model_id} ({label}) from Hugging Face Hub...",
                }
            )
    return loader.from_pretrained(model_id, **kwargs)


def transformers_dtype_kwarg(transformers_mod: Any) -> str:
    """Return 'dtype' for transformers>=5.x and 'torch_dtype' for 4.x."""
    version = str(getattr(transformers_mod, "__version__", ""))
    major = version.split(".", 1)[0]
    if major.isdigit() and int(major) >= 5:
        return "dtype"
    return "torch_dtype"


def select_torch_device(torch_mod: Any) -> str:
    """Return the best available PyTorch accelerator ('cuda' -> 'mps' -> 'cpu')."""
    cuda_mod = getattr(torch_mod, "cuda", None)
    if cuda_mod is not None and getattr(cuda_mod, "is_available", lambda: False)():
        return "cuda"
    backends_mod = getattr(torch_mod, "backends", None)
    mps_mod = getattr(backends_mod, "mps", None) if backends_mod is not None else None
    if mps_mod is not None and getattr(mps_mod, "is_available", lambda: False)():
        return "mps"
    return "cpu"


def empty_device_cache(torch_mod: Any, device: str) -> None:
    """Release cached allocator memory for CUDA or Apple Metal MPS devices."""
    if device == "cuda":
        cuda_mod = getattr(torch_mod, "cuda", None)
        if cuda_mod is not None and hasattr(cuda_mod, "empty_cache"):
            cuda_mod.empty_cache()
    elif device == "mps":
        mps_mod = getattr(torch_mod, "mps", None)
        if mps_mod is not None and hasattr(mps_mod, "empty_cache"):
            mps_mod.empty_cache()


def select_onnx_providers(ort_mod: Any) -> list[str]:
    """Prefer CoreML on Apple Silicon when available, falling back to CPU."""
    available: list[str] = list(getattr(ort_mod, "get_available_providers", list)())
    providers: list[str] = []
    if "CoreMLExecutionProvider" in available:
        providers.append("CoreMLExecutionProvider")
    if "CPUExecutionProvider" in available or not providers:
        providers.append("CPUExecutionProvider")
    return providers


def best_4bit_compute_dtype(torch_mod: Any) -> Any:
    """Use bfloat16 on Ampere+ GPUs, falling back to float16 on older CUDA cards."""
    if (
        torch_mod.cuda.is_available()
        and getattr(torch_mod.cuda, "is_bf16_supported", lambda: False)()
    ):
        return torch_mod.bfloat16
    return torch_mod.float16


def patch_florence2_transformers_compat() -> None:
    """Apply runtime compatibility shims so Florence-2 remote code works on transformers>=5.x."""
    from transformers import PretrainedConfig, PreTrainedTokenizerBase  # type: ignore[import-not-found]

    if not hasattr(PretrainedConfig, "forced_bos_token_id"):
        PretrainedConfig.forced_bos_token_id = None  # type: ignore[attr-defined]

    if not hasattr(PreTrainedTokenizerBase, "additional_special_tokens"):
        PreTrainedTokenizerBase.additional_special_tokens = property(  # type: ignore[attr-defined]
            lambda self: list(getattr(self, "extra_special_tokens", []) or [])
        )


def tie_florence2_weights(model: Any) -> None:
    """Ensure tied language-model embeddings & lm_head share weights on transformers>=5.x."""
    lm = getattr(model, "language_model", None)
    if lm is None:
        return
    inner = getattr(lm, "model", None)
    shared = getattr(inner, "shared", None) if inner is not None else None
    if shared is None or not hasattr(shared, "weight"):
        return
    for target in (
        getattr(getattr(inner, "encoder", None), "embed_tokens", None),
        getattr(getattr(inner, "decoder", None), "embed_tokens", None),
        getattr(lm, "lm_head", None),
    ):
        if (
            target is not None
            and hasattr(target, "weight")
            and target.weight.data_ptr() != shared.weight.data_ptr()
        ):
            target.weight = shared.weight
