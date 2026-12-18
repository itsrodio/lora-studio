import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  Square,
  Terminal,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import {
  api,
  resolveApiUrl,
  type TrainingEngineHealth,
  type TrainingEngineInstallStatus,
} from "@/lib/api";

interface TrainingEngineCardProps {
  initialHealth: TrainingEngineHealth | null;
  customPath?: string;
  onHealthChanged: (health: TrainingEngineHealth, options?: { fromInstall?: boolean }) => void;
}

const STAGE_LABELS: Record<string, string> = {
  preparing: "Preparing",
  cloning: "Repository",
  creating_venv: "Virtualenv",
  installing_torch: "PyTorch",
  installing_deps: "Dependencies",
  verifying: "Verifying",
  ready: "Ready",
  cancelled: "Cancelled",
  failed: "Failed",
};

export function TrainingEngineCard({
  initialHealth,
  customPath,
  onHealthChanged,
}: TrainingEngineCardProps) {
  const [health, setHealth] = useState<TrainingEngineHealth | null>(initialHealth);
  const [install, setInstall] = useState<TrainingEngineInstallStatus | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [checking, setChecking] = useState(false);
  const [stopping, setStopping] = useState(false);

  const sseRef = useRef<EventSource | null>(null);
  const logRef = useRef<HTMLPreElement>(null);
  const onHealthChangedRef = useRef(onHealthChanged);
  const engineKindRef = useRef(health?.engine);

  useEffect(() => {
    onHealthChangedRef.current = onHealthChanged;
    engineKindRef.current = health?.engine;
  });

  // Sync initialHealth from parent presets load before first direct engine status poll completes
  const [prevInitialHealth, setPrevInitialHealth] = useState(initialHealth);
  if (initialHealth !== prevInitialHealth) {
    setPrevInitialHealth(initialHealth);
    if (initialHealth && !health) {
      setHealth(initialHealth);
    }
  }

  const closeStream = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
  }, []);

  const refreshStatus = useCallback(
    async (options?: { fromInstall?: boolean; silent?: boolean }) => {
      if (!options?.silent) setChecking(true);
      try {
        const res = await api.getTrainingEngineStatus(customPath);
        setHealth(res.health);
        setInstall(res.install);
        onHealthChangedRef.current(res.health, { fromInstall: options?.fromInstall });
        return res;
      } catch (err) {
        if (!options?.silent) {
          toast.error(err instanceof Error ? err.message : "Failed to inspect training engine");
        }
        return null;
      } finally {
        if (!options?.silent) setChecking(false);
      }
    },
    [customPath],
  );

  const connectStream = useCallback(() => {
    closeStream();
    const es = new EventSource(resolveApiUrl("/api/training/engine/stream"));
    sseRef.current = es;

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          status?: TrainingEngineInstallStatus;
          health?: TrainingEngineHealth;
          logs?: string[];
          line?: string;
        };

        if (msg.type === "snapshot") {
          if (msg.status) setInstall(msg.status);
          if (msg.logs) setLogs(msg.logs);
        } else if (msg.type === "log" && msg.line) {
          const line = msg.line;
          setLogs((prev) => [...prev.slice(-300), line]);
        } else if (msg.type === "status" && msg.status) {
          setInstall(msg.status);
        } else if (msg.type === "done") {
          if (msg.status) setInstall(msg.status);
          es.close();
          sseRef.current = null;
          if (msg.health) {
            setHealth(msg.health);
            onHealthChangedRef.current(msg.health, { fromInstall: true });
          } else {
            void refreshStatus({ fromInstall: true, silent: true });
          }
          toast.success(
            (msg.health?.engine ?? engineKindRef.current) === "mflux"
              ? "mflux (Apple MLX) training engine is ready!"
              : "ostris/ai-toolkit training engine is ready!",
          );
        } else if (msg.type === "error") {
          if (msg.status) setInstall(msg.status);
          es.close();
          sseRef.current = null;
          void refreshStatus({ silent: true });
        }
      } catch {
        // ignore keepalive comments
      }
    };

    es.onerror = () => {
      es.close();
      sseRef.current = null;
    };
  }, [closeStream, refreshStatus]);

  useEffect(() => {
    let cancelled = false;
    const delayMs = customPath?.trim() ? 350 : 0;
    const timer = window.setTimeout(() => {
      void api
        .getTrainingEngineStatus(customPath)
        .then((res) => {
          if (cancelled) return;
          setHealth(res.health);
          setInstall(res.install);
          onHealthChangedRef.current(res.health);
          if (res.install.status === "installing") {
            connectStream();
          }
        })
        .catch(() => {
          // handled silently; presets fallback remains visible
        });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [connectStream, customPath]);

  useEffect(() => {
    return () => {
      closeStream();
    };
  }, [closeStream]);

  useEffect(() => {
    const el = logRef.current;
    if (el && showLogs) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs, showLogs]);

  const handleStartInstall = async (update = false) => {
    setLogs([]);
    try {
      const status = await api.installTrainingEngine({ update });
      setInstall(status);
      connectStream();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start engine installation");
    }
  };

  const handleCancelInstall = async () => {
    setStopping(true);
    try {
      const status = await api.stopTrainingEngineInstall();
      setInstall(status);
      closeStream();
      toast.info("Training engine installation cancelled");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel installation");
    } finally {
      setStopping(false);
    }
  };

  if (!health) {
    return null;
  }

  const isMflux = health.engine === "mflux";
  const engineLabel = isMflux ? "mflux (Apple MLX)" : "ostris/ai-toolkit";
  const isInstalling = install?.status === "installing";
  const isFailed = install?.status === "failed" && Boolean(install.error);
  const missingPrereqs: string[] = [];
  if (!health.uv_available) missingPrereqs.push("uv");
  if (!isMflux && !health.installed && !health.git_available) missingPrereqs.push("git");
  const canInstall = missingPrereqs.length === 0;
  const stageLabel = install?.stage ? (STAGE_LABELS[install.stage] ?? install.stage) : null;

  // 1. Live installation state
  if (isInstalling && install) {
    return (
      <Alert className="overflow-hidden border-sky-500/30 bg-sky-500/5">
        <Spinner className="size-4 text-sky-500" />
        <AlertTitle className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs font-semibold">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate">Installing {engineLabel} Training Engine</span>
            {stageLabel && (
              <Badge variant="secondary" className="h-4.5 shrink-0 px-1.5 text-[10px]">
                {stageLabel}
              </Badge>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={stopping}
              onClick={() => void handleCancelInstall()}
            >
              {stopping ? <Spinner className="size-3" /> : <Square className="size-3" />}
              Cancel
            </Button>
          </div>
        </AlertTitle>
        <AlertDescription className="mt-2 min-w-0 w-full space-y-2 text-xs">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-foreground">
              {install.message || "Installing..."}
            </span>
            <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
              {install.progress ?? 0}%
            </span>
          </div>
          <Progress
            value={Math.max(2, install.progress ?? 0)}
            className="w-full [&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-sky-500"
          />
          <Trace>
            <TraceCollapsible open={showLogs} onOpenChange={setShowLogs}>
              <TraceCollapsibleTrigger>
                <TraceLine status="running" className="text-xs">
                  <TraceIcon>
                    <Terminal className="size-3.5" />
                  </TraceIcon>
                  <TraceTitle>Installer output</TraceTitle>
                  {logs.length > 0 && <TraceDescription>{logs.length} lines</TraceDescription>}
                </TraceLine>
              </TraceCollapsibleTrigger>
              <TraceCollapsibleContent>
                <CodeBlock size="sm">
                  <CodeBlockHeader>
                    <CodeBlockTitle>uv / git log</CodeBlockTitle>
                    <CodeBlockActions>
                      {logs.length > 0 && <CodeBlockCopyButton value={logs.join("\n")} />}
                    </CodeBlockActions>
                  </CodeBlockHeader>
                  <CodeBlockContent ref={logRef} wrap className="max-h-44">
                    {logs.length > 0 ? (
                      logs.map((line, idx) => <CodeBlockLine key={idx}>{line}</CodeBlockLine>)
                    ) : (
                      <CodeBlockLine className="text-muted-foreground">
                        Waiting for installer output...
                      </CodeBlockLine>
                    )}
                  </CodeBlockContent>
                </CodeBlock>
              </TraceCollapsibleContent>
            </TraceCollapsible>
          </Trace>
        </AlertDescription>
      </Alert>
    );
  }

  // 2. Ready healthy engine banner (compact)
  if (health.installed && health.ready && !isFailed) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
          <span className="font-medium text-foreground">{engineLabel} ready</span>
          {health.git_commit && (
            <Badge variant="outline" className="h-5 px-1.5 font-mono text-[10px]">
              {health.git_commit}
            </Badge>
          )}
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {health.uses_dedicated_venv ? "Isolated .venv" : "Shared ml-venv"}
          </Badge>
          {isMflux ? (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {health.mflux_version ? `mflux ${health.mflux_version}` : "Metal MLX"}
            </Badge>
          ) : (
            health.torch_version && (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                PyTorch {health.torch_version}
                {health.torch_cuda_available
                  ? " (CUDA)"
                  : health.torch_rocm_available
                    ? " (ROCm)"
                    : " (CPU)"}
              </Badge>
            )
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={checking}
            onClick={() => void refreshStatus()}
          >
            {checking ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
            Re-check
          </Button>
          {health.is_managed && (isMflux || health.git_available) && health.uv_available && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void handleStartInstall(true)}
            >
              <Download className="size-3" />
              Update
            </Button>
          )}
        </div>
      </div>
    );
  }

  // 3. Not installed, incomplete deps, or previous install failed
  const isRepair = health.installed && !health.ready;
  return (
    <Alert
      variant={isFailed ? "destructive" : "default"}
      className={isFailed ? undefined : "border-amber-500/30 bg-amber-500/5"}
    >
      <AlertTriangle
        className={isFailed ? "text-destructive" : "text-amber-500 dark:text-amber-400"}
      />
      <AlertTitle
        className={
          isFailed
            ? "flex flex-wrap items-center justify-between gap-2 text-xs font-semibold"
            : "flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-600 dark:text-amber-300"
        }
      >
        <span>
          {isFailed
            ? "Training engine installation failed"
            : isRepair
              ? `${engineLabel} found, but dependencies are incomplete`
              : `${engineLabel} training engine is not installed`}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={checking}
            onClick={() => void refreshStatus()}
          >
            {checking ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
            Re-check
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={!canInstall}
            onClick={() => void handleStartInstall(false)}
          >
            {isRepair ? <Wrench className="size-3" /> : <Download className="size-3" />}
            {isFailed
              ? "Retry Install"
              : isRepair
                ? "Install Dependencies"
                : isMflux
                  ? "Install mflux"
                  : "Install ai-toolkit"}
          </Button>
        </div>
      </AlertTitle>
      <AlertDescription className="mt-1.5 space-y-2 text-xs">
        {isFailed && install?.error && (
          <p className="font-medium text-destructive">{install.error}</p>
        )}

        {isRepair ? (
          <div className="space-y-1.5">
            <p>
              Detected checkout at <code className="font-mono">{health.engine_path}</code>, but the
              isolated training environment is missing required packages:
            </p>
            <div className="flex flex-wrap gap-1">
              {(health.missing_packages ?? []).map((pkg) => (
                <Badge key={pkg} variant="outline" className="h-5 px-1.5 font-mono text-[10px]">
                  {pkg}
                </Badge>
              ))}
            </div>
          </div>
        ) : isMflux ? (
          <p>
            Install <strong>mflux (Apple MLX)</strong> into its own isolated Python 3.12{" "}
            <code>uv</code> environment (<code>engines/mflux/.venv</code>) for native FLUX LoRA
            training on Apple Silicon (24+ GB Unified Memory).
          </p>
        ) : (
          <p>
            Install <strong>ostris/ai-toolkit</strong> into its own isolated Python 3.12{" "}
            <code>uv</code> environment (<code>engines/ai-toolkit/.venv</code>) so it never
            conflicts with VLM auto-tagging. You can also specify an existing folder path below or
            use <strong>Dry-Run Verification</strong>.
          </p>
        )}

        {missingPrereqs.length > 0 && (
          <p className="text-destructive">
            Missing required CLI tool(s) on PATH: <code>{missingPrereqs.join(", ")}</code>. Install
            them and restart LoRA Studio to enable one-click engine installation.
          </p>
        )}

        {logs.length > 0 && (
          <Trace>
            <TraceCollapsible open={showLogs} onOpenChange={setShowLogs}>
              <TraceCollapsibleTrigger>
                <TraceLine status={isFailed ? "error" : undefined} className="text-xs">
                  <TraceIcon>
                    <Terminal className="size-3.5" />
                  </TraceIcon>
                  <TraceTitle>Installer output</TraceTitle>
                  <TraceDescription>{logs.length} lines</TraceDescription>
                </TraceLine>
              </TraceCollapsibleTrigger>
              <TraceCollapsibleContent>
                <CodeBlock size="sm" variant={isFailed ? "destructive" : "default"}>
                  <CodeBlockHeader>
                    <CodeBlockTitle>uv / git log</CodeBlockTitle>
                    <CodeBlockActions>
                      <CodeBlockCopyButton value={logs.join("\n")} />
                    </CodeBlockActions>
                  </CodeBlockHeader>
                  <CodeBlockContent ref={logRef} wrap className="max-h-44">
                    {logs.map((line, idx) => (
                      <CodeBlockLine key={idx}>{line}</CodeBlockLine>
                    ))}
                  </CodeBlockContent>
                </CodeBlock>
              </TraceCollapsibleContent>
            </TraceCollapsible>
          </Trace>
        )}
      </AlertDescription>
    </Alert>
  );
}
