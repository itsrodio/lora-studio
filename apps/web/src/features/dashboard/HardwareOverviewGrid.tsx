import { cn } from "cn";
import { Cpu, Gauge, HardDrive, Thermometer, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import type { SystemInfoResponse } from "@/lib/api";
import { formatGb } from "@/lib/format";
import { getGpuVendorTheme, getVramProgressIndicatorClass, getVramUsagePct } from "@/lib/gpu-theme";

interface HardwareOverviewGridProps {
  systemInfo: SystemInfoResponse | null;
  stacked?: boolean;
}

export function HardwareOverviewGrid({ systemInfo, stacked = false }: HardwareOverviewGridProps) {
  const gpu = systemInfo?.gpus?.[0] ?? null;
  const vendorTheme = getGpuVendorTheme(gpu?.vendor);
  const vramPct = getVramUsagePct(gpu);

  return (
    <div className={stacked ? "grid gap-4" : "grid gap-4 lg:grid-cols-3"}>
      <Card className={cn(!stacked && "lg:col-span-2", gpu && vendorTheme.cardAccentClass)}>
        <CardHeader>
          <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {gpu && <span className={cn("size-2 shrink-0 rounded-full", vendorTheme.dotClass)} />}
            <span>Primary Accelerator</span>
            {gpu && (
              <Badge
                variant="outline"
                className={cn(
                  "h-4 px-1.5 text-[10px] font-semibold tracking-normal",
                  vendorTheme.badgeClass,
                )}
              >
                {vendorTheme.label}
              </Badge>
            )}
          </div>
          <CardTitle className="text-lg">{gpu ? gpu.name : "No Supported GPU Detected"}</CardTitle>
          <CardDescription
            className={gpu ? "text-xs" : "text-xs text-amber-600 dark:text-amber-400"}
          >
            {gpu
              ? gpu.vendor === "amd"
                ? `Driver ${gpu.driver_version ?? "—"} · ROCm ${gpu.rocm_version ?? "—"} · Arch ${gpu.architecture ?? "—"}`
                : gpu.vendor === "apple"
                  ? `Apple Silicon · Metal MPS · ${gpu.driver_version ?? "macOS"}`
                  : `Driver ${gpu.driver_version ?? "—"} · CUDA ${gpu.cuda_version ?? "—"} · Compute Capability ${gpu.compute_capability ?? "—"}`
              : (systemInfo?.gpu_error ?? "Waiting for hardware telemetry...")}
          </CardDescription>
          {gpu && (
            <CardAction>
              <div className="flex items-center gap-1.5">
                <Badge
                  variant={gpu.supports_bf16 ? "outline" : "secondary"}
                  className={
                    gpu.supports_bf16
                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "text-muted-foreground line-through"
                  }
                >
                  bf16
                </Badge>
                <Badge
                  variant={gpu.supports_fp8 ? "outline" : "secondary"}
                  className={
                    gpu.supports_fp8
                      ? "border-sky-500/30 bg-sky-500/15 text-sky-600 dark:text-sky-400"
                      : "text-muted-foreground line-through"
                  }
                >
                  fp8
                </Badge>
              </div>
            </CardAction>
          )}
        </CardHeader>

        {gpu && (
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">
                  {gpu.vendor === "apple" ? "Unified Memory Budget" : "VRAM Allocation"}
                </span>
                <span className="font-medium tabular-nums">
                  {formatGb(gpu.vram_used_mb)} used · {formatGb(gpu.vram_free_mb)} free ·{" "}
                  {formatGb(gpu.vram_total_mb)} total
                </span>
              </div>
              <Progress
                value={vramPct}
                className={cn(
                  "[&_[data-slot=progress-track]]:h-2",
                  getVramProgressIndicatorClass(vramPct),
                )}
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <Card size="sm" className={vendorTheme.statCardClass}>
                <CardContent className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Gauge className="size-3" /> GPU Load
                  </div>
                  <div className="text-lg font-semibold tabular-nums">
                    {gpu.utilization_pct ?? "—"}%
                  </div>
                </CardContent>
              </Card>
              <Card size="sm" className={vendorTheme.statCardClass}>
                <CardContent className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Thermometer className="size-3" /> Temp
                  </div>
                  <div className="text-lg font-semibold tabular-nums">
                    {gpu.temperature_c ?? "—"}°C
                  </div>
                </CardContent>
              </Card>
              <Card size="sm" className={vendorTheme.statCardClass}>
                <CardContent className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Zap className="size-3" /> Power
                  </div>
                  <div className="text-lg font-semibold tabular-nums">
                    {gpu.power_watts ?? "—"} W
                  </div>
                </CardContent>
              </Card>
            </div>
          </CardContent>
        )}
      </Card>

      {/* System Memory & CPU */}
      <Card className="justify-between">
        <CardHeader>
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <HardDrive className="size-3.5" /> System Memory
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-between gap-4">
          {systemInfo ? (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-semibold tabular-nums">
                  {formatGb(systemInfo.memory.used_mb)}
                </span>
                <span className="text-xs text-muted-foreground">
                  of {formatGb(systemInfo.memory.total_mb)}
                </span>
              </div>
              <Progress
                value={Math.min(100, Math.round(systemInfo.memory.usage_pct))}
                className="[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-sky-500"
              />
              <div className="text-xs text-muted-foreground">
                {formatGb(systemInfo.memory.available_mb)} available for offloading
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-2 w-full" />
              <Skeleton className="h-3.5 w-44" />
            </div>
          )}

          <div className="space-y-2.5">
            <Separator />
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Cpu className="size-3.5" /> Processor
            </div>
            {systemInfo ? (
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-medium">
                  {systemInfo.cpu.physical_cores} cores / {systemInfo.cpu.logical_cores} threads
                </div>
                <div className="text-sm font-semibold tabular-nums">
                  {Math.round(systemInfo.cpu.usage_pct)}%
                </div>
              </div>
            ) : (
              <Skeleton className="h-5 w-40" />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
