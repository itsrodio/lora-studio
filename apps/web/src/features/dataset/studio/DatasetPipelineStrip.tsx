import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Crop,
  Filter,
  Maximize2,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetPipelineStepId, DatasetPipelineSummary } from "./datasetPipeline";

interface DatasetPipelineStripProps {
  pipeline: DatasetPipelineSummary;
  disabled: boolean;
  onRunStep: (stepId: DatasetPipelineStepId) => void;
  onOpenDuplicates: () => void;
  onFilterGallery: (filter: string) => void;
  onRescanQuality: () => void;
}

function renderStepIcon(stepId: DatasetPipelineStepId, className: string) {
  if (stepId === "clean") return <ScanSearch className={className} aria-hidden="true" />;
  if (stepId === "crop") return <Crop className={className} aria-hidden="true" />;
  if (stepId === "upscale") return <Maximize2 className={className} aria-hidden="true" />;
  return <Sparkles className={className} aria-hidden="true" />;
}

export function DatasetPipelineStrip({
  pipeline,
  disabled,
  onRunStep,
  onOpenDuplicates,
  onFilterGallery,
  onRescanQuality,
}: DatasetPipelineStripProps) {
  const hasQualityAttention = pipeline.duplicateGroupsCount > 0 || pipeline.blurryCount > 0;

  const renderQualityMenuItems = () => (
    <DropdownMenuGroup>
      <DropdownMenuLabel className="text-[11px]">Dataset Quality &amp; Triage</DropdownMenuLabel>
      <DropdownMenuItem onClick={onOpenDuplicates}>
        <Copy className="size-4 text-muted-foreground" />
        <div className="min-w-0">
          <div className="text-xs font-medium">
            Find Duplicates
            {pipeline.duplicateGroupsCount > 0 ? ` (${pipeline.duplicateGroupsCount} grp)` : ""}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Exact SHA-256 &amp; perceptual dHash
          </div>
        </div>
      </DropdownMenuItem>
      {pipeline.blurryCount > 0 && (
        <DropdownMenuItem onClick={() => onFilterGallery("blurry")}>
          <Filter className="size-4 text-rose-500" />
          <div className="min-w-0">
            <div className="text-xs font-medium">Review Soft / Blurry ({pipeline.blurryCount})</div>
            <div className="text-[11px] text-muted-foreground">
              Filter gallery to exclude blurry frames
            </div>
          </div>
        </DropdownMenuItem>
      )}
      {pipeline.lowResCount > 0 && (
        <DropdownMenuItem onClick={() => onFilterGallery("low_res")}>
          <Filter className="size-4 text-amber-500" />
          <div className="min-w-0">
            <div className="text-xs font-medium">Review Low-Res ({pipeline.lowResCount})</div>
            <div className="text-[11px] text-muted-foreground">
              Exclude unwanted shots before upscaling
            </div>
          </div>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={onRescanQuality}>
        <RefreshCw className="size-4 text-muted-foreground" />
        <div className="min-w-0">
          <div className="text-xs font-medium">Scan Quality &amp; Sharpness</div>
          <div className="text-[11px] text-muted-foreground">
            Recompute blur &amp; duplicate hashes
          </div>
        </div>
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );

  return (
    <>
      {/* Wide toolbar: inline Guided Pipeline + compact quality utilities menu */}
      <div className="hidden items-center gap-1.5 @[960px]:inline-flex">
        <div
          role="group"
          aria-label="Dataset preparation pipeline"
          className="inline-flex items-center gap-0.5 rounded-lg border border-border/80 bg-muted/30 p-0.5"
        >
          {pipeline.steps.map((step, idx) => (
            <div key={step.id} className="inline-flex items-center gap-0.5">
              {idx > 0 && (
                <ChevronRight
                  className="size-3 shrink-0 text-muted-foreground/45"
                  aria-hidden="true"
                />
              )}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onRunStep(step.id)}
                      className={
                        step.state === "done"
                          ? "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 dark:text-emerald-400"
                          : step.state === "current"
                            ? "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
                            : "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
                      }
                    />
                  }
                >
                  {step.state === "done" ? (
                    <CheckCircle2 className="size-3 shrink-0 text-emerald-500" aria-hidden="true" />
                  ) : (
                    renderStepIcon(step.id, "size-3 shrink-0")
                  )}
                  <span>{step.label}</span>
                  {step.state !== "done" && (
                    <span
                      className={`tabular-nums ${step.state === "current" ? "opacity-85" : "opacity-75"}`}
                    >
                      ({step.shortMetric})
                    </span>
                  )}
                </TooltipTrigger>
                <TooltipContent className="max-w-xs flex-col items-start gap-0.5 text-left text-xs">
                  <div className="font-medium">
                    {step.order}. {step.label}
                    {step.state === "done" ? " · Done" : ` · ${step.shortMetric}`}
                  </div>
                  <div className="text-background/80">{step.detail}</div>
                </TooltipContent>
              </Tooltip>
            </div>
          ))}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                disabled={disabled}
                aria-label="Dataset quality tools"
                title="Dataset quality tools"
                className="relative h-7 w-7"
              />
            }
          >
            <Wrench className="size-3.5" aria-hidden="true" />
            {hasQualityAttention && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500"
              />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={6} className="w-64">
            {renderQualityMenuItems()}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Narrow toolbar: smart next-step dropdown */}
      <div className="inline-flex @[960px]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size="sm"
                variant={pipeline.allDone ? "outline" : "default"}
                disabled={disabled}
                className={
                  pipeline.allDone
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                    : undefined
                }
              />
            }
          >
            {pipeline.nextStep ? (
              <>
                {renderStepIcon(pipeline.nextStep.id, "size-3.5 shrink-0")}
                <span>{pipeline.nextStep.label}</span>
                <span className="hidden text-[11px] tabular-nums opacity-85 @[680px]:inline">
                  ({pipeline.nextStep.shortMetric})
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
                <span>Prepared</span>
              </>
            )}
            <ChevronDown className="size-3.5 opacity-80" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={6} className="w-68">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px]">
                Prepare Pipeline ({pipeline.completedCount}/{pipeline.totalSteps} ready)
              </DropdownMenuLabel>
              {pipeline.steps.map((step) => (
                <DropdownMenuItem key={step.id} onClick={() => onRunStep(step.id)}>
                  {step.state === "done" ? (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                  ) : (
                    renderStepIcon(
                      step.id,
                      `size-4 shrink-0 ${step.state === "current" ? "text-primary" : "text-muted-foreground"}`,
                    )
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium">
                      <span>
                        {step.order}. {step.label}
                      </span>
                      {step.state === "done" ? (
                        <Badge
                          variant="secondary"
                          className="h-4 bg-emerald-500/15 px-1 text-[10px] text-emerald-700 dark:text-emerald-300"
                        >
                          Done
                        </Badge>
                      ) : step.state === "current" ? (
                        <Badge className="h-4 px-1 text-[10px]">Next</Badge>
                      ) : (
                        <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                          {step.shortMetric}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">{step.detail}</div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {renderQualityMenuItems()}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
