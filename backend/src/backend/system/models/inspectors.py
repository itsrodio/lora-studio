from __future__ import annotations

import json
import os
import struct
from collections import Counter
from pathlib import Path
from typing import Any

from backend.system.schemas import ModelArchitecture, ModelComponent, ModelPrecision

_MAX_SAFETENSORS_HEADER_BYTES = 512 * 1024


def _read_safetensors_header(file_path: Path) -> dict[str, Any] | None:
    """Read ONLY the JSON metadata header of a .safetensors file (milliseconds, zero weight IO)."""
    try:
        with file_path.open("rb") as fh:
            prefix = fh.read(8)
            if len(prefix) < 8:
                return None
            (header_len,) = struct.unpack("<Q", prefix)
            if header_len == 0 or header_len > _MAX_SAFETENSORS_HEADER_BYTES:
                # Some massive checkpoints have large headers; read a safe cap for partial key scan
                if header_len == 0 or header_len > 16 * 1024 * 1024:
                    return None
                raw_header = fh.read(min(header_len, _MAX_SAFETENSORS_HEADER_BYTES))
                return _extract_partial_header_keys(raw_header)
            raw_header = fh.read(header_len)
        parsed = json.loads(raw_header.decode("utf-8", errors="replace"))
        return parsed if isinstance(parsed, dict) else None
    except OSError, ValueError, struct.error:
        return None


def _extract_partial_header_keys(raw_bytes: bytes) -> dict[str, Any]:
    """Fallback when a header exceeds 512 KB: extract tensor key names via lightweight scan."""
    text = raw_bytes.decode("utf-8", errors="ignore")
    out: dict[str, Any] = {}
    for token in text.split('":{'):
        idx = token.rfind('"')
        if idx != -1:
            key = token[idx + 1 :]
            if key and len(key) < 200 and key != "__metadata__":
                out[key] = {}
    return out


def _classify_precision(dtypes: Counter[str]) -> ModelPrecision:
    if not dtypes:
        return "unknown"
    mapped: Counter[ModelPrecision] = Counter()
    for dt, count in dtypes.items():
        upper = dt.upper()
        if "F8" in upper or "FP8" in upper:
            mapped["fp8"] += count
        elif upper == "BF16":
            mapped["bf16"] += count
        elif upper == "F16":
            mapped["fp16"] += count
        elif upper == "F32":
            mapped["fp32"] += count
    if not mapped:
        return "unknown"
    dominant, dom_count = mapped.most_common(1)[0]
    total = sum(mapped.values())
    if dom_count / max(total, 1) >= 0.7:
        return dominant
    return "mixed"


def inspect_safetensors_file(
    file_path: Path,
) -> tuple[ModelArchitecture, ModelComponent, ModelPrecision]:
    """Inspect .safetensors header to classify architecture, component, and precision."""
    header = _read_safetensors_header(file_path)
    if not header:
        return ("unknown", "unknown", "unknown")

    keys: list[str] = []
    dtypes: Counter[str] = Counter()
    for key, meta in header.items():
        if key == "__metadata__":
            continue
        keys.append(key)
        if isinstance(meta, dict):
            dt = meta.get("dtype")
            if isinstance(dt, str):
                dtypes[dt] += 1

    precision = _classify_precision(dtypes)
    if not keys:
        return ("unknown", "unknown", precision)

    sample = keys[:600]
    has_lora = any(
        ".lora_up." in k or ".lora_down." in k or ".lora_A." in k or ".lora_B." in k for k in sample
    )
    has_vae_keys = any(
        k.startswith("first_stage_model.")
        or k.startswith("encoder.down.")
        or k.startswith("decoder.up.")
        for k in sample
    )
    has_text_enc = any(
        k.startswith("cond_stage_model.")
        or k.startswith("conditioner.")
        or k.startswith("text_model.encoder.")
        or k.startswith("encoder.block.0.")
        for k in sample
    )
    has_flux = any(
        "double_blocks." in k or "single_blocks." in k or "img_in.weight" in k for k in sample
    )
    has_sd35 = any("joint_blocks." in k or "context_embedder." in k for k in sample)
    has_wan = any(
        ("patch_embedding." in k and any("self_attn." in x for x in sample))
        or "text_embedding.0.weight" in k
        for k in sample
    )
    has_qwen = any("transformer_blocks." in k and "img_mod." in k for k in sample)
    has_sdxl = any(
        "conditioner.embedders.1." in k
        or "add_embedding.linear_1." in k
        or "label_emb.0.0.weight" in k
        for k in sample
    )
    has_unet = any(
        "model.diffusion_model." in k or "down_blocks." in k or "input_blocks." in k for k in sample
    )

    arch: ModelArchitecture = "unknown"
    if has_flux:
        arch = "flux"
    elif has_sd35:
        arch = "sd35"
    elif has_wan:
        arch = "wan"
    elif has_qwen:
        arch = "qwen"
    elif has_sdxl:
        arch = "sdxl"
    elif has_unet:
        arch = "sd15"

    component: ModelComponent = "unknown"
    if has_lora:
        component = "lora"
    elif (has_flux or has_sd35 or has_wan or has_qwen or has_unet) and (
        has_vae_keys or has_text_enc
    ):
        component = "checkpoint"
    elif has_flux or has_sd35 or has_wan or has_qwen:
        component = "transformer"
    elif has_unet:
        component = "unet"
    elif has_vae_keys and not has_text_enc:
        component = "vae"
    elif has_text_enc:
        component = "text_encoder"

    return (arch, component, precision)


