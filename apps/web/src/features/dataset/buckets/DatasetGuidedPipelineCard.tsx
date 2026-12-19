import { CheckCircle2, Copy, Crop, Maximize2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { DatasetPipelineStepId, DatasetPipelineSummary } from "../studio/datasetPipeline";

interface DatasetGuidedPipelineCardProps {
  pipeline: DatasetPipelineSummary;
  onRunStep: (stepId: DatasetPipelineStepId) => void;
  onOpenDuplicates: () => void;
  onTrainDataset?: () => void;
}

function renderStepIcon(stepId: DatasetPipelineStepId, className: string) {
  if (stepId === "crop") return <Crop className={className} aria-hidden="true" />;
  if (stepId === "upscale") return <Maximize2 className={className} aria-hidden="true" />;
  return <Sparkles className={className} aria-hidden="true" />;
}

export function DatasetGuidedPipelineCard({
  pipeline,
  onRunStep,
  onOpenDuplicates,
  onTrainDataset,
}: DatasetGuidedPipelineCardProps) {
  const { nextStep } = pipeline;

  return (
    <Card size="sm">
      <CardContent className="space-y-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-sm font-semibold text-foreground">Prepare Pipeline</span>
            <Badge
              variant="secondary"
              className={
                pipeline.allDone
                  ? "h-5 bg-emerald-500/15 px-1.5 text-[10px] tabular-nums text-emerald-700 dark:text-emerald-300"
                  : "h-5 px-1.5 text-[10px] tabular-nums"
              }
            >
              {pipeline.completedCount}/{pipeline.totalSteps} ready
            </Badge>
          </div>

          {pipeline.allDone && onTrainDataset ? (
            <Button type="button" size="xs" onClick={onTrainDataset}>
              Train LoRA →
            </Button>
          ) : (
            nextStep && (
              <Button type="button" size="xs" onClick={() => onRunStep(nextStep.id)}>
                Next: {nextStep.label}
              </Button>
            )
          )}
        </div>

        <Progress
          value={pipeline.progressPct}
          className={`[&_[data-slot=progress-track]]:h-1.5 ${
            pipeline.allDone ? "[&_[data-slot=progress-indicator]]:bg-emerald-500" : ""
          }`}
        />

        <div className="grid gap-2 sm:grid-cols-3">
          {pipeline.steps.map((step) => {
            if (step.state === "done") {
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => onRunStep(step.id)}
                  className="group flex cursor-pointer flex-col gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-left transition-colors hover:bg-emerald-500/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                      <CheckCircle2
                        className="size-3.5 shrink-0 text-emerald-500"
                        aria-hidden="true"
                      />
                      <span className="truncate">{step.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Badge
                        variant="secondary"
                        className="h-4 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 group-hover:hidden dark:text-emerald-300"
                      >
                        Done
                      </Badge>
                      <span className="hidden text-[10px] font-medium text-muted-foreground group-hover:inline">
                        Re-run
                      </span>
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">{step.shortMetric}</p>
                </button>
              );
            }

            const isCurrent = step.state === "current";
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => onRunStep(step.id)}
                className={
                  isCurrent
                    ? "flex cursor-pointer flex-col gap-1 rounded-lg border border-primary/45 bg-primary/5 px-3 py-2 text-left ring-1 ring-primary/20 transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    : "flex cursor-pointer flex-col gap-1 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                }
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                    {renderStepIcon(
                      step.id,
                      `size-3.5 shrink-0 ${isCurrent ? "text-primary" : "text-muted-foreground"}`,
                    )}
                    <span className="truncate">
                      {step.order}. {step.label}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isCurrent && <Badge className="h-4 px-1.5 text-[10px]">Next</Badge>}
                    <Badge variant="outline" className="h-4 px-1.5 text-[10px] tabular-nums">
                      {step.shortMetric}
                    </Badge>
                  </span>
                </div>
                <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                  {step.detail}
                </p>
              </button>
            );
          })}
        </div>

        {pipeline.duplicateGroupsCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Copy className="size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                <strong className="font-medium text-foreground">
                  {pipeline.duplicateGroupsCount} duplicate{" "}
                  {pipeline.duplicateGroupsCount === 1 ? "group" : "groups"}
                </strong>{" "}
                detected
              </span>
            </span>
            <Button type="button" size="xs" variant="outline" onClick={onOpenDuplicates}>
              Clean Duplicates
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
