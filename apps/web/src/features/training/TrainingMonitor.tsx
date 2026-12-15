import { cn } from "cn";
import {
  Download,
  FileCode2,
  Images,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import {
  TrainingTroubleshootingCard,
  type TrainingQuickFix,
} from "@/features/training/TrainingTroubleshootingCard";
import { YamlCodeBlock } from "@/features/training/YamlCodeBlock";
import {
  api,
  resolveApiUrl,
  type SampleImage,
  type TrainingJob,
  type TrainingMetricPoint,
} from "@/lib/api";
import { formatEta } from "@/lib/format";

const LossChart = lazy(() =>
  import("@/features/training/LossChart").then((m) => ({ default: m.LossChart })),
);

interface TrainingMonitorProps {
  job: TrainingJob;
  onJobUpdated: (job: TrainingJob) => void;
  onEditConfig?: (job: TrainingJob) => void;
  onApplyQuickFix?: (job: TrainingJob, fix: TrainingQuickFix) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  onRequestDelete?: (job: TrainingJob) => void;
}

const PHASE_LABELS: Record<NonNullable<TrainingJob["phase"]>, string> = {
  exporting: "Exporting Dataset",
  starting: "Starting Training Engine",
  downloading: "Downloading Base Model",
  loading_model: "Loading & Quantizing Model",
  caching: "Caching Dataset Latents",
  training: "Training Progress",
  sampling: "Generating Validation Samples",
  saving: "Saving LoRA Checkpoint",
};

function isErrorLogLine(line: string): boolean {
  return (
    line.startsWith("[Error]") ||
    line.includes("Traceback (most recent call last)") ||
    line.includes("Error running job:") ||
    line.includes("GatedRepoError:") ||
    line.includes("OutOfMemoryError:") ||
    line.includes("CUDA out of memory") ||
    line.includes("RuntimeError:") ||
    line.includes("OSError:") ||
    line.includes("TypeError:") ||
    line.includes("ValueError:") ||
    line.includes("HTTPStatusError:") ||
    line.includes("AttributeError:")
  );
}

function logLineClass(line: string): string {
  if (isErrorLogLine(line)) {
    return "text-destructive";
  }
  if (line.startsWith("[LoRA Studio]") || line.startsWith("[Dry-Run]")) {
    return "text-sky-600 dark:text-sky-400";
  }
  if (line.startsWith("WARNING") || line.startsWith("W1") || line.includes("Warning:")) {
    return "text-amber-600 dark:text-amber-300";
  }
  return "";
}

export function TrainingMonitor({
  job,
  onJobUpdated,
  onEditConfig,
  onApplyQuickFix,
  onOpenSettings,
  onRequestDelete,
}: TrainingMonitorProps) {
  const [liveJob, setLiveJob] = useState<TrainingJob>(job);
  const [logs, setLogs] = useState<string[]>([]);
  const [yamlOpen, setYamlOpen] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const [lightboxSample, setLightboxSample] = useState<SampleImage | null>(null);
  const logContainerRef = useRef<HTMLPreElement>(null);
  const onJobUpdatedRef = useRef(onJobUpdated);

  useEffect(() => {
    onJobUpdatedRef.current = onJobUpdated;
  });

  useEffect(() => {
    let cancelled = false;
    const es = new EventSource(resolveApiUrl(`/api/training/jobs/${job.id}/stream`));

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          job?: TrainingJob;
          logs?: string[];
          line?: string;
          replace_last?: boolean;
          metric?: TrainingMetricPoint;
          sample?: SampleImage;
          current_step?: number;
          total_steps?: number;
          steps_per_sec?: number;
          status?: TrainingJob["status"];
          phase?: TrainingJob["phase"];
          phase_message?: string | null;
          phase_progress?: number | null;
          error?: string;
        };

        if (msg.type === "snapshot" && msg.job) {
          setLiveJob(msg.job);
          if (msg.logs) setLogs(msg.logs);
        } else if (msg.type === "log" && msg.line) {
          const line = msg.line;
          const replaceLast = Boolean(msg.replace_last);
          setLogs((prev) => {
            if (replaceLast && prev.length > 0) {
              return [...prev.slice(0, -1), line];
            }
            return [...prev.slice(-300), line];
          });
        } else if (msg.type === "phase" && msg.phase) {
          setLiveJob((prev) => ({
            ...prev,
            phase: msg.phase,
            phase_message: msg.phase_message ?? null,
            phase_progress: msg.phase_progress ?? null,
          }));
        } else if (msg.type === "metric" && msg.metric) {
          const metric = msg.metric;
          setLiveJob((prev) => {
            const nextStep = msg.current_step ?? metric.step;
            const total = msg.total_steps ?? prev.total_steps;
            const rate = msg.steps_per_sec ?? prev.steps_per_sec;
            const eta =
              rate && rate > 0 && total > nextStep ? Math.round((total - nextStep) / rate) : 0;
            const prevMetrics = prev.metrics ?? [];
            const nextMetrics =
              prevMetrics.length > 0 && prevMetrics[prevMetrics.length - 1].step === metric.step
                ? [...prevMetrics.slice(0, -1), metric]
                : [...prevMetrics, metric];
            return {
              ...prev,
              current_step: nextStep,
              total_steps: total,
              last_loss: metric.loss,
              steps_per_sec: rate,
              eta_seconds: eta,
              phase: "training",
              phase_message: null,
              phase_progress: null,
              metrics: nextMetrics,
            };
          });
        } else if (msg.type === "sample" && msg.sample) {
          const sample = msg.sample;
          setLiveJob((prev) => {
            const existing = prev.samples ?? [];
            if (existing.some((s) => s.filename === sample.filename)) return prev;
            return { ...prev, samples: [...existing, sample] };
          });
        } else if (msg.type === "status" && msg.status) {
          void api
            .getTrainingJob(job.id)
            .then((fresh) => {
              if (cancelled) return;
              setLiveJob(fresh);
              onJobUpdatedRef.current(fresh);
            })
            .catch(() => {});
          if (msg.status === "completed" || msg.status === "stopped" || msg.status === "failed") {
            es.close();
          }
        }
      } catch {
        // ignore keepalive
      }
    };

    es.onerror = () => {
      es.close();
    };

    return () => {
      cancelled = true;
      es.close();
    };
  }, [job.id, streamNonce]);

  useEffect(() => {
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  const handleStop = async () => {
    try {
      const updated = await api.stopTrainingJob(liveJob.id);
      setLiveJob(updated);
      onJobUpdatedRef.current(updated);
      toast.info(`Stopped training run "${liveJob.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to stop training job");
    }
  };

  const handleResume = async () => {
    setResuming(true);
    try {
      const restarted = await api.resumeTrainingJob(liveJob.id);
      setLogs([]);
      setLiveJob(restarted);
      onJobUpdatedRef.current(restarted);
      setStreamNonce((n) => n + 1);
      toast.success(
        liveJob.has_artifact
          ? `Resumed training run "${restarted.name}"`
          : `Restarted training run "${restarted.name}"`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restart training job");
    } finally {
      setResuming(false);
    }
  };

  const isRunning =
    liveJob.status === "running" || liveJob.status === "exporting" || liveJob.status === "pending";
  const canResume = liveJob.status === "stopped" || liveJob.status === "failed";
  const pct =
    liveJob.total_steps > 0
      ? Math.min(100, Math.round((liveJob.current_step / liveJob.total_steps) * 100))
      : 0;
  const isPrepPhase =
    isRunning &&
    liveJob.current_step === 0 &&
    liveJob.phase !== null &&
    liveJob.phase !== undefined &&
    liveJob.phase !== "training";
  const prepLabel =
    liveJob.phase && liveJob.phase in PHASE_LABELS
      ? PHASE_LABELS[liveJob.phase]
      : "Preparing Training";
  const prepProgress =
    liveJob.phase_progress !== null && liveJob.phase_progress !== undefined
      ? Math.max(0, Math.min(100, liveJob.phase_progress))
      : null;
  const statusBadgeLabel =
    isPrepPhase && liveJob.phase === "downloading"
      ? "Downloading"
      : isPrepPhase && liveJob.phase === "loading_model"
        ? "Loading Model"
        : isPrepPhase && liveJob.phase === "caching"
          ? "Caching"
          : liveJob.status;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle className="text-lg">{liveJob.name}</CardTitle>
            <Badge
              variant={liveJob.status === "failed" ? "destructive" : "secondary"}
              className={
                liveJob.status === "running"
                  ? "bg-sky-500/15 text-sky-500 uppercase dark:text-sky-400"
                  : liveJob.status === "completed"
                    ? "bg-emerald-500/15 text-emerald-500 uppercase dark:text-emerald-400"
                    : "uppercase"
              }
            >
              {statusBadgeLabel}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Engine: {liveJob.engine} · Base: {liveJob.base_model} · Rank {liveJob.config.lora_rank}/
            {liveJob.config.lora_alpha} · LR {liveJob.config.learning_rate}
          </CardDescription>
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
              {canResume && (
                <Button
                  type="button"
                  size="sm"
                  disabled={resuming}
                  onClick={() => void handleResume()}
                >
                  {resuming ? (
                    <Spinner className="size-3.5" />
                  ) : liveJob.has_artifact ? (
                    <Play className="size-3.5" />
                  ) : (
                    <RotateCcw className="size-3.5" />
                  )}
                  {liveJob.has_artifact ? "Resume" : "Re-run"}
                </Button>
              )}
              {!isRunning && onEditConfig && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onEditConfig(liveJob)}
                >
                  <SlidersHorizontal className="size-3.5" />
                  Edit &amp; Re-run
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => setYamlOpen(true)}>
                <FileCode2 className="size-3.5" />
                YAML Config
              </Button>
              {isRunning && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => void handleStop()}
                >
                  <Square className="size-3.5" />
                  Stop Early
                </Button>
              )}
              {liveJob.has_artifact && (
                <a
                  href={resolveApiUrl(`/api/training/jobs/${liveJob.id}/export`)}
                  download={liveJob.artifact_filename ?? `${liveJob.name}.safetensors`}
                  className={cn(
                    buttonVariants({ size: "sm" }),
                    "bg-emerald-600 text-white hover:bg-emerald-500",
                  )}
                >
                  <Download className="size-3.5" />
                  Export .safetensors
                </a>
              )}
              {!isRunning && onRequestDelete && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete run ${liveJob.name}`}
                  className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  onClick={() => onRequestDelete(liveJob)}
                >
                  <Trash2 className="size-3.5" />
                  Delete
                </Button>
              )}
            </div>
          </CardAction>
        </CardHeader>
      </Card>

      {liveJob.diagnosis ? (
        <TrainingTroubleshootingCard
          job={liveJob}
          diagnosis={liveJob.diagnosis}
          logs={logs}
          onRetry={canResume ? () => void handleResume() : undefined}
          onOpenSettings={onOpenSettings}
          onApplyQuickFix={onApplyQuickFix}
        />
      ) : (
        liveJob.error_message && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{liveJob.error_message}</AlertDescription>
          </Alert>
        )
      )}

      {/* Progress & Telemetry KPIs */}
      <Card>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            {isPrepPhase ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <Trace className="w-auto min-w-0 flex-1">
                    <TraceLine status="running" className="text-xs font-medium text-foreground">
                      <TraceIcon>
                        <Spinner className="size-3.5 text-sky-500" />
                      </TraceIcon>
                      <TraceTitle>{prepLabel}</TraceTitle>
                      {liveJob.phase_message && (
                        <TraceDescription className="max-w-md truncate text-[11px]">
                          {liveJob.phase_message}
                        </TraceDescription>
                      )}
                    </TraceLine>
                  </Trace>
                  <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                    {prepProgress !== null ? `${prepProgress}%` : "Working..."}
                  </span>
                </div>
                <Progress
                  value={prepProgress !== null ? Math.max(2, prepProgress) : 20}
                  className={`[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-sky-500${
                    prepProgress === null ? " animate-pulse" : ""
                  }`}
                />
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Training Progress</span>
                    {isRunning && (liveJob.phase === "sampling" || liveJob.phase === "saving") && (
                      <Badge variant="secondary" className="h-4.5 gap-1 px-1.5 text-[10px]">
                        <Spinner className="size-2.5" />
                        {PHASE_LABELS[liveJob.phase]}
                      </Badge>
                    )}
                  </div>
                  <span className="font-medium tabular-nums">
                    Step {liveJob.current_step} / {liveJob.total_steps} ({pct}%)
                  </span>
                </div>
                <Progress
                  value={pct}
                  className={`[&_[data-slot=progress-track]]:h-2 ${
                    liveJob.status === "failed"
                      ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                      : "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                  }`}
                />
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card size="sm" className="bg-muted/30">
              <CardContent className="space-y-1">
                <div className="text-[11px] text-muted-foreground">Current Loss</div>
                <div className="text-lg font-semibold tabular-nums">
                  {liveJob.last_loss !== null && liveJob.last_loss !== undefined
                    ? liveJob.last_loss.toFixed(4)
                    : "—"}
                </div>
              </CardContent>
            </Card>
            <Card size="sm" className="bg-muted/30">
              <CardContent className="space-y-1">
                <div className="text-[11px] text-muted-foreground">Speed</div>
                <div className="text-lg font-semibold tabular-nums">
                  {liveJob.steps_per_sec ? `${liveJob.steps_per_sec.toFixed(2)} it/s` : "—"}
                </div>
              </CardContent>
            </Card>
            <Card size="sm" className="bg-muted/30">
              <CardContent className="space-y-1">
                <div className="text-[11px] text-muted-foreground">ETA</div>
                <div className="text-lg font-semibold tabular-nums">
                  {isRunning
                    ? formatEta(liveJob.eta_seconds)
                    : liveJob.status === "completed"
                      ? "Done"
                      : "—"}
                </div>
              </CardContent>
            </Card>
            <Card size="sm" className="bg-muted/30">
              <CardContent className="space-y-1">
                <div className="text-[11px] text-muted-foreground">Sample Previews</div>
                <div className="text-lg font-semibold tabular-nums">
                  {(liveJob.samples ?? []).length}
                </div>
              </CardContent>
            </Card>
          </div>

          <Suspense fallback={<Skeleton className="h-56 w-full rounded-lg" />}>
            <LossChart metrics={liveJob.metrics ?? []} isRunning={isRunning} />
          </Suspense>
        </CardContent>
      </Card>

      {/* Intermediate Sample Gallery */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Intermediate Generation Samples</CardTitle>
          <CardDescription className="text-xs">
            Inspect generated samples across steps to spot overfitting early and stop training at
            the optimal checkpoint.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(liveJob.samples ?? []).length === 0 ? (
            <Empty className="border border-border p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Images />
                </EmptyMedia>
                <EmptyDescription className="text-xs">
                  Samples will appear here automatically every {liveJob.config.sample_every} steps.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(liveJob.samples ?? []).map((sample) => (
                <Card
                  key={sample.filename}
                  size="sm"
                  onClick={() => setLightboxSample(sample)}
                  className="group cursor-pointer gap-0 bg-background py-0 transition hover:ring-primary"
                >
                  <AspectRatio ratio={1} className="overflow-hidden bg-muted">
                    <img
                      src={resolveApiUrl(sample.url)}
                      alt={sample.filename}
                      loading="lazy"
                      className="size-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  </AspectRatio>
                  <div className="flex items-center justify-between px-2 py-1.5 text-[11px]">
                    <span className="truncate font-medium">
                      {sample.step !== null && sample.step !== undefined
                        ? `Step ${sample.step}`
                        : sample.filename}
                    </span>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Live Console Output */}
      <CodeBlock size="sm" variant={liveJob.status === "failed" ? "destructive" : "default"}>
        <CodeBlockHeader>
          <CodeBlockTitle className="flex items-center gap-2">
            <Terminal />
            <span>Trainer Output Stream</span>
            {logs.length > 0 && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                {logs.length} lines
              </Badge>
            )}
          </CodeBlockTitle>
          <CodeBlockActions>
            {liveJob.has_log && (
              <a
                href={resolveApiUrl(`/api/training/jobs/${liveJob.id}/log`)}
                download={`${liveJob.name}.log`}
                className={cn(
                  buttonVariants({ size: "xs", variant: "ghost" }),
                  "h-6 px-2 text-[11px]",
                )}
              >
                <Download className="size-3" />
                Log
              </a>
            )}
            {logs.length > 0 && <CodeBlockCopyButton value={logs.join("\n")} />}
          </CodeBlockActions>
        </CodeBlockHeader>
        <CodeBlockContent ref={logContainerRef} wrap lineNumbers className="max-h-72">
          {logs.length > 0 ? (
            logs.map((line, idx) => (
              <CodeBlockLine
                key={idx}
                variant={isErrorLogLine(line) ? "removed" : "default"}
                className={logLineClass(line)}
              >
                {line}
              </CodeBlockLine>
            ))
          ) : (
            <CodeBlockLine className="text-muted-foreground">
              No console output recorded for this session yet.
            </CodeBlockLine>
          )}
        </CodeBlockContent>
      </CodeBlock>

      {/* YAML Modal */}
      <Dialog open={yamlOpen} onOpenChange={setYamlOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Generated ai-toolkit YAML</DialogTitle>
            <DialogDescription>Saved to {liveJob.work_dir}</DialogDescription>
          </DialogHeader>
          <YamlCodeBlock value={liveJob.yaml_config} className="max-h-[65vh]" />
        </DialogContent>
      </Dialog>

      {/* Sample Lightbox Modal */}
      <Dialog
        open={Boolean(lightboxSample)}
        onOpenChange={(next) => {
          if (!next) setLightboxSample(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {lightboxSample?.step !== null && lightboxSample?.step !== undefined
                ? `Sample · Step ${lightboxSample.step}`
                : (lightboxSample?.filename ?? "Sample Preview")}
            </DialogTitle>
          </DialogHeader>
          {lightboxSample && (
            <img
              src={resolveApiUrl(lightboxSample.url)}
              alt={lightboxSample.filename}
              className="mx-auto max-h-[70vh] rounded-lg object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
