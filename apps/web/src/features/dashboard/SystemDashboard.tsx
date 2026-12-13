import {
  CheckCircle2,
  Cpu,
  Download,
  Flame,
  FolderKanban,
  HardDrive,
  RefreshCw,
  Thermometer,
  XCircle,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Spinner } from "@/components/ui/spinner";
import { api, type RuntimeInstallStatus, resolveApiUrl, type SystemInfoResponse } from "@/lib/api";

interface SystemDashboardProps {
  systemInfo: SystemInfoResponse | null;
  onRefresh: () => void;
  onNavigate: (tab: "datasets" | "training") => void;
}

function formatGb(mb: number): string {
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function SystemDashboard({ systemInfo, onRefresh, onNavigate }: SystemDashboardProps) {
  const gpu = systemInfo?.gpus?.[0] ?? null;
  const [installStatus, setInstallStatus] = useState<RuntimeInstallStatus | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  useEffect(() => {
    return () => {
      sseRef.current?.close();
      sseRef.current = null;
    };
  }, []);

  const handleInstallVlm = async () => {
    const status = await api.installVlmRuntime();
    setInstallStatus(status);
    sseRef.current?.close();
    const es = new EventSource(resolveApiUrl("/api/system/runtime/stream"));
    sseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: RuntimeInstallStatus;
        };
        if (parsed.status) {
          setInstallStatus(parsed.status);
          if (parsed.status.status === "ready" || parsed.status.status === "failed") {
            es.close();
            sseRef.current = null;
            onRefresh();
          }
        }
      } catch {
        // ignore keepalive
      }
    };
    es.onerror = () => {
      es.close();
      sseRef.current = null;
    };
  };

  const needsVlmRuntime = Boolean(
    systemInfo &&
    (!systemInfo.environment.torch_installed || !systemInfo.environment.transformers_installed),
  );
  const isInstalling = installStatus?.status === "installing";
  const vramPct =
    gpu && gpu.vram_total_mb > 0
      ? Math.min(100, Math.round((gpu.vram_used_mb / Math.max(gpu.vram_total_mb, 1)) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">System & Hardware Profiler</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time NVML GPU telemetry, precision capabilities, and local ML runtime diagnostics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          <Button size="sm" onClick={() => onNavigate("datasets")}>
            <FolderKanban className="size-3.5" />
            Open Dataset Studio
          </Button>
          <Button variant="secondary" size="sm" onClick={() => onNavigate("training")}>
            <Flame className="size-3.5" />
            Train LoRA
          </Button>
        </div>
      </div>

      {/* Primary GPU Cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Primary Accelerator
            </div>
            <CardTitle className="text-xl">{gpu ? gpu.name : "No NVIDIA GPU Detected"}</CardTitle>
            <CardDescription className={gpu ? undefined : "text-amber-500 dark:text-amber-400"}>
              {gpu
                ? `Driver ${gpu.driver_version ?? "—"} · CUDA ${gpu.cuda_version ?? "—"} · Compute Capability ${gpu.compute_capability ?? "—"}`
                : (systemInfo?.gpu_error ?? "Waiting for hardware telemetry...")}
            </CardDescription>
            {systemInfo && (
              <CardAction>
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400"
                >
                  Tier: {systemInfo.recommended_vram_tier.replace("_", " ").toUpperCase()}
                </Badge>
              </CardAction>
            )}
          </CardHeader>

          {gpu && (
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">VRAM Allocation</span>
                  <span className="font-medium tabular-nums">
                    {formatGb(gpu.vram_used_mb)} used · {formatGb(gpu.vram_free_mb)} free ·{" "}
                    {formatGb(gpu.vram_total_mb)} total
                  </span>
                </div>
                <Progress
                  value={vramPct}
                  className="[&_[data-slot=progress-track]]:h-2.5 [&_[data-slot=progress-indicator]]:bg-gradient-to-r [&_[data-slot=progress-indicator]]:from-emerald-500 [&_[data-slot=progress-indicator]]:to-teal-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Card size="sm" className="bg-background/60">
                  <CardContent className="space-y-1">
                    <div className="text-[11px] text-muted-foreground">GPU Load</div>
                    <div className="text-lg font-semibold tabular-nums">
                      {gpu.utilization_pct ?? "—"}%
                    </div>
                  </CardContent>
                </Card>
                <Card size="sm" className="bg-background/60">
                  <CardContent className="space-y-1">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Thermometer className="size-3" /> Temp
                    </div>
                    <div className="text-lg font-semibold tabular-nums">
                      {gpu.temperature_c ?? "—"}°C
                    </div>
                  </CardContent>
                </Card>
                <Card size="sm" className="bg-background/60">
                  <CardContent className="space-y-1">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Zap className="size-3" /> Power
                    </div>
                    <div className="text-lg font-semibold tabular-nums">
                      {gpu.power_watts ?? "—"} W
                    </div>
                  </CardContent>
                </Card>
                <Card size="sm" className="bg-background/60">
                  <CardContent className="space-y-1.5">
                    <div className="text-[11px] text-muted-foreground">Precision</div>
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant={gpu.supports_bf16 ? "outline" : "secondary"}
                        className={
                          gpu.supports_bf16
                            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-500 dark:text-emerald-400"
                            : "text-muted-foreground line-through"
                        }
                      >
                        bf16
                      </Badge>
                      <Badge
                        variant={gpu.supports_fp8 ? "outline" : "secondary"}
                        className={
                          gpu.supports_fp8
                            ? "border-sky-500/30 bg-sky-500/15 text-sky-500 dark:text-sky-400"
                            : "text-muted-foreground line-through"
                        }
                      >
                        fp8
                      </Badge>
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
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <HardDrive className="size-3.5" /> System Memory
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between gap-4">
            {systemInfo ? (
              <div className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tabular-nums">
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
                  {formatGb(systemInfo.memory.available_mb)} available for model offloading
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-2 w-full" />
                <Skeleton className="h-3.5 w-44" />
              </div>
            )}

            <div className="space-y-3">
              <Separator />
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Cpu className="size-3.5" /> Processor
              </div>
              {systemInfo ? (
                <div className="flex items-baseline justify-between">
                  <div className="text-sm font-medium">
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

      {/* ML Runtime Readiness */}
      {systemInfo && (
        <Card>
          <CardHeader>
            <CardTitle>ML Runtime & Engines</CardTitle>
            <CardDescription>
              {systemInfo.environment.os_name} {systemInfo.environment.os_version} · Python{" "}
              {systemInfo.environment.python_version}
            </CardDescription>
            {needsVlmRuntime && (
              <CardAction>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isInstalling}
                  onClick={() => void handleInstallVlm()}
                >
                  {isInstalling ? (
                    <>
                      <Spinner className="size-3.5" />
                      Installing VLM Runtime ({installStatus?.progress ?? 0}%)...
                    </>
                  ) : (
                    <>
                      <Download className="size-3.5" />
                      Install VLM Runtime (PyTorch CUDA + 4-bit)
                    </>
                  )}
                </Button>
              </CardAction>
            )}
          </CardHeader>

          <CardContent className="space-y-4">
            {installStatus && installStatus.status !== "idle" && (
              <Alert variant={installStatus.status === "failed" ? "destructive" : "default"}>
                <AlertDescription className="w-full space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground">
                      {installStatus.message}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {installStatus.progress}%
                    </span>
                  </div>
                  <Progress
                    value={installStatus.progress}
                    className={`[&_[data-slot=progress-track]]:h-1.5 ${
                      installStatus.status === "failed"
                        ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                        : installStatus.status === "ready"
                          ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                          : "[&_[data-slot=progress-indicator]]:bg-sky-500"
                    }`}
                  />
                  {installStatus.error && <p className="text-destructive">{installStatus.error}</p>}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: "PyTorch",
                  ready: systemInfo.environment.torch_installed,
                  detail: systemInfo.environment.torch_installed
                    ? `${systemInfo.environment.torch_version ?? "installed"} (${systemInfo.environment.torch_cuda_available ? "CUDA" : "CPU"})`
                    : "Optional for local VLM / trainer",
                },
                {
                  label: "Transformers (VLM)",
                  ready: systemInfo.environment.transformers_installed,
                  detail: systemInfo.environment.transformers_installed
                    ? "Florence-2 / Qwen2.5-VL ready"
                    : "Heuristic captioner active",
                },
                {
                  label: "bitsandbytes (4-bit)",
                  ready: systemInfo.environment.bitsandbytes_installed,
                  detail: systemInfo.environment.bitsandbytes_installed
                    ? "4-bit quantization available"
                    : "Needed for 4-bit VLM on 8-12GB",
                },
                {
                  label: "ostris/ai-toolkit",
                  ready: systemInfo.environment.ai_toolkit_installed,
                  detail: systemInfo.environment.ai_toolkit_installed
                    ? (systemInfo.environment.ai_toolkit_path ?? "Detected")
                    : "Dry-Run mode ready · Set path in Training",
                },
              ].map((item) => (
                <Card key={item.label} size="sm" className="bg-background/50">
                  <CardContent className="flex items-start gap-2.5">
                    {item.ready ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                    ) : (
                      <XCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium">{item.label}</div>
                      <div className="truncate text-xs text-muted-foreground" title={item.detail}>
                        {item.detail}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
