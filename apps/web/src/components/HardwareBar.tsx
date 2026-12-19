import { cn } from "cn";
import { ChevronUp, Cpu, Gauge, HardDrive, Server, Thermometer, Zap } from "lucide-react";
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
  systemDrawerOpen?: boolean;
  onOpenSystemDrawer?: () => void;
  onOpenRemoteSettings?: () => void;
}

export function HardwareBar({
  systemInfo,
  connected,
  remoteStatus,
  systemDrawerOpen = false,
  onOpenSystemDrawer,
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
    <footer className="flex h-8 shrink-0 items-center justify-between gap-2 border-t border-border bg-card/80 px-2 text-[11px] text-muted-foreground backdrop-blur sm:px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={onOpenSystemDrawer}
                aria-label="Open System & Diagnostics"
                aria-expanded={systemDrawerOpen}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center gap-2.5 rounded px-1.5 py-0.5 text-left transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  systemDrawerOpen && "bg-muted text-foreground",
                )}
              />
            }
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  connected ? vendorTheme.dotClass : "animate-pulse bg-amber-500",
                )}
              />
              <span className="truncate font-medium text-foreground">
                {gpu ? gpu.name : systemInfo ? "CPU Mode (No GPU)" : "Profiling hardware..."}
              </span>
            </span>

            {gpu && (
              <>
                <Separator orientation="vertical" className="hidden h-3.5 sm:block" />
                <span className="flex shrink-0 items-center gap-2">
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
                </span>

                {gpu.utilization_pct !== null && gpu.utilization_pct !== undefined && (
                  <span className="hidden shrink-0 items-center gap-1 tabular-nums sm:inline-flex">
                    <Gauge className="size-3" aria-hidden="true" />
                    {gpu.utilization_pct}%
                  </span>
                )}

                {gpu.temperature_c !== null && gpu.temperature_c !== undefined && (
                  <span className="hidden shrink-0 items-center gap-1 tabular-nums md:inline-flex">
                    <Thermometer className="size-3" aria-hidden="true" />
                    {gpu.temperature_c}°C
                  </span>
                )}

                <span className="hidden shrink-0 items-center gap-1 lg:flex">
                  {gpu.cuda_version && (
                    <Badge
                      variant="outline"
                      className={cn(
                        "h-4 px-1.5 text-[10px]",
                        getGpuVendorTheme("nvidia").badgeClass,
                      )}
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
                      className={cn(
                        "h-4 px-1.5 text-[10px]",
                        getGpuVendorTheme("apple").badgeClass,
                      )}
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
                </span>
              </>
            )}
          </TooltipTrigger>
          <TooltipContent>
            {connected
              ? gpu
                ? `${vendorTheme.label} · Telemetry connected · Click to open System & Diagnostics`
                : "Telemetry connected · Click to open System & Diagnostics"
              : "Connecting to local Python backend · Click to open System & Diagnostics"}
          </TooltipContent>
        </Tooltip>

        {remoteEnabled && (
          <>
            <Separator orientation="vertical" className="hidden h-3.5 sm:block" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={onOpenRemoteSettings}
                    className="inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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

      <button
        type="button"
        onClick={onOpenSystemDrawer}
        aria-label="Open System & Diagnostics"
        aria-expanded={systemDrawerOpen}
        className={cn(
          "flex shrink-0 cursor-pointer items-center gap-2.5 rounded px-1.5 py-0.5 tabular-nums transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          systemDrawerOpen && "bg-muted text-foreground",
        )}
      >
        {systemInfo && (
          <>
            <span className="hidden items-center gap-1 sm:inline-flex">
              <HardDrive className="size-3" aria-hidden="true" />
              RAM {formatGb(systemInfo.memory.used_mb, 1)} /{" "}
              {formatGb(systemInfo.memory.total_mb, 1)} ({ramPct}%)
            </span>
            <span className="hidden items-center gap-1 xl:inline-flex">
              <Cpu className="size-3" aria-hidden="true" />
              CPU {Math.round(systemInfo.cpu.usage_pct)}%
            </span>
            {gpu?.power_watts !== null && gpu?.power_watts !== undefined && (
              <span className="hidden items-center gap-1 xl:inline-flex">
                <Zap className="size-3" aria-hidden="true" />
                {gpu.power_watts}W
              </span>
            )}
          </>
        )}
        <ChevronUp
          className={cn(
            "size-3 shrink-0 text-muted-foreground motion-safe:transition-transform",
            systemDrawerOpen && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
    </footer>
  );
}
