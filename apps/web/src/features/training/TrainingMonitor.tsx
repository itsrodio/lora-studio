import { cn } from "cn";
import { Download, FileCode2, Images, Square, Terminal } from "lucide-react";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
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
}

export function TrainingMonitor({ job, onJobUpdated }: TrainingMonitorProps) {
  const [liveJob, setLiveJob] = useState<TrainingJob>(job);
  const [logs, setLogs] = useState<string[]>([]);
  const [yamlOpen, setYamlOpen] = useState(false);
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
          metric?: TrainingMetricPoint;
          sample?: SampleImage;
          current_step?: number;
          total_steps?: number;
          steps_per_sec?: number;
          status?: TrainingJob["status"];
          error?: string;
        };

        if (msg.type === "snapshot" && msg.job) {
          setLiveJob(msg.job);
          if (msg.logs) setLogs(msg.logs);
        } else if (msg.type === "log" && msg.line) {
          const line = msg.line;
          setLogs((prev) => [...prev.slice(-300), line]);
        } else if (msg.type === "metric" && msg.metric) {
          const metric = msg.metric;
          setLiveJob((prev) => {
            const nextStep = msg.current_step ?? metric.step;
            const total = msg.total_steps ?? prev.total_steps;
            const rate = msg.steps_per_sec ?? prev.steps_per_sec;
            const eta =
              rate && rate > 0 && total > nextStep ? Math.round((total - nextStep) / rate) : 0;
            return {
              ...prev,
              current_step: nextStep,
              total_steps: total,
              last_loss: metric.loss,
              steps_per_sec: rate,
              eta_seconds: eta,
              metrics: [...(prev.metrics ?? []), metric],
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
  }, [job.id]);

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

  const isRunning =
    liveJob.status === "running" || liveJob.status === "exporting" || liveJob.status === "pending";
  const pct =
    liveJob.total_steps > 0
      ? Math.min(100, Math.round((liveJob.current_step / liveJob.total_steps) * 100))
      : 0;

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
              {liveJob.status}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Engine: {liveJob.engine} · Base: {liveJob.base_model} · Rank {liveJob.config.lora_rank}/
            {liveJob.config.lora_alpha} · LR {liveJob.config.learning_rate}
          </CardDescription>
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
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
            </div>
          </CardAction>
        </CardHeader>
      </Card>

      {liveJob.error_message && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{liveJob.error_message}</AlertDescription>
        </Alert>
      )}

      {/* Progress & Telemetry KPIs */}
      <Card>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Training Progress</span>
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
                  {isRunning ? formatEta(liveJob.eta_seconds) : "Done"}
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
            <LossChart metrics={liveJob.metrics ?? []} />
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
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground">
            <Terminal className="size-3.5" />
            Trainer Output Stream
          </CardTitle>
        </CardHeader>
        <CardContent>
          <pre
            ref={logContainerRef}
            className="max-h-56 overflow-y-auto rounded-lg bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300"
          >
            {logs.length > 0 ? logs.join("\n") : "No console output recorded for this session yet."}
          </pre>
        </CardContent>
      </Card>

      {/* YAML Modal */}
      <Dialog open={yamlOpen} onOpenChange={setYamlOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Generated ai-toolkit YAML</DialogTitle>
            <DialogDescription>Saved to {liveJob.work_dir}</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[65vh] rounded-lg bg-zinc-950">
            <pre className="p-4 font-mono text-xs text-zinc-200">{liveJob.yaml_config}</pre>
          </ScrollArea>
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
