import { Clock, FileCode2, Info, MemoryStick, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { TrainingPreflightCard } from "@/features/training/TrainingPreflightCard";
import type {
  BaseModelOption,
  DatasetSummary,
  TrainingConfig,
  TrainingPreflightCheck,
  TrainingPreflightResponse,
} from "@/lib/api";
import { estimateTrainingForecast, type VramFitStatus } from "./trainingForecast";

interface TrainingLaunchSidebarProps {
  config: TrainingConfig;
  effectiveConfig: TrainingConfig;
  selectedDataset?: DatasetSummary;
  selectedBaseModel?: BaseModelOption;
  preflight: TrainingPreflightResponse | null;
  refreshSignal: number;
  availableVramMb: number;
  targetLabel: string;
  starting: boolean;
  canStart: boolean;
  onPreflightChange: (preflight: TrainingPreflightResponse | null) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  onPreflightAction: (action: NonNullable<TrainingPreflightCheck["action"]>) => void;
  onPreviewYaml: () => void;
}

const VRAM_PROGRESS_CLASSES: Record<VramFitStatus, string> = {
  dry_run: "[&_[data-slot=progress-indicator]]:bg-muted-foreground",
  comfortable: "[&_[data-slot=progress-indicator]]:bg-emerald-500",
  tight: "[&_[data-slot=progress-indicator]]:bg-amber-500",
  exceeds: "[&_[data-slot=progress-indicator]]:bg-destructive",
  unknown: "[&_[data-slot=progress-indicator]]:bg-primary",
};

export function TrainingLaunchSidebar({
  config,
  effectiveConfig,
  selectedDataset,
  selectedBaseModel,
  preflight,
  refreshSignal,
  availableVramMb,
  targetLabel,
  starting,
  canStart,
  onPreflightChange,
  onOpenSettings,
  onPreflightAction,
  onPreviewYaml,
}: TrainingLaunchSidebarProps) {
  const forecast = estimateTrainingForecast({
    config: effectiveConfig,
    selectedBaseModel,
    availableVramMb,
  });

  const blockerCount = (preflight?.checks ?? []).filter((c) => c.status === "blocker").length;
  const captionedCount = preflight?.captioned_dataset_images ?? selectedDataset?.tagged_count ?? 0;
  const totalImages = preflight?.active_dataset_images ?? selectedDataset?.item_count ?? 0;

  return (
    <aside
      aria-label="Pre-flight readiness and training launch"
      className="min-w-0 space-y-4 lg:sticky lg:top-5"
    >
      <TrainingPreflightCard
        variant="sidebar"
        config={effectiveConfig}
        refreshSignal={refreshSignal}
        onPreflightChange={onPreflightChange}
        onOpenSettings={onOpenSettings}
        onAction={onPreflightAction}
      />

      <Card size="sm">
        <CardContent className="space-y-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Run Estimate</span>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label="About run estimates"
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  />
                }
              >
                <Info className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent className="max-w-xs text-xs">
                Heuristic estimate based on base model, quantization, offloading, resolution, batch
                size, rank, and total steps. Actual VRAM and duration vary by driver and dataset.
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1 rounded-lg border border-border/70 bg-muted/25 p-2.5">
              <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <MemoryStick className="size-3 shrink-0" aria-hidden="true" />
                <span>Est. VRAM</span>
              </div>
              <div className="text-sm font-semibold tabular-nums text-foreground">
                {forecast.isDryRun ? "Dry-Run" : `~${forecast.estVramGb.toFixed(1)} GB`}
              </div>
              <div className="truncate text-[10px] text-muted-foreground" title={targetLabel}>
                {forecast.availableVramGb !== null
                  ? `of ${forecast.availableVramGb} GB`
                  : targetLabel}
              </div>
              {forecast.vramUsagePct !== null && !forecast.isDryRun && (
                <Progress
                  value={forecast.vramUsagePct}
                  className={`pt-0.5 [&_[data-slot=progress-track]]:h-1.5 ${VRAM_PROGRESS_CLASSES[forecast.vramFit]}`}
                />
              )}
            </div>

            <div className="space-y-1 rounded-lg border border-border/70 bg-muted/25 p-2.5">
              <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <Clock className="size-3 shrink-0" aria-hidden="true" />
                <span>Est. Time</span>
              </div>
              <div className="text-sm font-semibold tabular-nums text-foreground">
                {forecast.durationLabel}
              </div>
              <div className="text-[10px] tabular-nums text-muted-foreground">
                {config.steps ?? 1000} steps
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
            <span>
              {captionedCount}/{totalImages}{" "}
              {selectedDataset?.modality === "video" ? "clips captioned" : "captioned"}
            </span>
            {preflight && preflight.free_disk_gb > 0 && (
              <span>{preflight.free_disk_gb.toFixed(1)} GB free</span>
            )}
          </div>

          <div className="space-y-2 pt-1">
            <Button
              type="submit"
              form="training-config-form"
              size="default"
              className="w-full"
              disabled={starting || !canStart}
            >
              {starting ? <Spinner className="size-4" /> : <Play className="size-4" />}
              {starting ? "Launching..." : config.dry_run ? "Start Dry-Run" : "Start Training"}
            </Button>

            {!canStart && blockerCount > 0 && (
              <p className="text-center text-[11px] leading-snug text-destructive">
                Resolve {blockerCount} {blockerCount === 1 ? "blocker" : "blockers"} above to launch
              </p>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={onPreviewYaml}
            >
              <FileCode2 className="size-3.5" />
              Preview YAML
            </Button>
          </div>
        </CardContent>
      </Card>
    </aside>
  );
}
