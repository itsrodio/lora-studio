from __future__ import annotations

import contextlib
import re
from typing import Any

from backend.system.schemas import GpuInfo

_GFX_RE = re.compile(r"gfx[0-9a-f]+", re.IGNORECASE)
_NUM_UNIT_RE = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z%/°]+)?")
_CARD_KEY_RE = re.compile(r"^card(\d+)$", re.IGNORECASE)

_NAME_ARCH_PATTERNS: tuple[tuple[re.Pattern[str], bool, bool, str], ...] = (
    (re.compile(r"\brx\s*9060\b", re.I), True, True, "gfx1200"),
    (re.compile(r"\b(?:rx\s*9\d{3}|pro\s*w9\d{3}|r9700)\b", re.I), True, True, "gfx1201"),
    (re.compile(r"\bmi3(?:00|25|50)\w*\b", re.I), True, True, "gfx942"),
    (re.compile(r"\b80[456]0s\b", re.I), True, False, "gfx1151"),
    (re.compile(r"\b8[89]0m\b", re.I), True, False, "gfx1150"),
    (re.compile(r"\b(?:rx\s*79\d{2}|pro\s*w7[89]\d{2})\b", re.I), True, False, "gfx1100"),
    (re.compile(r"\b(?:rx\s*7[78]\d{2}|pro\s*w77\d{2})\b", re.I), True, False, "gfx1101"),
    (re.compile(r"\b(?:rx\s*7[56]\d{2}|pro\s*w7[56]\d{2})\b", re.I), True, False, "gfx1102"),
    (re.compile(r"\b(?:rx\s*7\d{3}|pro\s*w7\d{3})\b", re.I), True, False, "gfx1100"),
    (re.compile(r"\bmi2(?:00|10|50)\w*\b", re.I), True, False, "gfx90a"),
    (re.compile(r"\bmi100\w*\b", re.I), True, False, "gfx908"),
    (re.compile(r"\b(?:rx\s*6[89]\d{2}|pro\s*w6[89]\d{2})\b", re.I), False, False, "gfx1030"),
    (re.compile(r"\brx\s*67\d{2}\b", re.I), False, False, "gfx1031"),
    (re.compile(r"\b(?:rx\s*66\d{2}|pro\s*w66\d{2})\b", re.I), False, False, "gfx1032"),
    (re.compile(r"\b(?:rx\s*6[45]\d{2}|pro\s*w64\d{2})\b", re.I), False, False, "gfx1034"),
    (re.compile(r"\b(?:rx\s*6\d{3}|pro\s*w6\d{3})\b", re.I), False, False, "gfx1030"),
)


