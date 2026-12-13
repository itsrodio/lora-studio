import { Cpu, Gauge, HardDrive, Thermometer, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import type { SystemInfoResponse } from "@/lib/api";

interface HardwareBarProps {
  systemInfo: SystemInfoResponse | null;
  connected: boolean;
}

function formatGb(mb: number): string {
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function HardwareBar({ systemInfo, connected }: HardwareBarProps) {
  const gpu = systemInfo?.gpus?.[0] ?? null;
  const vramPct =
    gpu && gpu.vram_total_mb > 0 ? Math.round((gpu.vram_used_mb / gpu.vram_total_mb) * 100) : 0;
  const ramPct = systemInfo ? Math.round(systemInfo.memory.usage_pct) : 0;

  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card/80 px-4 py-2 text-xs text-muted-foreground backdrop-blur">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span
            className={`size-2 rounded-full ${
              connected ? "bg-emerald-500 shadow-[0_0_8px_#10b981]" : "bg-amber-500"
            }`}
          />
          <span className="font-medium text-foreground">
            {gpu ? gpu.name : systemInfo ? "CPU Mode (No NVIDIA GPU)" : "Profiling hardware..."}
          </span>
        </div>

        {gpu && (
          <>
            <Separator orientation="vertical" className="hidden h-3.5 sm:block" />
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">VRAM</span>
              <Progress
                value={Math.min(vramPct, 100)}
                className={`w-28 [&_[data-slot=progress-track]]:h-2 ${
                  vramPct > 88
                    ? "[&_[data-slot=progress-indicator]]:bg-rose-500"
                    : vramPct > 70
                      ? "[&_[data-slot=progress-indicator]]:bg-amber-500"
                      : "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                }`}
              />
              <span className="tabular-nums text-foreground">
                {formatGb(gpu.vram_used_mb)} / {formatGb(gpu.vram_total_mb)}
              </span>
            </div>

            {gpu.utilization_pct !== null && gpu.utilization_pct !== undefined && (
              <span className="hidden items-center gap-1 sm:inline-flex tabular-nums">
                <Gauge className="size-3.5" />
                {gpu.utilization_pct}%
              </span>
            )}

            {gpu.temperature_c !== null && gpu.temperature_c !== undefined && (
              <span className="hidden items-center gap-1 md:inline-flex tabular-nums">
                <Thermometer className="size-3.5" />
                {gpu.temperature_c}°C
              </span>
            )}

            <div className="hidden items-center gap-1 lg:flex">
              {gpu.cuda_version && (
                <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                  CUDA {gpu.cuda_version}
                </Badge>
              )}
              {gpu.supports_bf16 && (
                <Badge
                  variant="outline"
                  className="h-4.5 border-emerald-500/30 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-500 dark:text-emerald-400"
                >
                  bf16
                </Badge>
              )}
              {gpu.supports_fp8 && (
                <Badge
                  variant="outline"
                  className="h-4.5 border-sky-500/30 bg-sky-500/15 px-1.5 text-[10px] text-sky-500 dark:text-sky-400"
                >
                  fp8
                </Badge>
              )}
            </div>
          </>
        )}
      </div>

      {systemInfo && (
        <div className="flex items-center gap-4 tabular-nums">
          <span className="hidden items-center gap-1.5 sm:inline-flex">
            <HardDrive className="size-3.5" />
            RAM {formatGb(systemInfo.memory.used_mb)} / {formatGb(systemInfo.memory.total_mb)} (
            {ramPct}%)
          </span>
          <span className="hidden items-center gap-1.5 xl:inline-flex">
            <Cpu className="size-3.5" />
            CPU {Math.round(systemInfo.cpu.usage_pct)}%
          </span>
          {gpu?.power_watts !== null && gpu?.power_watts !== undefined && (
            <span className="hidden items-center gap-1 xl:inline-flex">
              <Zap className="size-3.5" />
              {gpu.power_watts}W
            </span>
          )}
        </div>
      )}
    </footer>
  );
}
