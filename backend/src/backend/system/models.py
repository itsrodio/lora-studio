from __future__ import annotations

import json
import os
import struct
import sys
import threading
import uuid
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml

from backend.db import get_conn
from backend.path_safety import resolve_local_user_path
from backend.system.schemas import (
    IndexedModelInfo,
    ModelArchitecture,
    ModelComponent,
    ModelDiscoveryResponse,
    ModelPathSource,
    ModelPrecision,
    ModelSearchPath,
    ModelStorageResponse,
)

_KEY_MANAGED_MODELS_DIR = "managed_models_dir"
_KEY_MODELS_AUTO_DISCOVERED = "models_auto_discovered_v2"
_MAX_SAFETENSORS_HEADER_BYTES = 512 * 1024
_MAX_SCAN_DEPTH = 4
_SKIP_DIR_NAMES = {
    ".git",
    "__pycache__",
    "node_modules",
    ".venv",
    "venv",
    "blobs",
    "refs",
    ".locks",
}


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _normalize_path(raw: str | Path) -> str:
    return str(Path(raw).expanduser().resolve())


def _read_setting(key: str) -> str | None:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


def _upsert_setting(key: str, value: str) -> None:
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            (key, value, now),
        )


def _delete_setting(key: str) -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))


def get_managed_models_dir() -> str | None:
    raw = (_read_setting(_KEY_MANAGED_MODELS_DIR) or "").strip()
    return raw or None


def get_effective_hf_home() -> str:
    managed = get_managed_models_dir()
    if managed:
        return managed
    env_home = (os.environ.get("HF_HOME") or "").strip()
    if env_home:
        return _normalize_path(env_home)
    return str((Path.home() / ".cache" / "huggingface").resolve())


def set_managed_models_dir(raw_path: str | None) -> ModelStorageResponse:
    cleaned = (raw_path or "").strip()
    if not cleaned:
        _delete_setting(_KEY_MANAGED_MODELS_DIR)
        return get_model_storage()

    resolved = resolve_local_user_path(cleaned)
    if resolved.exists() and not resolved.is_dir():
        raise ValueError("Managed models path must be a directory, not a file.")
    resolved.mkdir(parents=True, exist_ok=True)
    _upsert_setting(_KEY_MANAGED_MODELS_DIR, str(resolved))
    return get_model_storage()


