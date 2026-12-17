from __future__ import annotations

import contextlib
import ctypes
import sys
import threading
from typing import Any

from backend.system.gpu_amd_windows_parsers import (
    AdlAdapterMetrics,
    extract_adl_pmlog_metrics,
)

_ADL_MAX_PATH = 256
_ADL_PMLOG_MAX_SENSORS = 256
_ADL_VENDOR_ID_AMD = 1002
_PCI_VENDOR_ID_AMD = 0x1002

if sys.platform == "win32":
    _msvcrt = ctypes.cdll.msvcrt
    _msvcrt.malloc.argtypes = [ctypes.c_size_t]
    _msvcrt.malloc.restype = ctypes.c_void_p
    _ADL_MALLOC_TYPE = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_int)

    def _adl_malloc_impl(size: int) -> int | None:
        return _msvcrt.malloc(max(1, size))

    _adl_malloc: Any = _ADL_MALLOC_TYPE(_adl_malloc_impl)
else:
    _adl_malloc = None


class _AdlAdapterInfo(ctypes.Structure):
    _fields_ = [
        ("iSize", ctypes.c_int),
        ("iAdapterIndex", ctypes.c_int),
        ("strUDID", ctypes.c_char * _ADL_MAX_PATH),
        ("iBusNumber", ctypes.c_int),
        ("iDeviceNumber", ctypes.c_int),
        ("iFunctionNumber", ctypes.c_int),
        ("iVendorID", ctypes.c_int),
        ("strAdapterName", ctypes.c_char * _ADL_MAX_PATH),
        ("strDisplayName", ctypes.c_char * _ADL_MAX_PATH),
        ("iPresent", ctypes.c_int),
        ("iExist", ctypes.c_int),
        ("strDriverPath", ctypes.c_char * _ADL_MAX_PATH),
        ("strDriverPathExt", ctypes.c_char * _ADL_MAX_PATH),
        ("strPNPString", ctypes.c_char * _ADL_MAX_PATH),
        ("iOSDisplayIndex", ctypes.c_int),
    ]


class _AdlSingleSensorData(ctypes.Structure):
    _fields_ = [("supported", ctypes.c_int), ("value", ctypes.c_int)]


class _AdlPMLogDataOutput(ctypes.Structure):
    _fields_ = [("size", ctypes.c_int), ("sensors", _AdlSingleSensorData * _ADL_PMLOG_MAX_SENSORS)]


