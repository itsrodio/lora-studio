import { cn } from "cn";
import { Cpu, Gauge, HardDrive, Server, Thermometer, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { RemoteServerStatusState } from "@/hooks/useRemoteServerStatus";
import type { SystemInfoResponse } from "@/lib/api";
import { formatGb } from "@/lib/format";
import { getGpuVendorTheme, getVramProgressIndicatorClass, getVramUsagePct } from "@/lib/gpu-theme";

interface HardwareBarProps {
  systemInfo: SystemInfoResponse | null;
  connected: boolean;
  remoteStatus?: RemoteServerStatusState;
  onOpenRemoteSettings?: () => void;
}

export function HardwareBar({
  systemInfo,
  connected,
  remoteStatus,
  onOpenRemoteSettings,
}: HardwareBarProps) {
  const gpu = systemInfo?.gpus?.[0] ?? null;
  const vendorTheme = getGpuVendorTheme(gpu?.vendor);
  const vramPct = getVramUsagePct(gpu);
  const ramPct = systemInfo ? Math.round(systemInfo.memory.usage_pct) : 0;

  const remoteEnabled = Boolean(remoteStatus?.config?.enabled && remoteStatus.config?.url);
  const remoteProbe = remoteStatus?.probe ?? null;
  const remoteOk = Boolean(remoteProbe?.reachable && remoteProbe?.auth_ok);
  const remoteGpu = remoteProbe?.gpus?.[0] ?? null;
  const remoteLabel = remoteStatus?.config?.name || remoteStatus?.config?.url || "Remote";

  return (
    <footer className="flex h-8 shrink-0 items-center justify-between gap-3 border-t border-border bg-card/80 px-3 text-[11px] text-muted-foreground backdrop-blur sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <Tooltip>
          <TooltipTrigger render={<div className="flex min-w-0 items-center gap-2" />}>
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                connected ? vendorTheme.dotClass : "bg-amber-500 animate-pulse",
              )}
            />
            <span className="truncate font-medium text-foreground">
              {gpu ? gpu.name : systemInfo ? "CPU Mode (No GPU)" : "Profiling hardware..."}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {connected
              ? gpu
                ? `${vendorTheme.label} · Backend telemetry connected`
                : "Backend telemetry connected"
              : "Connecting to local Python backend"}
          </TooltipContent>
        </Tooltip>

        {gpu && (
          <>
            <Separator orientation="vertical" className="hidden h-3.5 sm:block" />
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-muted-foreground">VRAM</span>
              <Progress
                value={vramPct}
                className={cn(
                  "w-24 [&_[data-slot=progress-track]]:h-1.5",
                  getVramProgressIndicatorClass(vramPct),
                )}
              />
              <span className="tabular-nums text-foreground">
                {formatGb(gpu.vram_used_mb, 1)} / {formatGb(gpu.vram_total_mb, 1)}
              </span>
            </div>

            {gpu.utilization_pct !== null && gpu.utilization_pct !== undefined && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="hidden shrink-0 items-center gap-1 tabular-nums sm:inline-flex" />
                  }
                >
                  <Gauge className="size-3" />
                  {gpu.utilization_pct}%
                </TooltipTrigger>
                <TooltipContent>GPU utilization</TooltipContent>
              </Tooltip>
            )}

            {gpu.temperature_c !== null && gpu.temperature_c !== undefined && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="hidden shrink-0 items-center gap-1 tabular-nums md:inline-flex" />
                  }
                >
                  <Thermometer className="size-3" />
                  {gpu.temperature_c}°C
                </TooltipTrigger>
                <TooltipContent>GPU temperature</TooltipContent>
              </Tooltip>
            )}

            <div className="hidden shrink-0 items-center gap-1 lg:flex">
              {gpu.cuda_version && (
                <Badge
                  variant="outline"
                  className={cn("h-4 px-1.5 text-[10px]", getGpuVendorTheme("nvidia").badgeClass)}
                >
                  CUDA {gpu.cuda_version}
                </Badge>
              )}
              {gpu.vendor === "amd" && (
                <Badge
                  variant="outline"
                  className={cn("h-4 px-1.5 text-[10px]", getGpuVendorTheme("amd").badgeClass)}
                >
                  {gpu.rocm_version
                    ? `ROCm ${gpu.rocm_version}`
                    : gpu.architecture
                      ? `ROCm ${gpu.architecture}`
                      : "AMD ROCm"}
                </Badge>
              )}
              {gpu.vendor === "apple" && (
                <Badge
                  variant="outline"
                  className={cn("h-4 px-1.5 text-[10px]", getGpuVendorTheme("apple").badgeClass)}
                >
                  Metal MPS
                </Badge>
              )}
              {gpu.supports_bf16 && (
                <Badge
                  variant="outline"
                  className="h-4 border-emerald-500/30 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                >
                  bf16
                </Badge>
              )}
              {gpu.supports_fp8 && (
                <Badge
                  variant="outline"
                  className="h-4 border-sky-500/30 bg-sky-500/15 px-1.5 text-[10px] text-sky-600 dark:text-sky-400"
                >
                  fp8
                </Badge>
              )}
            </div>
          </>
        )}

        {remoteEnabled && (
          <>
            <Separator orientation="vertical" className="hidden h-3.5 sm:block" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={onOpenRemoteSettings}
                    className="inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-muted"
                  />
                }
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    remoteOk ? "bg-emerald-500" : "bg-amber-500",
                  )}
                />
                <Server className="size-3 shrink-0 text-primary" />
                <span className="truncate font-medium text-foreground">
                  {remoteOk
                    ? `Remote: ${remoteGpu ? `${remoteGpu.name} · ${formatGb(remoteGpu.vram_total_mb, 0)}` : remoteLabel}`
                    : `Remote: ${remoteProbe?.reachable ? "Auth Error" : "Offline"}`}
                </span>
              </TooltipTrigger>
              <TooltipContent className="space-y-1 text-xs">
                <div className="font-medium">
                  {remoteLabel} ({remoteStatus?.config?.url})
                </div>
                {remoteOk ? (
                  <div>
                    {remoteGpu
                      ? `${remoteGpu.name} · ${formatGb(remoteGpu.vram_total_mb, 1)} VRAM`
                      : "CPU-only remote host"}
                    {remoteProbe?.engine_health
                      ? ` · ${remoteProbe.engine_health.engine} (${remoteProbe.engine_health.ready ? "ready" : "not ready"})`
                      : ""}
                  </div>
                ) : (
                  <div>{remoteProbe?.error ?? "Checking remote server..."}</div>
                )}
              </TooltipContent>
            </Tooltip>
          </>
        )}
      </div>

      {systemInfo && (
        <div className="flex shrink-0 items-center gap-3 tabular-nums">
          <span className="hidden items-center gap-1 sm:inline-flex">
            <HardDrive className="size-3" />
            RAM {formatGb(systemInfo.memory.used_mb, 1)} / {formatGb(systemInfo.memory.total_mb, 1)}{" "}
            ({ramPct}%)
          </span>
          <span className="hidden items-center gap-1 xl:inline-flex">
            <Cpu className="size-3" />
            CPU {Math.round(systemInfo.cpu.usage_pct)}%
          </span>
          {gpu?.power_watts !== null && gpu?.power_watts !== undefined && (
            <span className="hidden items-center gap-1 xl:inline-flex">
              <Zap className="size-3" />
              {gpu.power_watts}W
            </span>
          )}
        </div>
      )}
    </footer>
  );
}
