from __future__ import annotations

import atexit
import contextlib
import ctypes
import sys
import threading
import time
from typing import Any

from backend.system.gpu_amd_adl import Adl2TelemetryReader
from backend.system.gpu_amd_windows_parsers import (
    AdlAdapterMetrics,
    WinAmdAdapter,
    extract_adl_pmlog_metrics,
    merge_windows_amd_telemetry,
    norm_adapter_name,
    parse_pdh_engine_entries,
    parse_pdh_vram_entries,
)
from backend.system.schemas import GpuInfo

_PDH_FMT_DOUBLE = 0x00000200
_PDH_FMT_LARGE = 0x00000400
_DXGI_VENDOR_ID_AMD = 0x1002
_DXGI_ADAPTER_FLAG_SOFTWARE = 2


def _read_registry_amd_adapters() -> list[WinAmdAdapter]:
    if sys.platform != "win32":
        return []
    import winreg

    class_path = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
    adapters: list[WinAmdAdapter] = []
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, class_path) as base_key:
            for idx in range(winreg.QueryInfoKey(base_key)[0]):
                sub_name = winreg.EnumKey(base_key, idx)
                if not sub_name.isdigit():
                    continue
                with contextlib.suppress(OSError), winreg.OpenKey(base_key, sub_name) as sub:
                    provider = desc = ""
                    driver_ver = None
                    with contextlib.suppress(OSError):
                        provider = str(winreg.QueryValueEx(sub, "ProviderName")[0])
                    with contextlib.suppress(OSError):
                        desc = str(winreg.QueryValueEx(sub, "DriverDesc")[0])
                    with contextlib.suppress(OSError):
                        driver_ver = (
                            str(winreg.QueryValueEx(sub, "DriverVersion")[0]).strip() or None
                        )
                    if not any(
                        tok in f"{provider} {desc}".lower()
                        for tok in ("amd", "advanced micro devices", "radeon")
                    ):
                        continue

                    vram_bytes = 0
                    for val_name in (
                        "HardwareInformation.qwMemorySize",
                        "HardwareInformation.MemorySize",
                    ):
                        with contextlib.suppress(OSError):
                            raw_mem, _ = winreg.QueryValueEx(sub, val_name)
                            if isinstance(raw_mem, int):
                                vram_bytes = raw_mem
                            elif isinstance(raw_mem, (bytes, bytearray)) and len(raw_mem) <= 8:
                                vram_bytes = int.from_bytes(raw_mem, "little")
                            if vram_bytes > 0:
                                break
                    vram_mb = int(vram_bytes // (1024 * 1024))
                    if vram_mb >= 4096:
                        adapters.append(
                            WinAmdAdapter(
                                name=desc.strip() or "AMD Radeon GPU",
                                vram_total_mb=vram_mb,
                                driver_version=driver_ver,
                            )
                        )
    except OSError:
        return []
    return adapters


def _enumerate_dxgi_amd_adapters() -> list[WinAmdAdapter]:
    if sys.platform != "win32":
        return []
    from ctypes import wintypes

    windll = getattr(ctypes, "windll", None)
    winfunctype = getattr(ctypes, "WINFUNCTYPE", None)
    if windll is None or winfunctype is None:
        return []

    class _GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", ctypes.c_uint32),
            ("Data2", ctypes.c_uint16),
            ("Data3", ctypes.c_uint16),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    class _LUID(ctypes.Structure):
        _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", wintypes.LONG)]

    class _DXGI_ADAPTER_DESC1(ctypes.Structure):
        _fields_ = [
            ("Description", wintypes.WCHAR * 128),
            ("VendorId", wintypes.UINT),
            ("DeviceId", wintypes.UINT),
            ("SubSysId", wintypes.UINT),
            ("Revision", wintypes.UINT),
            ("DedicatedVideoMemory", ctypes.c_size_t),
            ("DedicatedSystemMemory", ctypes.c_size_t),
            ("SharedSystemMemory", ctypes.c_size_t),
            ("AdapterLuid", _LUID),
            ("Flags", wintypes.UINT),
        ]

    iid = _GUID(
        0x770AAE78,
        0xF26F,
        0x4DBA,
        (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87),
    )
    try:
        dxgi = windll.dxgi
    except OSError:
        return []

    factory = ctypes.c_void_p()
    if dxgi.CreateDXGIFactory1(ctypes.byref(iid), ctypes.byref(factory)) != 0 or not factory.value:
        return []

    release_fn = winfunctype(wintypes.ULONG, ctypes.c_void_p)
    enum_fn = winfunctype(
        ctypes.c_long, ctypes.c_void_p, wintypes.UINT, ctypes.POINTER(ctypes.c_void_p)
    )
    desc_fn = winfunctype(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(_DXGI_ADAPTER_DESC1))

    adapters: list[WinAmdAdapter] = []
    seen_luids: set[str] = set()
    f_vtbl = ctypes.cast(
        ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p)
    )
    try:
        enum_adapters1 = enum_fn(f_vtbl[12])
        idx = 0
        while True:
            adapter = ctypes.c_void_p()
            if enum_adapters1(factory, idx, ctypes.byref(adapter)) != 0 or not adapter.value:
                break
            idx += 1
            a_vtbl = ctypes.cast(
                ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p))[0],
                ctypes.POINTER(ctypes.c_void_p),
            )
            try:
                desc = _DXGI_ADAPTER_DESC1()
                if desc_fn(a_vtbl[10])(adapter, ctypes.byref(desc)) != 0:
                    continue
                if desc.VendorId != _DXGI_VENDOR_ID_AMD or (
                    desc.Flags & _DXGI_ADAPTER_FLAG_SOFTWARE
                ):
                    continue
                vram_mb = int(desc.DedicatedVideoMemory // (1024 * 1024))
                if vram_mb < 4096:
                    continue
                luid = (
                    f"luid_0x{desc.AdapterLuid.HighPart & 0xFFFFFFFF:08x}"
                    f"_0x{desc.AdapterLuid.LowPart & 0xFFFFFFFF:08x}"
                )
                if luid in seen_luids:
                    continue
                seen_luids.add(luid)
                adapters.append(
                    WinAmdAdapter(
                        name=str(desc.Description).strip() or "AMD Radeon GPU",
                        vram_total_mb=vram_mb,
                        luid=luid,
                    )
                )
            finally:
                release_fn(a_vtbl[2])(adapter)
    except Exception:
        return []
    finally:
        release_fn(f_vtbl[2])(factory)
    return adapters


class _PdhGpuMonitor:
    """Thread-safe Windows PDH reader for GPU dedicated VRAM usage and engine utilization."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pdh: Any = None
        self._query: Any = None
        self._vram_counter: Any = None
        self._eng_counter: Any = None
        self._primed = False

    def close(self) -> None:
        with self._lock:
            self._close_locked()

    def _close_locked(self) -> None:
        if self._pdh is not None and self._query is not None and self._query.value:
            with contextlib.suppress(Exception):
                self._pdh.PdhCloseQuery(self._query)
        self._query = None
        self._vram_counter = None
        self._eng_counter = None
        self._primed = False

    def _ensure_open_locked(self) -> bool:
        if self._query is not None and self._query.value:
            return True
        from ctypes import wintypes

        windll = getattr(ctypes, "windll", None)
        if windll is None:
            return False
        try:
            pdh = windll.pdh
        except OSError:
            return False

        pdh.PdhOpenQueryW.argtypes = [
            wintypes.LPCWSTR,
            ctypes.c_void_p,
            ctypes.POINTER(wintypes.HANDLE),
        ]
        pdh.PdhOpenQueryW.restype = ctypes.c_uint32
        pdh.PdhAddEnglishCounterW.argtypes = [
            wintypes.HANDLE,
            wintypes.LPCWSTR,
            ctypes.c_void_p,
            ctypes.POINTER(wintypes.HANDLE),
        ]
        pdh.PdhAddEnglishCounterW.restype = ctypes.c_uint32
        pdh.PdhCollectQueryData.argtypes = [wintypes.HANDLE]
        pdh.PdhCollectQueryData.restype = ctypes.c_uint32
        pdh.PdhGetFormattedCounterArrayW.argtypes = [
            wintypes.HANDLE,
            ctypes.c_uint32,
            ctypes.POINTER(wintypes.DWORD),
            ctypes.POINTER(wintypes.DWORD),
            ctypes.c_void_p,
        ]
        pdh.PdhGetFormattedCounterArrayW.restype = ctypes.c_uint32
        pdh.PdhCloseQuery.argtypes = [wintypes.HANDLE]
        pdh.PdhCloseQuery.restype = ctypes.c_uint32

        q = wintypes.HANDLE()
        if pdh.PdhOpenQueryW(None, None, ctypes.byref(q)) != 0 or not q.value:
            return False
        vram_c = wintypes.HANDLE()
        eng_c = wintypes.HANDLE()
        rc_vram = pdh.PdhAddEnglishCounterW(
            q, r"\GPU Adapter Memory(*)\Dedicated Usage", None, ctypes.byref(vram_c)
        )
        rc_eng = pdh.PdhAddEnglishCounterW(
            q, r"\GPU Engine(*)\Utilization Percentage", None, ctypes.byref(eng_c)
        )
        if rc_vram != 0 and rc_eng != 0:
            pdh.PdhCloseQuery(q)
            return False

        self._pdh = pdh
        self._query = q
        self._vram_counter = vram_c if rc_vram == 0 else None
        self._eng_counter = eng_c if rc_eng == 0 else None
        self._primed = False
        return True

    def _read_array_locked(self, counter: Any, fmt: int, val_ctype: Any) -> list[tuple[str, Any]]:
        from ctypes import wintypes

        class _Val(ctypes.Structure):
            _fields_ = [("CStatus", wintypes.DWORD), ("_pad", wintypes.DWORD), ("Val", val_ctype)]

        class _Item(ctypes.Structure):
            _fields_ = [("szName", wintypes.LPWSTR), ("FmtValue", _Val)]

        buf_size = wintypes.DWORD(0)
        count = wintypes.DWORD(0)
        self._pdh.PdhGetFormattedCounterArrayW(
            counter, fmt, ctypes.byref(buf_size), ctypes.byref(count), None
        )
        if buf_size.value <= 0 or count.value <= 0:
            return []
        buf = ctypes.create_string_buffer(buf_size.value)
        if (
            self._pdh.PdhGetFormattedCounterArrayW(
                counter, fmt, ctypes.byref(buf_size), ctypes.byref(count), buf
            )
            != 0
        ):
            return []
        items = ctypes.cast(buf, ctypes.POINTER(_Item * count.value)).contents
        return [
            (items[i].szName, items[i].FmtValue.Val)
            for i in range(count.value)
            if items[i].FmtValue.CStatus in (0, 1) and items[i].szName
        ]

    def sample(self) -> tuple[dict[str, int], dict[str, int]]:
        if sys.platform != "win32":
            return {}, {}
        with self._lock:
            try:
                if not self._ensure_open_locked():
                    return {}, {}
                if self._pdh.PdhCollectQueryData(self._query) != 0:
                    self._close_locked()
                    return {}, {}
                if not self._primed:
                    time.sleep(0.08)
                    if self._pdh.PdhCollectQueryData(self._query) != 0:
                        self._close_locked()
                        return {}, {}
                    self._primed = True

                vram_entries = (
                    [
                        (n, int(v))
                        for n, v in self._read_array_locked(
                            self._vram_counter, _PDH_FMT_LARGE, ctypes.c_int64
                        )
                    ]
                    if self._vram_counter is not None
                    else []
                )
                eng_entries = (
                    [
                        (n, float(v))
                        for n, v in self._read_array_locked(
                            self._eng_counter, _PDH_FMT_DOUBLE, ctypes.c_double
                        )
                    ]
                    if self._eng_counter is not None
                    else []
                )
                return parse_pdh_vram_entries(vram_entries), parse_pdh_engine_entries(eng_entries)
            except Exception:
                self._close_locked()
                return {}, {}


_PDH_MONITOR = _PdhGpuMonitor()
_ADL_READER = Adl2TelemetryReader()
atexit.register(_PDH_MONITOR.close)
atexit.register(_ADL_READER.close)


def reset_windows_amd_telemetry_cache() -> None:
    """Close and reset Windows PDH and ADL2 handles (used in tests and shutdown)."""
    _PDH_MONITOR.close()
    _ADL_READER.close()


def collect_amd_gpus_windows(rocm_version: str | None = None) -> list[GpuInfo]:
    """Collect AMD GPU metadata and live telemetry on Windows via DXGI, registry, PDH, and ADL2."""
    if sys.platform != "win32":
        return []

    reg_adapters = _read_registry_amd_adapters()
    dxgi_adapters = _enumerate_dxgi_amd_adapters()

    reg_drivers: dict[str, str] = {
        norm_adapter_name(a.name): a.driver_version for a in reg_adapters if a.driver_version
    }
    adapters = (
        [
            WinAmdAdapter(
                name=a.name,
                vram_total_mb=a.vram_total_mb,
                luid=a.luid,
                driver_version=a.driver_version or reg_drivers.get(norm_adapter_name(a.name)),
            )
            for a in dxgi_adapters
        ]
        if dxgi_adapters
        else reg_adapters
    )
    if not adapters:
        return []

    pdh_vram_mb, pdh_util_pct = _PDH_MONITOR.sample()
    adl_metrics = _ADL_READER.sample()
    return merge_windows_amd_telemetry(
        adapters,
        pdh_vram_mb=pdh_vram_mb,
        pdh_util_pct=pdh_util_pct,
        adl_metrics=adl_metrics,
        rocm_version=rocm_version,
    )


__all__ = [
    "AdlAdapterMetrics",
    "WinAmdAdapter",
    "collect_amd_gpus_windows",
    "extract_adl_pmlog_metrics",
    "merge_windows_amd_telemetry",
    "parse_pdh_engine_entries",
    "parse_pdh_vram_entries",
    "reset_windows_amd_telemetry_cache",
]