def _infer_hf_repo(path: Path) -> str | None:
    """Infer Hugging Face repo ID from HF cache layout: models--org--repo/snapshots/<hash>."""
    for part in path.parts:
        if part.startswith("models--"):
            segments = part.removeprefix("models--").split("--")
            if len(segments) >= 2:
                return f"{segments[0]}/{'--'.join(segments[1:])}"
    return None


def _parse_torch_dtype(raw: Any) -> ModelPrecision:
    if not isinstance(raw, str):
        return "unknown"
    lower = raw.strip().lower()
    if "fp8" in lower or "float8" in lower:
        return "fp8"
    if "bfloat16" in lower or lower == "bf16":
        return "bf16"
    if "float16" in lower or lower == "fp16":
        return "fp16"
    if "float32" in lower or lower == "fp32":
        return "fp32"
    return "unknown"


def _classify_diffusers_dir(
    model_dir: Path,
) -> tuple[ModelArchitecture, ModelPrecision, str | None, int]:
    """Classify a Diffusers folder containing model_index.json."""
    arch: ModelArchitecture = "unknown"
    index_file = model_dir / "model_index.json"
    try:
        payload = json.loads(index_file.read_text(encoding="utf-8", errors="replace"))
        class_name = str(payload.get("_class_name") or "").lower()
        if "flux" in class_name:
            arch = "flux"
        elif "stablediffusionxl" in class_name or "sdxl" in class_name:
            arch = "sdxl"
        elif "stablediffusion3" in class_name:
            arch = "sd35"
        elif "wan" in class_name:
            arch = "wan"
        elif "qwen" in class_name:
            arch = "qwen"
        elif "stablediffusion" in class_name:
            arch = "sd15"
    except Exception:
        pass

    hf_repo = _infer_hf_repo(model_dir)
    precision: ModelPrecision = "unknown"
    total_size = 0
    for root, _dirs, files in os.walk(model_dir):
        for fname in files:
            if fname.endswith((".safetensors", ".bin", ".pt")):
                fpath = Path(root) / fname
                try:
                    total_size += fpath.stat().st_size
                except OSError:
                    continue
                if precision == "unknown" and fname.endswith(".safetensors"):
                    _, _, precision = inspect_safetensors_file(fpath)

    return (arch, precision, hf_repo, total_size)


def _classify_transformers_dir(
    model_dir: Path,
    filenames: list[str],
) -> tuple[ModelArchitecture, ModelComponent, ModelPrecision, str | None, int]:
    """Classify a Transformers / VLM / Text-Encoder folder containing config.json."""
    arch: ModelArchitecture = "unknown"
    component: ModelComponent = "unknown"
    precision: ModelPrecision = "unknown"

    cfg_file = model_dir / "config.json"
    try:
        payload = json.loads(cfg_file.read_text(encoding="utf-8", errors="replace"))
        if isinstance(payload, dict):
            model_type = str(payload.get("model_type") or "").lower()
            raw_archs = payload.get("architectures")
            arch_names = (
                " ".join(str(a).lower() for a in raw_archs) if isinstance(raw_archs, list) else ""
            )
            combined = f"{model_type} {arch_names}"

            precision = _parse_torch_dtype(payload.get("torch_dtype") or payload.get("dtype"))

            is_vlm = any(
                token in combined
                for token in (
                    "vl",
                    "vision",
                    "florence",
                    "llava",
                    "internvl",
                    "paligemma",
                    "smolvlm",
                    "idefics",
                    "blip",
                    "git",
                    "moondream",
                    "joycaption",
                )
            )
            is_text_enc = any(
                token in combined for token in ("t5", "clip", "siglip", "bert", "roberta")
            )

            if "qwen" in combined:
                arch = "qwen"
            elif is_vlm:
                arch = "vlm"

            if is_vlm:
                component = "vlm"
            elif is_text_enc:
                component = "text_encoder"
    except Exception:
        pass

    hf_repo = _infer_hf_repo(model_dir)
    total_size = 0
    first_safetensors: Path | None = None
    for fname in filenames:
        if fname.endswith((".safetensors", ".bin", ".pt")):
            fpath = model_dir / fname
            try:
                total_size += fpath.stat().st_size
            except OSError:
                continue
            if first_safetensors is None and fname.endswith(".safetensors"):
                first_safetensors = fpath

    if precision == "unknown" and first_safetensors is not None:
        _, _, precision = inspect_safetensors_file(first_safetensors)

    return (arch, component, precision, hf_repo, total_size)
