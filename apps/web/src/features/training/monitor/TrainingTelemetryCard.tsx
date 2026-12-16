import { lazy, Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import type { TrainingJob } from "@/lib/api";
import { formatEta } from "@/lib/format";
import { type MonitorViewState, PHASE_LABELS } from "./trainingMonitorHelpers";

const LossChart = lazy(() =>
  import("@/features/training/LossChart").then((m) => ({ default: m.LossChart })),
);

interface TrainingTelemetryCardProps {
  job: TrainingJob;
  viewState: MonitorViewState;
}

export function TrainingTelemetryCard({ job, viewState }: TrainingTelemetryCardProps) {
  const { isRunning, pct, isPrepPhase, prepLabel, prepProgress } = viewState;

  return (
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
                    {job.phase_message && (
                      <TraceDescription className="max-w-md truncate text-[11px]">
                        {job.phase_message}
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
                  {isRunning && (job.phase === "sampling" || job.phase === "saving") && (
                    <Badge variant="secondary" className="h-4.5 gap-1 px-1.5 text-[10px]">
                      <Spinner className="size-2.5" />
                      {PHASE_LABELS[job.phase]}
                    </Badge>
                  )}
                </div>
                <span className="font-medium tabular-nums">
                  Step {job.current_step} / {job.total_steps} ({pct}%)
                </span>
              </div>
              <Progress
                value={pct}
                className={`[&_[data-slot=progress-track]]:h-2 ${
                  job.status === "failed"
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
                {job.last_loss !== null && job.last_loss !== undefined
                  ? job.last_loss.toFixed(4)
                  : "—"}
              </div>
            </CardContent>
          </Card>
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-1">
              <div className="text-[11px] text-muted-foreground">Speed</div>
              <div className="text-lg font-semibold tabular-nums">
                {job.steps_per_sec ? `${job.steps_per_sec.toFixed(2)} it/s` : "—"}
              </div>
            </CardContent>
          </Card>
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-1">
              <div className="text-[11px] text-muted-foreground">ETA</div>
              <div className="text-lg font-semibold tabular-nums">
                {isRunning ? formatEta(job.eta_seconds) : job.status === "completed" ? "Done" : "—"}
              </div>
            </CardContent>
          </Card>
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-1">
              <div className="text-[11px] text-muted-foreground">Sample Previews</div>
              <div className="text-lg font-semibold tabular-nums">{(job.samples ?? []).length}</div>
            </CardContent>
          </Card>
        </div>

        <Suspense fallback={<Skeleton className="h-56 w-full rounded-lg" />}>
          <LossChart metrics={job.metrics ?? []} isRunning={isRunning} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
