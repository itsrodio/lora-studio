import {
  Activity,
  Bug,
  CheckCircle2,
  Cpu,
  Download,
  Flame,
  FolderKanban,
  HardDrive,
  RefreshCw,
  Square,
  Thermometer,
  XCircle,
  Zap,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DiagnosticReportDialog } from "@/components/DiagnosticReportDialog";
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
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  api,
  type RuntimeInstallStatus,
  resolveApiUrl,
  type SystemInfoResponse,
  type TrainingEngineInstallStatus,
} from "@/lib/api";
import { formatGb } from "@/lib/format";

const AUTO_HIDE_DELAY_MS = 2500;
const EXIT_FALLBACK_MS = 600;

function isEngineStatusAutoHideable(status: TrainingEngineInstallStatus): boolean {
  return status.status === "ready" || status.stage === "cancelled" || status.error === "Cancelled";
}

interface AutoHideBannerProps {
  autoHide: boolean;
  onHidden: () => void;
  children: ReactNode;
}

function AutoHideBanner({ autoHide, onHidden, children }: AutoHideBannerProps) {
  const [exiting, setExiting] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onHiddenRef = useRef(onHidden);

  useEffect(() => {
    onHiddenRef.current = onHidden;
  });

  useEffect(() => {
    if (!autoHide) return;

    const timer = window.setTimeout(() => {
      setExiting(true);
    }, AUTO_HIDE_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      setExiting(false);
    };
  }, [autoHide]);

  const isExiting = autoHide && exiting;

  useEffect(() => {
    if (!isExiting) return;

    let cancelled = false;
    const raf = window.requestAnimationFrame(() => {
      const el = containerRef.current;
      const animations = el?.getAnimations?.() ?? [];
      const done =
        animations.length > 0
          ? Promise.race([
              Promise.allSettled(animations.map((a) => a.finished)),
              new Promise<void>((resolve) => {
                window.setTimeout(resolve, EXIT_FALLBACK_MS);
              }),
            ])
          : Promise.resolve();

      void done.then(() => {
        if (!cancelled) {
          onHiddenRef.current();
        }
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [isExiting]);

  return (
    <div
      ref={containerRef}
      className="install-progress-banner"
      data-exiting={isExiting ? "true" : undefined}
      aria-hidden={isExiting || undefined}
    >
      <div className="install-progress-banner-inner">
        <div className="pb-4">{children}</div>
      </div>
    </div>
  );
}

interface SystemDashboardProps {
  systemInfo: SystemInfoResponse | null;
  onRefresh: () => void;
  onNavigate: (tab: "datasets" | "training") => void;
}

export function SystemDashboard({ systemInfo, onRefresh, onNavigate }: SystemDashboardProps) {
  const gpu = systemInfo?.gpus?.[0] ?? null;
  const [installStatus, setInstallStatus] = useState<RuntimeInstallStatus | null>(null);
  const [engineInstallStatus, setEngineInstallStatus] =
    useState<TrainingEngineInstallStatus | null>(null);
  const [diagnosticDialogOpen, setDiagnosticDialogOpen] = useState(false);
  const sseRef = useRef<EventSource | null>(null);
  const engineSseRef = useRef<EventSource | null>(null);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  const connectVlmStream = useCallback(() => {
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
            onRefreshRef.current();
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
  }, []);

  const connectEngineStream = useCallback(() => {
    engineSseRef.current?.close();
    const es = new EventSource(resolveApiUrl("/api/training/engine/stream"));
    engineSseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: TrainingEngineInstallStatus;
        };
        if (parsed.status) {
          setEngineInstallStatus(parsed.status);
          if (parsed.status.status === "ready" || parsed.status.status === "failed") {
            es.close();
            engineSseRef.current = null;
            onRefreshRef.current();
          }
        }
      } catch {
        // ignore keepalive
      }
    };
    es.onerror = () => {
      es.close();
      engineSseRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .getMlRuntimeStatus()
      .then((status) => {
        if (!active) return;
        if (status.status === "installing") {
          setInstallStatus(status);
          connectVlmStream();
        }
      })
      .catch(() => {});

    void api
      .getTrainingEngineStatus()
      .then((res) => {
        if (!active) return;
        if (res.install.status === "installing") {
          setEngineInstallStatus(res.install);
          connectEngineStream();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      sseRef.current?.close();
      sseRef.current = null;
      engineSseRef.current?.close();
      engineSseRef.current = null;
    };
  }, [connectEngineStream, connectVlmStream]);

  const handleInstallVlm = async () => {
    try {
      const status = await api.installVlmRuntime();
      setInstallStatus(status);
      connectVlmStream();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start ML runtime install");
    }
  };

  const handleInstallTrainingEngine = async () => {
    try {
      const status = await api.installTrainingEngine({ update: false });
      setEngineInstallStatus(status);
      connectEngineStream();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start training engine install");
    }
  };

  const handleStopTrainingEngineInstall = async () => {
    try {
      const status = await api.stopTrainingEngineInstall();
      setEngineInstallStatus(status);
      engineSseRef.current?.close();
      engineSseRef.current = null;
      toast.info("Training engine installation cancelled");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel training engine install");
    }
  };

  const needsVlmRuntime = Boolean(
    systemInfo &&
    (!systemInfo.environment.torch_installed || !systemInfo.environment.transformers_installed),
  );
  const needsTrainingEngine = Boolean(systemInfo && !systemInfo.environment.ai_toolkit_ready);
  const isInstalling = installStatus?.status === "installing";
  const isInstallingEngine = engineInstallStatus?.status === "installing";
  const vramPct =
    gpu && gpu.vram_total_mb > 0
      ? Math.min(100, Math.round((gpu.vram_used_mb / Math.max(gpu.vram_total_mb, 1)) * 100))
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Unified Studio Workspace Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Activity className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold tracking-tight">System &amp; Hardware</h1>
          {systemInfo && (
            <Badge
              variant="outline"
              className="hidden border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-600 sm:inline-flex dark:text-emerald-400"
            >
              Tier: {systemInfo.recommended_vram_tier.replace("_", " ").toUpperCase()}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDiagnosticDialogOpen(true)}
          >
            <Bug className="size-3.5" />
            <span className="hidden sm:inline">Report Issue</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onNavigate("datasets")}
          >
            <FolderKanban className="size-3.5" />
            <span className="hidden sm:inline">Datasets</span>
          </Button>
          <Button type="button" size="sm" onClick={() => onNavigate("training")}>
            <Flame className="size-3.5" />
            <span className="hidden sm:inline">Train LoRA</span>
          </Button>
        </div>
      </div>

      {/* Scrollable Dashboard Content */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
          {/* Primary GPU & Memory Overview */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Primary Accelerator
                </div>
                <CardTitle className="text-lg">
                  {gpu ? gpu.name : "No NVIDIA GPU Detected"}
                </CardTitle>
                <CardDescription
                  className={gpu ? "text-xs" : "text-xs text-amber-600 dark:text-amber-400"}
                >
                  {gpu
                    ? `Driver ${gpu.driver_version ?? "—"} · CUDA ${gpu.cuda_version ?? "—"} · Compute Capability ${gpu.compute_capability ?? "—"}`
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
                      <span className="text-muted-foreground">VRAM Allocation</span>
                      <span className="font-medium tabular-nums">
                        {formatGb(gpu.vram_used_mb)} used · {formatGb(gpu.vram_free_mb)} free ·{" "}
                        {formatGb(gpu.vram_total_mb)} total
                      </span>
                    </div>
                    <Progress
                      value={vramPct}
                      className="[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-gradient-to-r [&_[data-slot=progress-indicator]]:from-emerald-500 [&_[data-slot=progress-indicator]]:to-teal-400"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <Card size="sm" className="bg-muted/30">
                      <CardContent className="space-y-1">
                        <div className="text-[11px] text-muted-foreground">GPU Load</div>
                        <div className="text-lg font-semibold tabular-nums">
                          {gpu.utilization_pct ?? "—"}%
                        </div>
                      </CardContent>
                    </Card>
                    <Card size="sm" className="bg-muted/30">
                      <CardContent className="space-y-1">
                        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Thermometer className="size-3" /> Temp
                        </div>
                        <div className="text-lg font-semibold tabular-nums">
                          {gpu.temperature_c ?? "—"}°C
                        </div>
                      </CardContent>
                    </Card>
                    <Card size="sm" className="bg-muted/30">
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
                        {systemInfo.cpu.physical_cores} cores / {systemInfo.cpu.logical_cores}{" "}
                        threads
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
                <CardTitle className="text-sm">ML Runtime &amp; Engines</CardTitle>
                <CardDescription className="text-xs">
                  {systemInfo.environment.os_name} {systemInfo.environment.os_version} · Python{" "}
                  {systemInfo.environment.python_version}
                </CardDescription>
                {(needsVlmRuntime || needsTrainingEngine) && (
                  <CardAction>
                    <div className="flex flex-wrap items-center gap-2">
                      {needsVlmRuntime && (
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
                              Install VLM Runtime
                            </>
                          )}
                        </Button>
                      )}
                      {needsTrainingEngine && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isInstallingEngine}
                          onClick={() => void handleInstallTrainingEngine()}
                        >
                          {isInstallingEngine ? (
                            <>
                              <Spinner className="size-3.5" />
                              Installing ai-toolkit ({engineInstallStatus?.progress ?? 0}%)...
                            </>
                          ) : (
                            <>
                              <Flame className="size-3.5" />
                              {systemInfo.environment.ai_toolkit_installed
                                ? "Repair ai-toolkit"
                                : "Install ai-toolkit"}
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </CardAction>
                )}
              </CardHeader>

              <CardContent>
                {installStatus && installStatus.status !== "idle" && (
                  <AutoHideBanner
                    autoHide={installStatus.status === "ready"}
                    onHidden={() =>
                      setInstallStatus((prev) => (prev?.status === "ready" ? null : prev))
                    }
                  >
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
                        {installStatus.error && (
                          <p className="text-destructive">{installStatus.error}</p>
                        )}
                      </AlertDescription>
                    </Alert>
                  </AutoHideBanner>
                )}

                {engineInstallStatus && engineInstallStatus.status !== "idle" && (
                  <AutoHideBanner
                    autoHide={isEngineStatusAutoHideable(engineInstallStatus)}
                    onHidden={() =>
                      setEngineInstallStatus((prev) =>
                        prev && isEngineStatusAutoHideable(prev) ? null : prev,
                      )
                    }
                  >
                    <Alert
                      variant={engineInstallStatus.status === "failed" ? "destructive" : "default"}
                    >
                      <AlertDescription className="w-full space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-foreground">
                            [ai-toolkit] {engineInstallStatus.message}
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="tabular-nums text-muted-foreground">
                              {engineInstallStatus.progress ?? 0}%
                            </span>
                            {isInstallingEngine && (
                              <Button
                                type="button"
                                size="xs"
                                variant="destructive"
                                onClick={() => void handleStopTrainingEngineInstall()}
                              >
                                <Square className="size-3" />
                                Cancel
                              </Button>
                            )}
                          </div>
                        </div>
                        <Progress
                          value={engineInstallStatus.progress ?? 0}
                          className={`[&_[data-slot=progress-track]]:h-1.5 ${
                            engineInstallStatus.status === "failed"
                              ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                              : engineInstallStatus.status === "ready"
                                ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                                : "[&_[data-slot=progress-indicator]]:bg-orange-500"
                          }`}
                        />
                        {engineInstallStatus.error && (
                          <p className="text-destructive">{engineInstallStatus.error}</p>
                        )}
                      </AlertDescription>
                    </Alert>
                  </AutoHideBanner>
                )}

                <ItemGroup className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                      ready: Boolean(systemInfo.environment.ai_toolkit_ready),
                      detail: systemInfo.environment.ai_toolkit_ready
                        ? (systemInfo.environment.ai_toolkit_path ?? "Ready")
                        : systemInfo.environment.ai_toolkit_installed
                          ? "Installed · dependencies incomplete"
                          : "Not installed · one-click install available",
                    },
                  ].map((entry) => (
                    <Item
                      key={entry.label}
                      variant="muted"
                      size="sm"
                      className="flex-nowrap items-start border-border/60"
                    >
                      <ItemMedia variant="icon">
                        {entry.ready ? (
                          <CheckCircle2 className="text-emerald-500" />
                        ) : (
                          <XCircle className="text-muted-foreground" />
                        )}
                      </ItemMedia>
                      <ItemContent className="min-w-0">
                        <ItemTitle className="text-xs">{entry.label}</ItemTitle>
                        <ItemDescription className="truncate text-xs" title={entry.detail}>
                          {entry.detail}
                        </ItemDescription>
                      </ItemContent>
                    </Item>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
        </div>
      </ScrollArea>
      <DiagnosticReportDialog open={diagnosticDialogOpen} onOpenChange={setDiagnosticDialogOpen} />
    </div>
  );
}