def _parse_comfy_yaml_paths(yaml_file: Path) -> list[tuple[Path, str]]:
    """Extract base_path and explicit model directories from ComfyUI YAML configs."""
    if not yaml_file.is_file():
        return []
    try:
        data = yaml.safe_load(yaml_file.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return []
    if not isinstance(data, dict):
        return []

    found: list[tuple[Path, str]] = []
    for section_name, section in data.items():
        if not isinstance(section, dict):
            continue
        base_raw = section.get("base_path")
        if isinstance(base_raw, str) and base_raw.strip():
            base = Path(base_raw.strip()).expanduser()
            models_sub = base / "models"
            target = models_sub if models_sub.is_dir() else base
            if target.is_dir():
                found.append((target, f"ComfyUI ({section_name})"))
    return found


def _parse_stability_matrix_paths() -> list[tuple[Path, str]]:
    """Locate Stability Matrix shared Models directory from its settings.json."""
    candidates: list[Path] = []
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            candidates.append(Path(appdata) / "StabilityMatrix" / "settings.json")
    elif sys.platform == "darwin":
        candidates.append(
            Path.home() / "Library" / "Application Support" / "StabilityMatrix" / "settings.json"
        )
    else:
        candidates.append(Path.home() / ".local" / "share" / "StabilityMatrix" / "settings.json")

    found: list[tuple[Path, str]] = []
    for cfg in candidates:
        if not cfg.is_file():
            continue
        try:
            payload = json.loads(cfg.read_text(encoding="utf-8", errors="replace"))
        except Exception:
            continue
        if not isinstance(payload, dict):
            continue
        lib_dir = payload.get("LibraryDir")
        if isinstance(lib_dir, str) and lib_dir.strip():
            models_dir = Path(lib_dir.strip()).expanduser() / "Models"
            if models_dir.is_dir():
                found.append((models_dir, "Stability Matrix Models"))
    return found


def discover_candidate_paths() -> list[tuple[str, str, ModelPathSource]]:
    """Auto-discover popular local model directories without creating symlinks."""
    raw_candidates: list[tuple[Path, str, ModelPathSource]] = []

    # 1. Hugging Face Hub cache (env vars + default)
    env_hub = (os.environ.get("HUGGINGFACE_HUB_CACHE") or "").strip()
    if env_hub:
        raw_candidates.append((Path(env_hub), "Hugging Face Hub Cache (env)", "hf_cache"))
    env_hf_home = (os.environ.get("HF_HOME") or "").strip()
    if env_hf_home:
        hub = Path(env_hf_home) / "hub"
        raw_candidates.append(
            (hub if hub.is_dir() else Path(env_hf_home), "Hugging Face Cache (HF_HOME)", "hf_cache")
        )
    managed = get_managed_models_dir()
    if managed:
        hub = Path(managed) / "hub"
        raw_candidates.append(
            (hub if hub.is_dir() else Path(managed), "LoRA Studio Managed Cache", "hf_cache")
        )
    raw_candidates.append(
        (Path.home() / ".cache" / "huggingface" / "hub", "Hugging Face Global Cache", "hf_cache")
    )

    # 2. ComfyUI Desktop official installer config
    comfy_configs: list[Path] = []
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            comfy_configs.append(Path(appdata) / "ComfyUI" / "extra_models_config.yaml")
    elif sys.platform == "darwin":
        comfy_configs.append(
            Path.home() / "Library" / "Application Support" / "ComfyUI" / "extra_models_config.yaml"
        )
    else:
        comfy_configs.append(Path.home() / ".config" / "ComfyUI" / "extra_models_config.yaml")

    for cfg in comfy_configs:
        for path, label in _parse_comfy_yaml_paths(cfg):
            raw_candidates.append((path, label, "comfyui"))

    # 3. ComfyUI Portable / Manual installations + extra_model_paths.yaml
    comfy_roots: list[Path] = [Path.home() / "ComfyUI"]
    if sys.platform == "win32":
        for drive in ("C:", "D:", "E:"):
            comfy_roots.append(Path(f"{drive}/ComfyUI_windows_portable/ComfyUI"))
            comfy_roots.append(Path(f"{drive}/ComfyUI"))
    for root in comfy_roots:
        models_dir = root / "models"
        if models_dir.is_dir():
            raw_candidates.append((models_dir, "ComfyUI Models", "comfyui"))
        for path, label in _parse_comfy_yaml_paths(root / "extra_model_paths.yaml"):
            raw_candidates.append((path, label, "comfyui"))

    # 4. Stability Matrix
    for path, label in _parse_stability_matrix_paths():
        raw_candidates.append((path, label, "stability_matrix"))

    # 5. A1111 / Forge
    webui_roots: list[tuple[Path, str, ModelPathSource]] = [
        (Path.home() / "stable-diffusion-webui" / "models", "A1111 WebUI Models", "a1111"),
        (
            Path.home() / "stable-diffusion-webui-forge" / "models",
            "Forge WebUI Models",
            "forge",
        ),
    ]
    if sys.platform == "win32":
        webui_roots.extend(
            [
                (Path("C:/stable-diffusion-webui/models"), "A1111 WebUI Models", "a1111"),
                (Path("C:/stable-diffusion-webui-forge/models"), "Forge WebUI Models", "forge"),
            ]
        )
    raw_candidates.extend(webui_roots)

    seen: set[str] = set()
    results: list[tuple[str, str, ModelPathSource]] = []
    for path, label, source in raw_candidates:
        try:
            resolved = path.expanduser().resolve()
        except OSError:
            continue
        if not resolved.is_dir():
            continue
        key = str(resolved).lower() if sys.platform == "win32" else str(resolved)
        if key in seen:
            continue
        seen.add(key)
        results.append((str(resolved), label, source))
    return results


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


def _scan_single_path(
    path_id: str,
    root_dir: Path,
    cancel_event: threading.Event | None = None,
) -> int:
    """Incrementally index .safetensors files and Diffusers folders under root_dir."""
    if cancel_event is not None and cancel_event.is_set():
        return 0
    if not root_dir.is_dir():
        with get_conn() as conn:
            conn.execute("DELETE FROM indexed_models WHERE source_path_id = ?", (path_id,))
        return 0

    with get_conn() as conn:
        existing_rows = conn.execute(
            "SELECT path, mtime, size_bytes FROM indexed_models WHERE source_path_id = ?",
            (path_id,),
        ).fetchall()
    existing_cache = {
        str(r["path"]): (float(r["mtime"]), int(r["size_bytes"])) for r in existing_rows
    }

    seen_paths: set[str] = set()
    now = _now_iso()
    upserts: list[tuple[Any, ...]] = []

    root_depth = len(root_dir.parts)
    for current_root, dirnames, filenames in os.walk(root_dir):
        if cancel_event is not None and cancel_event.is_set():
            return 0
        cur_path = Path(current_root)
        depth = len(cur_path.parts) - root_depth

        # Prune ignored directories & enforce max depth
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIR_NAMES and not d.startswith(".")]

        # If this folder is a Diffusers pipeline root, index it as one unit and don't descend
        if "model_index.json" in filenames:
            try:
                norm = str(cur_path.resolve())
            except OSError:
                dirnames.clear()
                continue
            seen_paths.add(norm)
            try:
                mtime = (cur_path / "model_index.json").stat().st_mtime
            except OSError:
                mtime = 0.0
            cached = existing_cache.get(norm)
            if cached is None or abs(cached[0] - mtime) > 1e-3:
                arch, precision, hf_repo, size_bytes = _classify_diffusers_dir(cur_path)
                display_name = hf_repo or cur_path.name
                upserts.append(
                    (
                        str(uuid.uuid4()),
                        norm,
                        display_name,
                        path_id,
                        "diffusers",
                        arch,
                        "diffusers_pipeline",
                        precision,
                        size_bytes,
                        mtime,
                        hf_repo,
                        now,
                    )
                )
            dirnames.clear()
            continue

        # If this folder is a Transformers / VLM model snapshot (config.json + weight files/index),
        # group all shards (e.g. model-00001-of-00005.safetensors) into ONE logical model entry.
        has_weight_files = any(
            f == "model.safetensors.index.json" or f.lower().endswith((".safetensors", ".bin"))
            for f in filenames
        )
        if "config.json" in filenames and has_weight_files:
            try:
                norm = str(cur_path.resolve())
            except OSError:
                dirnames.clear()
                continue
            seen_paths.add(norm)
            try:
                mtime = (cur_path / "config.json").stat().st_mtime
            except OSError:
                mtime = 0.0
            cached = existing_cache.get(norm)
            if cached is None or abs(cached[0] - mtime) > 1e-3:
                arch, component, precision, hf_repo, size_bytes = _classify_transformers_dir(
                    cur_path, filenames
                )
                if size_bytes >= 1024 * 1024:
                    display_name = hf_repo or cur_path.name
                    upserts.append(
                        (
                            str(uuid.uuid4()),
                            norm,
                            display_name,
                            path_id,
                            "transformers",
                            arch,
                            component,
                            precision,
                            size_bytes,
                            mtime,
                            hf_repo,
                            now,
                        )
                    )
            dirnames.clear()
            continue

        if depth >= _MAX_SCAN_DEPTH:
            dirnames.clear()

        for fname in filenames:
            if not fname.lower().endswith(".safetensors"):
                continue
            fpath = cur_path / fname
            try:
                st = fpath.stat()
                norm = str(fpath.resolve())
            except OSError:
                continue
            # Skip tiny non-weight files (< 1 MB)
            if st.st_size < 1024 * 1024:
                continue

            seen_paths.add(norm)
            cached = existing_cache.get(norm)
            if (
                cached is not None
                and abs(cached[0] - st.st_mtime) < 1e-3
                and cached[1] == st.st_size
            ):
                continue

            arch, component, precision = inspect_safetensors_file(fpath)
            hf_repo = _infer_hf_repo(fpath)
            upserts.append(
                (
                    str(uuid.uuid4()),
                    norm,
                    fname,
                    path_id,
                    "single_file",
                    arch,
                    component,
                    precision,
                    st.st_size,
                    st.st_mtime,
                    hf_repo,
                    now,
                )
            )

    if cancel_event is not None and cancel_event.is_set():
        return 0

    stale_paths = set(existing_cache.keys()) - seen_paths
    with get_conn() as conn:
        if stale_paths:
            conn.executemany(
                "DELETE FROM indexed_models WHERE source_path_id = ? AND path = ?",
                [(path_id, p) for p in stale_paths],
            )
        if upserts:
            conn.executemany(
                """
                INSERT INTO indexed_models (
                    id, path, filename, source_path_id, format, architecture,
                    component, precision, size_bytes, mtime, hf_repo, indexed_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    filename = excluded.filename,
                    source_path_id = excluded.source_path_id,
                    format = excluded.format,
                    architecture = excluded.architecture,
                    component = excluded.component,
                    precision = excluded.precision,
                    size_bytes = excluded.size_bytes,
                    mtime = excluded.mtime,
                    hf_repo = excluded.hf_repo,
                    indexed_at = excluded.indexed_at
                """,
                upserts,
            )

    return len(seen_paths)