class Adl2TelemetryReader:
    """Thread-safe AMD Display Library (atiadlxx.dll) reader for temp, power, and load."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._adl: Any = None
        self._ctx: ctypes.c_void_p | None = None
        self._unavailable = False

    def close(self) -> None:
        with self._lock:
            if self._adl is not None and self._ctx is not None and self._ctx.value:
                with contextlib.suppress(Exception):
                    self._adl.ADL2_Main_Control_Destroy(self._ctx)
            self._ctx = None
            self._unavailable = False

    def _ensure_init_locked(self) -> bool:
        if self._ctx is not None and self._ctx.value:
            return True
        if self._unavailable or sys.platform != "win32" or _adl_malloc is None:
            return False
        try:
            adl = ctypes.CDLL("atiadlxx.dll")
            adl.ADL2_Main_Control_Create.argtypes = [
                ctypes.c_void_p,
                ctypes.c_int,
                ctypes.POINTER(ctypes.c_void_p),
            ]
            adl.ADL2_Main_Control_Create.restype = ctypes.c_int
            adl.ADL2_Main_Control_Destroy.argtypes = [ctypes.c_void_p]
            adl.ADL2_Main_Control_Destroy.restype = ctypes.c_int
            adl.ADL2_Adapter_NumberOfAdapters_Get.argtypes = [
                ctypes.c_void_p,
                ctypes.POINTER(ctypes.c_int),
            ]
            adl.ADL2_Adapter_NumberOfAdapters_Get.restype = ctypes.c_int
            adl.ADL2_Adapter_AdapterInfo_Get.argtypes = [
                ctypes.c_void_p,
                ctypes.POINTER(_AdlAdapterInfo),
                ctypes.c_int,
            ]
            adl.ADL2_Adapter_AdapterInfo_Get.restype = ctypes.c_int
        except OSError, AttributeError:
            self._unavailable = True
            return False

        ctx = ctypes.c_void_p()
        if adl.ADL2_Main_Control_Create(_adl_malloc, 1, ctypes.byref(ctx)) != 0 or not ctx.value:
            self._unavailable = True
            return False
        self._adl = adl
        self._ctx = ctx
        return True

    def sample(self) -> list[AdlAdapterMetrics]:
        if sys.platform != "win32":
            return []
        with self._lock:
            try:
                if not self._ensure_init_locked():
                    return []
                num_adapters = ctypes.c_int(0)
                if (
                    self._adl.ADL2_Adapter_NumberOfAdapters_Get(
                        self._ctx, ctypes.byref(num_adapters)
                    )
                    != 0
                    or num_adapters.value <= 0
                ):
                    return []

                infos = (_AdlAdapterInfo * num_adapters.value)()
                if (
                    self._adl.ADL2_Adapter_AdapterInfo_Get(self._ctx, infos, ctypes.sizeof(infos))
                    != 0
                ):
                    return []

                by_bdf: dict[tuple[int, int, int], _AdlAdapterInfo] = {}
                for info in infos:
                    if info.iVendorID not in (_ADL_VENDOR_ID_AMD, _PCI_VENDOR_ID_AMD):
                        continue
                    bdf = (info.iBusNumber, info.iDeviceNumber, info.iFunctionNumber)
                    prev = by_bdf.get(bdf)
                    if prev is None or (not prev.iPresent and info.iPresent):
                        by_bdf[bdf] = info

                pmlog_fn = getattr(self._adl, "ADL2_New_QueryPMLogData_Get", None)
                if pmlog_fn is not None:
                    pmlog_fn.argtypes = [
                        ctypes.c_void_p,
                        ctypes.c_int,
                        ctypes.POINTER(_AdlPMLogDataOutput),
                    ]
                    pmlog_fn.restype = ctypes.c_int
                od_temp_fn = getattr(self._adl, "ADL2_OverdriveN_Temperature_Get", None)
                if od_temp_fn is not None:
                    od_temp_fn.argtypes = [
                        ctypes.c_void_p,
                        ctypes.c_int,
                        ctypes.c_int,
                        ctypes.POINTER(ctypes.c_int),
                    ]
                    od_temp_fn.restype = ctypes.c_int
                vram_fn = getattr(self._adl, "ADL2_Adapter_DedicatedVRAMUsage_Get", None)
                if vram_fn is not None:
                    vram_fn.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
                    vram_fn.restype = ctypes.c_int

                results: list[AdlAdapterMetrics] = []
                for info in by_bdf.values():
                    idx = info.iAdapterIndex
                    name = info.strAdapterName.decode("utf-8", errors="replace").strip()
                    util_pct: int | None = None
                    temp_c: int | None = None
                    power_watts: float | None = None
                    vram_used_mb: int | None = None

                    if pmlog_fn is not None:
                        pm_out = _AdlPMLogDataOutput(size=ctypes.sizeof(_AdlPMLogDataOutput))
                        if pmlog_fn(self._ctx, idx, ctypes.byref(pm_out)) == 0:
                            sensors = {
                                sid: (
                                    bool(pm_out.sensors[sid].supported),
                                    int(pm_out.sensors[sid].value),
                                )
                                for sid in (8, 19, 23, 27, 73)
                            }
                            util_pct, temp_c, power_watts = extract_adl_pmlog_metrics(sensors)

                    if temp_c is None and od_temp_fn is not None:
                        t_milli = ctypes.c_int(0)
                        if (
                            od_temp_fn(self._ctx, idx, 1, ctypes.byref(t_milli)) == 0
                            and t_milli.value > 0
                        ):
                            temp_c = int(round(t_milli.value / 1000.0))

                    if vram_fn is not None:
                        used_mb = ctypes.c_int(0)
                        if (
                            vram_fn(self._ctx, idx, ctypes.byref(used_mb)) == 0
                            and used_mb.value >= 0
                        ):
                            vram_used_mb = int(used_mb.value)

                    results.append(
                        AdlAdapterMetrics(
                            name=name,
                            utilization_pct=util_pct,
                            temperature_c=temp_c,
                            power_watts=power_watts,
                            vram_used_mb=vram_used_mb,
                        )
                    )
                return results
            except Exception:
                return []
