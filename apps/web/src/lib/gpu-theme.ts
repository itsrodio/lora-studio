import type { GpuInfo } from "@/lib/api";

export type GpuVendor = GpuInfo["vendor"];

export interface GpuVendorTheme {
  label: string;
  dotClass: string;
  badgeClass: string;
  cardAccentClass: string;
  statCardClass: string;
}

const GPU_VENDOR_THEMES: Record<GpuVendor, GpuVendorTheme> = {
  nvidia: {
    label: "NVIDIA",
    dotClass: "bg-emerald-500 shadow-[0_0_8px_#10b981]",
    badgeClass: "border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    cardAccentClass:
      "ring-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.05] via-transparent to-transparent",
    statCardClass: "bg-emerald-500/[0.04] ring-emerald-500/15",
  },
  amd: {
    label: "AMD",
    dotClass: "bg-red-500 shadow-[0_0_8px_#ef4444]",
    badgeClass: "border-red-500/30 bg-red-500/15 text-red-600 dark:text-red-400",
    cardAccentClass:
      "ring-red-500/25 bg-gradient-to-br from-red-500/[0.06] via-transparent to-transparent",
    statCardClass: "bg-red-500/[0.04] ring-red-500/15",
  },
  intel: {
    label: "Intel",
    dotClass: "bg-sky-500 shadow-[0_0_8px_#0ea5e9]",
    badgeClass: "border-sky-500/30 bg-sky-500/15 text-sky-600 dark:text-sky-400",
    cardAccentClass:
      "ring-sky-500/25 bg-gradient-to-br from-sky-500/[0.05] via-transparent to-transparent",
    statCardClass: "bg-sky-500/[0.04] ring-sky-500/15",
  },
  apple: {
    label: "Apple",
    dotClass: "bg-zinc-400 shadow-[0_0_8px_#a1a1aa]",
    badgeClass: "border-zinc-500/30 bg-zinc-500/15 text-zinc-600 dark:text-zinc-300",
    cardAccentClass:
      "ring-zinc-400/25 bg-gradient-to-br from-zinc-400/[0.05] via-transparent to-transparent",
    statCardClass: "bg-zinc-400/[0.05] ring-zinc-400/15",
  },
  cpu: {
    label: "CPU",
    dotClass: "bg-emerald-500 shadow-[0_0_8px_#10b981]",
    badgeClass: "border-border bg-secondary text-secondary-foreground",
    cardAccentClass: "",
    statCardClass: "bg-muted/30",
  },
};

export function getGpuVendorTheme(vendor?: GpuVendor | null): GpuVendorTheme {
  return GPU_VENDOR_THEMES[vendor ?? "cpu"];
}

export function getVramUsagePct(
  gpu: Pick<GpuInfo, "vram_used_mb" | "vram_total_mb"> | null,
): number {
  if (!gpu || gpu.vram_total_mb <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((gpu.vram_used_mb / gpu.vram_total_mb) * 100)));
}

export function getVramProgressIndicatorClass(vramPct: number): string {
  if (vramPct > 88) {
    return "[&_[data-slot=progress-indicator]]:bg-rose-500";
  }
  if (vramPct > 70) {
    return "[&_[data-slot=progress-indicator]]:bg-amber-500";
  }
  return "[&_[data-slot=progress-indicator]]:bg-emerald-500";
}