def get_model_storage() -> ModelStorageResponse:
    with get_conn() as conn:
        path_rows = conn.execute(
            """
            SELECT p.id, p.path, p.label, p.source, p.enabled, p.created_at,
                   COUNT(m.id) AS model_count
            FROM model_paths p
            LEFT JOIN indexed_models m ON m.source_path_id = p.id
            GROUP BY p.id
            ORDER BY p.created_at ASC
            """
        ).fetchall()

        model_rows = conn.execute(
            """
            SELECT m.id, m.path, m.filename, m.source_path_id, m.format,
                   m.architecture, m.component, m.precision, m.size_bytes,
                   m.hf_repo, m.indexed_at
            FROM indexed_models m
            INNER JOIN model_paths p ON p.id = m.source_path_id
            WHERE p.enabled = 1
            ORDER BY m.size_bytes DESC, m.filename ASC
            """
        ).fetchall()

    paths = [
        ModelSearchPath(
            id=str(row["id"]),
            path=str(row["path"]),
            label=str(row["label"]) or Path(str(row["path"])).name,
            source=row["source"],
            enabled=bool(row["enabled"]),
            exists=Path(str(row["path"])).is_dir(),
            model_count=int(row["model_count"]),
            created_at=str(row["created_at"]),
        )
        for row in path_rows
    ]

    models = [
        IndexedModelInfo(
            id=str(row["id"]),
            path=str(row["path"]),
            filename=str(row["filename"]),
            source_path_id=str(row["source_path_id"]),
            format=row["format"],
            architecture=row["architecture"],
            component=row["component"],
            precision=row["precision"],
            size_bytes=int(row["size_bytes"]),
            hf_repo=str(row["hf_repo"]) if row["hf_repo"] else None,
            indexed_at=str(row["indexed_at"]),
        )
        for row in model_rows
    ]

    return ModelStorageResponse(
        managed_models_dir=get_managed_models_dir(),
        effective_hf_home=get_effective_hf_home(),
        paths=paths,
        models=models,
        total_models=len(models),
        total_size_bytes=sum(m.size_bytes for m in models),
    )