def kfd_gfx_version_to_arch(raw_value: int | str) -> str | None:
    """Convert KFD integer gfx_target_version (e.g. 110000) to LLVM gfx name (gfx1100)."""
    try:
        ver = int(str(raw_value).strip())
    except ValueError:
        return None
    if ver <= 0:
        return None
    major = ver // 10000
    minor = (ver // 100) % 100
    stepping = ver % 100
    return f"gfx{major}{minor:x}{stepping:x}"


def infer_amd_gpu_capabilities(
    name: str, architecture: str | None = None
) -> tuple[bool, bool, str | None]:
    """Return (supports_bf16, supports_fp8, normalized_arch) for an AMD GPU."""
    norm_arch: str | None = None
    if architecture:
        match = _GFX_RE.search(architecture.strip().lower())
        if match:
            norm_arch = match.group(0)

    if norm_arch:
        if norm_arch in ("gfx940", "gfx941", "gfx942", "gfx950") or norm_arch.startswith("gfx12"):
            return True, True, norm_arch
        if norm_arch in ("gfx908", "gfx90a") or norm_arch.startswith("gfx11"):
            return True, False, norm_arch
        if norm_arch.startswith(("gfx10", "gfx90", "gfx80")):
            return False, False, norm_arch

    for pattern, bf16, fp8, fallback_arch in _NAME_ARCH_PATTERNS:
        if pattern.search(name):
            return bf16, fp8, norm_arch or fallback_arch

    return False, False, norm_arch


def _extract_num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    if isinstance(val, dict):
        return _extract_num(val.get("value"))
    if isinstance(val, str):
        stripped = val.strip()
        if not stripped or stripped.upper() in ("N/A", "NA", "NONE", "UNKNOWN", "-"):
            return None
        match = _NUM_UNIT_RE.match(stripped)
        if match:
            with contextlib.suppress(ValueError):
                return float(match.group(1))
    return None


def _extract_mb(val: Any, *, key_hint: str = "") -> int:
    if val is None or isinstance(val, bool):
        return 0
    unit = ""
    if isinstance(val, dict):
        unit = str(val.get("unit") or "").strip().lower()
        num = _extract_num(val.get("value"))
    elif isinstance(val, str):
        match = _NUM_UNIT_RE.match(val.strip())
        if not match:
            return 0
        try:
            num = float(match.group(1))
        except ValueError:
            return 0
        unit = (match.group(2) or "").strip().lower()
    elif isinstance(val, (int, float)):
        num = float(val)
    else:
        return 0

    if num is None or num <= 0:
        return 0
    if not unit and "(b)" in key_hint.lower():
        unit = "b"
    elif not unit and "(kb)" in key_hint.lower():
        unit = "kb"
    elif not unit and "(gb)" in key_hint.lower():
        unit = "gb"

    if unit in ("b", "byte", "bytes"):
        return int(num // (1024 * 1024))
    if unit in ("kb", "kib"):
        return int(num // 1024)
    if unit in ("gb", "gib"):
        return int(round(num * 1024))
    if unit in ("mb", "mib"):
        return int(round(num))
    return int(num // (1024 * 1024)) if num >= 1_000_000 else int(round(num))


def _unwrap_gpu_list(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        for key in ("gpu_data", "gpus", "data"):
            inner = payload.get(key)
            if isinstance(inner, list):
                return [item for item in inner if isinstance(item, dict)]
    return []


def finalize_amd_gpus(gpus: list[GpuInfo]) -> list[GpuInfo]:
    """Filter out small iGPUs when a discrete AMD GPU is present and re-index 0..N-1."""
    if any(g.vram_total_mb >= 4096 for g in gpus):
        gpus = [g for g in gpus if g.vram_total_mb >= 1024]
    gpus.sort(key=lambda g: (0 if g.vram_total_mb >= 4096 else 1, g.index))
    return [gpu.model_copy(update={"index": idx}) for idx, gpu in enumerate(gpus)]


def parse_amd_smi_output(
    static_json: Any,
    metric_json: Any,
    rocm_version: str | None = None,
) -> list[GpuInfo]:
    """Parse `amd-smi static --json` and `amd-smi metric --json` payloads."""
    static_list = _unwrap_gpu_list(static_json)
    metric_list = _unwrap_gpu_list(metric_json)
    static_by_id = {
        (int(e["gpu"]) if isinstance(e.get("gpu"), int) else pos): e
        for pos, e in enumerate(static_list)
    }
    metric_by_id = {
        (int(e["gpu"]) if isinstance(e.get("gpu"), int) else pos): e
        for pos, e in enumerate(metric_list)
    }

    gpus: list[GpuInfo] = []
    for gpu_id in sorted(set(static_by_id) | set(metric_by_id)):
        st = static_by_id.get(gpu_id, {})
        mt = metric_by_id.get(gpu_id, {})
        asic = st.get("asic") if isinstance(st.get("asic"), dict) else {}
        driver_blk = st.get("driver") if isinstance(st.get("driver"), dict) else {}
        st_vram = st.get("vram") if isinstance(st.get("vram"), dict) else {}
        mt_vram = mt.get("vram") if isinstance(mt.get("vram"), dict) else {}
        mt_mem = mt.get("mem_usage") if isinstance(mt.get("mem_usage"), dict) else {}

        name = str(
            asic.get("market_name") or asic.get("name") or mt.get("market_name") or "AMD Radeon GPU"
        ).strip()
        raw_arch = asic.get("target_graphics_version") or asic.get("gfx_version")
        driver_ver = str(driver_blk.get("version")).strip() if driver_blk.get("version") else None

        vram_total_mb = (
            _extract_mb(mt_vram.get("total"))
            or _extract_mb(mt_mem.get("total_vram"))
            or _extract_mb(st_vram.get("size"))
        )
        vram_used_mb = _extract_mb(mt_vram.get("used")) or _extract_mb(mt_mem.get("used_vram"))
        if vram_total_mb <= 0:
            continue

        usage_blk = mt.get("usage") if isinstance(mt.get("usage"), dict) else {}
        util_val = _extract_num(usage_blk.get("gfx_activity"))
        temp_blk = mt.get("temperature") if isinstance(mt.get("temperature"), dict) else {}
        temp_val = (
            _extract_num(temp_blk.get("edge"))
            or _extract_num(temp_blk.get("junction"))
            or _extract_num(temp_blk.get("hotspot"))
        )
        power_blk = mt.get("power") if isinstance(mt.get("power"), dict) else {}
        power_val = _extract_num(power_blk.get("socket_power")) or _extract_num(
            power_blk.get("average_socket_power")
        )

        supports_bf16, supports_fp8, norm_arch = infer_amd_gpu_capabilities(
            name, str(raw_arch) if raw_arch else None
        )
        gpus.append(
            GpuInfo(
                index=gpu_id,
                vendor="amd",
                name=name,
                vram_total_mb=vram_total_mb,
                vram_used_mb=vram_used_mb,
                vram_free_mb=max(0, vram_total_mb - vram_used_mb),
                utilization_pct=int(round(util_val)) if util_val is not None else None,
                temperature_c=int(round(temp_val)) if temp_val is not None else None,
                power_watts=round(power_val, 1) if power_val is not None else None,
                rocm_version=rocm_version,
                architecture=norm_arch,
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version=driver_ver,
            )
        )
    return finalize_amd_gpus(gpus)


def _lookup_card_field(card: dict[str, Any], *prefixes: str) -> tuple[str, Any]:
    for prefix in prefixes:
        low_prefix = prefix.lower()
        for key, val in card.items():
            if key.lower() == low_prefix:
                return key, val
        for key, val in card.items():
            if key.lower().startswith(low_prefix):
                return key, val
    return "", None


def parse_rocm_smi_output(payload: Any, rocm_version: str | None = None) -> list[GpuInfo]:
    """Parse `rocm-smi --json` dictionary output."""
    if not isinstance(payload, dict):
        return []

    sys_blk = payload.get("system") if isinstance(payload.get("system"), dict) else {}
    _, sys_driver = _lookup_card_field(sys_blk, "Driver version")
    default_driver = str(sys_driver).strip() if sys_driver else None

    cards: list[tuple[int, dict[str, Any]]] = []
    for key, val in payload.items():
        match = _CARD_KEY_RE.match(str(key))
        if match and isinstance(val, dict):
            cards.append((int(match.group(1)), val))
    cards.sort(key=lambda item: item[0])

    gpus: list[GpuInfo] = []
    for card_idx, card in cards:
        _, raw_name = _lookup_card_field(
            card, "Card Series", "Marketing Name", "Product Name", "Card Model"
        )
        name = str(raw_name).strip() if raw_name else "AMD Radeon GPU"
        _, raw_arch = _lookup_card_field(card, "GFX Version")
        _, raw_drv = _lookup_card_field(card, "Driver version")
        driver_ver = str(raw_drv).strip() if raw_drv else default_driver

        tot_k, tot_v = _lookup_card_field(card, "VRAM Total Memory", "memory_total")
        used_k, used_v = _lookup_card_field(card, "VRAM Total Used Memory", "memory_used")
        vram_total_mb = _extract_mb(tot_v, key_hint=tot_k)
        vram_used_mb = _extract_mb(used_v, key_hint=used_k)
        if vram_total_mb <= 0:
            continue

        _, util_v = _lookup_card_field(card, "GPU use", "utilization_gpu")
        util_num = _extract_num(util_v)
        _, temp_v = _lookup_card_field(
            card,
            "Temperature (Sensor edge)",
            "Temperature (Sensor junction)",
            "temperature_sensor_edge",
        )
        temp_num = _extract_num(temp_v)
        _, pwr_v = _lookup_card_field(
            card,
            "Average Graphics Package Power",
            "Current Socket Graphics Package Power",
            "power_draw",
        )
        pwr_num = _extract_num(pwr_v)

        supports_bf16, supports_fp8, norm_arch = infer_amd_gpu_capabilities(
            name, str(raw_arch) if raw_arch else None
        )
        gpus.append(
            GpuInfo(
                index=card_idx,
                vendor="amd",
                name=name,
                vram_total_mb=vram_total_mb,
                vram_used_mb=vram_used_mb,
                vram_free_mb=max(0, vram_total_mb - vram_used_mb),
                utilization_pct=int(round(util_num)) if util_num is not None else None,
                temperature_c=int(round(temp_num)) if temp_num is not None else None,
                power_watts=round(pwr_num, 1) if pwr_num is not None else None,
                rocm_version=rocm_version,
                architecture=norm_arch,
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version=driver_ver,
            )
        )
    return finalize_amd_gpus(gpus)
