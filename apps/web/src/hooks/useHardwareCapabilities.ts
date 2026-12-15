import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  api,
  type HardwareCapabilitiesResponse,
  type HardwareProfile,
  type OptionCapability,
} from "@/lib/api";

export const HW_CAPABILITIES_CHANGED_EVENT = "lora-studio:hw-capabilities-changed";

export function notifyHardwareCapabilitiesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(HW_CAPABILITIES_CHANGED_EVENT));
  }
}

export function indexCapabilities(
  items: readonly OptionCapability[] | undefined,
): Map<string, OptionCapability> {
  const map = new Map<string, OptionCapability>();
  if (!items) return map;
  for (const item of items) {
    map.set(item.id, item);
  }
  return map;
}

export function filterOptionsByCapability<T extends { value: string }>(
  options: readonly T[],
  capMap: Map<string, OptionCapability>,
  hideUnsupported: boolean,
): { visible: T[]; hiddenCount: number; unsupportedCount: number } {
  const unsupportedCount = options.filter(
    (opt) => capMap.get(opt.value)?.support === "unsupported",
  ).length;

  if (!hideUnsupported || capMap.size === 0) {
    return { visible: [...options], hiddenCount: 0, unsupportedCount };
  }

  const supported = options.filter((opt) => capMap.get(opt.value)?.support !== "unsupported");
  // Never leave a selector completely empty (e.g. CPU-only training Dry-Run fallback)
  if (supported.length === 0) {
    return { visible: [...options], hiddenCount: 0, unsupportedCount };
  }

  return {
    visible: supported,
    hiddenCount: options.length - supported.length,
    unsupportedCount,
  };
}

export function pickRecommendedOption<T extends { value: string }>(
  visible: readonly T[],
  capMap: Map<string, OptionCapability>,
): T["value"] | null {
  if (visible.length === 0) return null;
  const recSupported = visible.find((opt) => {
    const cap = capMap.get(opt.value);
    return cap?.recommended && cap.support === "supported";
  });
  if (recSupported) return recSupported.value;

  const firstSupported = visible.find((opt) => capMap.get(opt.value)?.support === "supported");
  if (firstSupported) return firstSupported.value;

  const firstWarning = visible.find((opt) => capMap.get(opt.value)?.support === "warning");
  if (firstWarning) return firstWarning.value;

  return visible[0].value;
}

export function formatHardwareLabel(hw: HardwareProfile | undefined): string {
  if (!hw) return "detected hardware";
  if (hw.gpu_vendor === "cpu" || !hw.gpu_name) {
    return "CPU mode";
  }
  const vramGb = hw.vram_total_mb ? (hw.vram_total_mb / 1024).toFixed(1) : null;
  return vramGb ? `${hw.gpu_name} (${vramGb} GB)` : hw.gpu_name;
}

export function useHardwareCapabilities(enabled = true) {
  const [capabilities, setCapabilities] = useState<HardwareCapabilitiesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingMode, setSavingMode] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getHardwareCapabilities();
      setCapabilities(data);
    } catch {
      // handled silently; controls remain usable with defaults
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);

    const onChanged = () => {
      void refresh();
    };
    window.addEventListener(HW_CAPABILITIES_CHANGED_EVENT, onChanged);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(HW_CAPABILITIES_CHANGED_EVENT, onChanged);
    };
  }, [enabled, refresh]);

  const setHideUnsupported = useCallback(
    async (hide: boolean) => {
      setSavingMode(true);
      setCapabilities((prev) => (prev ? { ...prev, hide_unsupported_options: hide } : prev));
      try {
        await api.updateAppSettings({ clear_hf_token: false, hide_unsupported_options: hide });
        notifyHardwareCapabilitiesChanged();
        toast.info(
          hide
            ? "Smart hardware filter enabled — unsupported options hidden"
            : "Advanced Mode enabled — showing all hardware options",
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to update hardware filter mode");
        void refresh();
      } finally {
        setSavingMode(false);
      }
    },
    [refresh],
  );

  const hideUnsupported = capabilities?.hide_unsupported_options ?? true;

  return {
    capabilities,
    hideUnsupported,
    loading,
    savingMode,
    setHideUnsupported,
    refresh,
  };
}