def add_model_path(
    raw_path: str,
    label: str | None = None,
    source: ModelPathSource = "manual",
) -> ModelStorageResponse:
    cleaned = raw_path.strip()
    if not cleaned:
        raise ValueError("Path cannot be empty.")

    resolved = resolve_local_user_path(cleaned)
    if not resolved.is_dir():
        raise ValueError(f"Directory does not exist: {resolved}")

    norm = str(resolved)
    display_label = (label or "").strip() or resolved.name or norm
    now = _now_iso()

    with get_conn() as conn:
        if sys.platform == "win32":
            existing = conn.execute(
                "SELECT id FROM model_paths WHERE LOWER(path) = LOWER(?)",
                (norm,),
            ).fetchone()
        else:
            existing = conn.execute(
                "SELECT id FROM model_paths WHERE path = ?",
                (norm,),
            ).fetchone()
        if existing:
            path_id = str(existing["id"])
            conn.execute("UPDATE model_paths SET enabled = 1 WHERE id = ?", (path_id,))
        else:
            path_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT OR IGNORE INTO model_paths (id, path, label, source, enabled, created_at)
                VALUES (?, ?, ?, ?, 1, ?)
                """,
                (path_id, norm, display_label, source, now),
            )

    _scan_single_path(path_id, resolved)
    return get_model_storage()


def toggle_model_path(path_id: str, enabled: bool) -> ModelStorageResponse:
    with get_conn() as conn:
        row = conn.execute("SELECT path FROM model_paths WHERE id = ?", (path_id,)).fetchone()
        if not row:
            raise ValueError("Model search path not found.")
        conn.execute(
            "UPDATE model_paths SET enabled = ? WHERE id = ?",
            (1 if enabled else 0, path_id),
        )
        target = Path(str(row["path"]))
    if enabled and target.is_dir():
        _scan_single_path(path_id, target)
    return get_model_storage()


def remove_model_path(path_id: str) -> ModelStorageResponse:
    with get_conn() as conn:
        conn.execute("DELETE FROM model_paths WHERE id = ?", (path_id,))
    return get_model_storage()


def scan_all_model_paths(
    cancel_event: threading.Event | None = None,
) -> ModelStorageResponse:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, path FROM model_paths WHERE enabled = 1 ORDER BY created_at ASC"
        ).fetchall()

    for row in rows:
        if cancel_event is not None and cancel_event.is_set():
            break
        _scan_single_path(str(row["id"]), Path(str(row["path"])), cancel_event=cancel_event)
    return get_model_storage()


def discover_and_scan_model_paths(
    cancel_event: threading.Event | None = None,
) -> ModelDiscoveryResponse:
    candidates = discover_candidate_paths()
    added = 0
    now = _now_iso()

    def _path_key(p: str) -> str:
        return p.lower() if sys.platform == "win32" else p

    with get_conn() as conn:
        existing_rows = conn.execute("SELECT path FROM model_paths").fetchall()
        existing_keys = {_path_key(str(r["path"])) for r in existing_rows}

        for norm_path, label, source in candidates:
            key = _path_key(norm_path)
            if key in existing_keys:
                continue
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO model_paths (id, path, label, source, enabled, created_at)
                VALUES (?, ?, ?, ?, 1, ?)
                """,
                (str(uuid.uuid4()), norm_path, label, source, now),
            )
            existing_keys.add(key)
            if cursor.rowcount > 0:
                added += 1

    storage = scan_all_model_paths(cancel_event=cancel_event)
    return ModelDiscoveryResponse(
        added_paths=added,
        scanned_models=storage.total_models,
        storage=storage,
    )


