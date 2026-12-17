from __future__ import annotations

import re
from dataclasses import dataclass

from backend.system.gpu_amd_parsers import finalize_amd_gpus, infer_amd_gpu_capabilities
from backend.system.schemas import GpuInfo

_LUID_RE = re.compile(r"(luid_0x[0-9a-f]+_0x[0-9a-f]+)", re.IGNORECASE)
_ENGINE_RE = re.compile(r"(luid_0x[0-9a-f]+_0x[0-9a-f]+)_phys_(\d+)_eng_(\d+)", re.IGNORECASE)


@dataclass(frozen=True)
class WinAmdAdapter:
    name: str
    vram_total_mb: int
    luid: str | None = None
    driver_version: str | None = None


@dataclass(frozen=True)
class AdlAdapterMetrics:
    name: str
    utilization_pct: int | None = None
    temperature_c: int | None = None
    power_watts: float | None = None
    vram_used_mb: int | None = None


def norm_adapter_name(name: str) -> str:
    """Normalize GPU display adapter name for cross-API matching."""
    cleaned = name.lower().replace("(tm)", "").replace("(r)", "")
    return " ".join(cleaned.split())


def parse_pdh_vram_entries(entries: list[tuple[str, int]]) -> dict[str, int]:
    """Sum PDH GPU Adapter Memory Dedicated Usage bytes per LUID and convert to MB."""
    totals_bytes: dict[str, int] = {}
    for instance_name, raw_bytes in entries:
        match = _LUID_RE.search(instance_name)
        if not match:
            continue
        luid = match.group(1).lower()
        totals_bytes[luid] = totals_bytes.get(luid, 0) + max(0, int(raw_bytes))
    return {luid: total // (1024 * 1024) for luid, total in totals_bytes.items()}


def parse_pdh_engine_entries(entries: list[tuple[str, float]]) -> dict[str, int]:
    """Sum PID utilization per GPU engine and take max engine load (0..100) per LUID."""
    per_engine: dict[tuple[str, str, str], float] = {}
    for instance_name, value in entries:
        match = _ENGINE_RE.search(instance_name)
        if not match:
            continue
        key = (match.group(1).lower(), match.group(2), match.group(3))
        per_engine[key] = per_engine.get(key, 0.0) + max(0.0, float(value))

    max_by_luid: dict[str, float] = {}
    for (luid, _phys, _eng), engine_total in per_engine.items():
        if engine_total > max_by_luid.get(luid, -1.0):
            max_by_luid[luid] = engine_total

    return {luid: max(0, min(100, int(round(util)))) for luid, util in max_by_luid.items()}


def extract_adl_pmlog_metrics(
    sensors: dict[int, tuple[bool, int]],
) -> tuple[int | None, int | None, float | None]:
    """Extract (utilization_pct, temperature_c, power_watts) from ADL2 PMLog sensors."""

    def _get(sensor_id: int) -> int | None:
        entry = sensors.get(sensor_id)
        if entry is None:
            return None
        supported, val = entry
        return val if supported else None

    raw_util = _get(19)  # ADL_PMLOG_INFO_ACTIVITY_GFX
    util_pct = raw_util if (raw_util is not None and 0 <= raw_util <= 100) else None

    raw_edge = _get(8)  # ADL_PMLOG_TEMPERATURE_EDGE
    raw_hotspot = _get(27)  # ADL_PMLOG_TEMPERATURE_HOTSPOT
    temp_c = (
        raw_edge
        if (raw_edge is not None and raw_edge > 0)
        else (raw_hotspot if (raw_hotspot is not None and raw_hotspot > 0) else None)
    )

    raw_board_pwr = _get(73)  # ADL_PMLOG_BOARD_POWER
    raw_asic_pwr = _get(23)  # ADL_PMLOG_ASIC_POWER
    raw_power = (
        raw_board_pwr
        if (raw_board_pwr is not None and raw_board_pwr > 0)
        else (raw_asic_pwr if (raw_asic_pwr is not None and raw_asic_pwr > 0) else None)
    )
    power_watts = round(float(raw_power), 1) if raw_power is not None else None

    return util_pct, temp_c, power_watts


def _match_adl_metrics(
    adapter: WinAmdAdapter,
    adapter_count: int,
    adl_metrics: list[AdlAdapterMetrics],
) -> AdlAdapterMetrics | None:
    if not adl_metrics:
        return None
    target = norm_adapter_name(adapter.name)
    for item in adl_metrics:
        if norm_adapter_name(item.name) == target:
            return item
    for item in adl_metrics:
        cand = norm_adapter_name(item.name)
        if cand and (cand in target or target in cand):
            return item
    if adapter_count == 1 and len(adl_metrics) == 1:
        return adl_metrics[0]
    return None


def merge_windows_amd_telemetry(
    adapters: list[WinAmdAdapter],
    *,
    pdh_vram_mb: dict[str, int],
    pdh_util_pct: dict[str, int],
    adl_metrics: list[AdlAdapterMetrics],
    rocm_version: str | None = None,
) -> list[GpuInfo]:
    """Merge DXGI/registry adapter info with PDH and ADL2 live telemetry into GpuInfo."""
    gpus: list[GpuInfo] = []
    for idx, adapter in enumerate(adapters):
        if adapter.vram_total_mb <= 0:
            continue
        adl = _match_adl_metrics(adapter, len(adapters), adl_metrics)
        luid_key = adapter.luid.lower() if adapter.luid else None

        if luid_key and luid_key in pdh_vram_mb:
            raw_used = pdh_vram_mb[luid_key]
        elif adl is not None and adl.vram_used_mb is not None:
            raw_used = adl.vram_used_mb
        else:
            raw_used = 0
        vram_used_mb = max(0, min(adapter.vram_total_mb, raw_used))

        util_pct = (
            adl.utilization_pct
            if (adl is not None and adl.utilization_pct is not None)
            else (pdh_util_pct.get(luid_key) if luid_key else None)
        )
        temp_c = adl.temperature_c if adl is not None else None
        power_watts = adl.power_watts if adl is not None else None

        supports_bf16, supports_fp8, norm_arch = infer_amd_gpu_capabilities(adapter.name)
        gpus.append(
            GpuInfo(
                index=idx,
                vendor="amd",
                name=adapter.name,
                vram_total_mb=adapter.vram_total_mb,
                vram_used_mb=vram_used_mb,
                vram_free_mb=max(0, adapter.vram_total_mb - vram_used_mb),
                utilization_pct=util_pct,
                temperature_c=temp_c,
                power_watts=power_watts,
                rocm_version=rocm_version,
                architecture=norm_arch,
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version=adapter.driver_version,
            )
        )
    return finalize_amd_gpus(gpus)