def ensure_initial_model_discovery(cancel_event: threading.Event | None = None) -> None:
    """Run one-time automatic discovery & scan on first launch or after indexer upgrade."""
    if cancel_event is not None and cancel_event.is_set():
        return
    if _read_setting(_KEY_MODELS_AUTO_DISCOVERED) == "1":
        return
    try:
        discover_and_scan_model_paths(cancel_event=cancel_event)
        if cancel_event is None or not cancel_event.is_set():
            _upsert_setting(_KEY_MODELS_AUTO_DISCOVERED, "1")
    except Exception:
        # Never block backend startup if filesystem discovery encounters an issue
        return


_DIFFUSERS_WEIGHT_COMPONENTS: tuple[str, ...] = (
    "unet",
    "transformer",
    "vae",
    "text_encoder",
    "text_encoder_2",
    "text_encoder_3",
)


def _is_complete_diffusers_dir(model_dir: Path) -> bool:
    """Verify a local Diffusers folder has weight files for all declared neural components."""
    index_file = model_dir / "model_index.json"
    if not index_file.is_file():
        return False
    try:
        payload = json.loads(index_file.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return False
    if not isinstance(payload, dict):
        return False

    checked_any = False
    for comp in _DIFFUSERS_WEIGHT_COMPONENTS:
        spec = payload.get(comp)
        if not isinstance(spec, list) or len(spec) < 2 or not spec[0] or not spec[1]:
            continue
        checked_any = True
        comp_dir = model_dir / comp
        if not comp_dir.is_dir():
            return False
        has_weights = any(
            p.is_file() and p.suffix.lower() in {".safetensors", ".bin", ".pt"}
            for p in comp_dir.iterdir()
        )
        if not has_weights:
            return False

    return checked_any


def resolve_local_model_path(hf_repo: str) -> str | None:
    """Resolve a complete external local Diffusers directory matching a Hugging Face repo ID.

    Snapshots living inside the active ``HF_HOME`` cache are intentionally skipped so callers
    pass the canonical ``hf_repo`` ID to Diffusers / Hugging Face Hub — allowing it to reuse
    cached blobs *and* automatically resume/download any missing shards from interrupted downloads.
    """
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT m.path
            FROM indexed_models m
            INNER JOIN model_paths p ON p.id = m.source_path_id
            WHERE p.enabled = 1
              AND m.format = 'diffusers'
              AND LOWER(m.hf_repo) = LOWER(?)
            ORDER BY m.indexed_at DESC
            """,
            (hf_repo,),
        ).fetchall()

    hf_home_root = Path(get_effective_hf_home()).resolve()
    for row in rows:
        candidate = Path(str(row["path"]))
        if not candidate.is_dir():
            continue
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        # Let huggingface_hub handle its own active cache (supports self-healing partial downloads)
        if resolved.is_relative_to(hf_home_root):
            continue
        if _is_complete_diffusers_dir(resolved):
            return str(resolved)
    return None
