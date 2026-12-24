import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { OptionCapability, TrainingConfig, TrainingPreviewMode } from "@/lib/api";
import {
  CHECKPOINT_COUNT_PRESETS,
  computeCheckpointSchedule,
  PREVIEW_MODE_OPTIONS,
  recommendCheckpointCount,
} from "./trainingConfigHelpers";

interface TrainingSamplesCardProps {
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  datasetItemCount?: number;
  effectivePromptsText: string;
  customPromptsText: string | null;
  onPromptsChange: (value: string | null) => void;
  defaultToolkitPath?: string | null;
  hideUnsupported: boolean;
  effectivePreviewMode: TrainingPreviewMode;
  visiblePreviewModes: ReadonlyArray<{
    value: TrainingPreviewMode;
    label: string;
    description: string;
  }>;
  previewModeCapMap: Map<string, OptionCapability>;
  selectedPreviewModeCap?: OptionCapability;
  showEnginePath: boolean;
  headerNotice?: ReactNode;
}

export function TrainingSamplesCard({
  config,
  setConfig,
  datasetItemCount,
  effectivePromptsText,
  customPromptsText,
  onPromptsChange,
  defaultToolkitPath,
  hideUnsupported,
  effectivePreviewMode,
  visiblePreviewModes,
  previewModeCapMap,
  selectedPreviewModeCap,
  showEnginePath,
  headerNotice,
}: TrainingSamplesCardProps) {
  const selectedModeMeta =
    PREVIEW_MODE_OPTIONS.find((opt) => opt.value === effectivePreviewMode) ??
    PREVIEW_MODE_OPTIONS[0];
  const recommendedCount = recommendCheckpointCount(datasetItemCount, config.steps ?? 1000);
  const currentCount = config.checkpoint_count ?? recommendedCount;
  const schedule = computeCheckpointSchedule(
    config.steps ?? 1000,
    config.checkpoint_count ?? recommendedCount,
    config.save_every ?? 250,
  );
  const stepsLabel = schedule.plannedSteps.join(", ");

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm">
            {showEnginePath ? "Checkpoints, Previews & Engine" : "Checkpoints & Previews"}
          </CardTitle>
          {headerNotice}
        </div>
        <CardDescription className="text-xs">
          Choose when preview images/videos are generated and how many intermediate LoRA checkpoints
          to keep for comparison and export.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="train-preview-mode" className="text-xs">
                Validation Preview Mode
              </FieldLabel>
              <Select
                value={effectivePreviewMode}
                disabled={hideUnsupported && visiblePreviewModes.length <= 1}
                onValueChange={(val) => {
                  if (val) {
                    setConfig((c) => ({ ...c, preview_mode: val as TrainingPreviewMode }));
                  }
                }}
              >
                <SelectTrigger id="train-preview-mode" className="w-full">
                  <SelectValue>{selectedModeMeta.label}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {visiblePreviewModes.map((opt) => {
                    const cap = previewModeCapMap.get(opt.value);
                    const tag =
                      cap?.support === "unsupported"
                        ? " · Unsupported"
                        : cap?.support === "warning"
                          ? " · Tight VRAM"
                          : "";
                    return (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                        {tag}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              {selectedPreviewModeCap?.reason && (
                <p
                  className={`text-[11px] leading-snug ${
                    selectedPreviewModeCap.support === "unsupported"
                      ? "text-destructive"
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {selectedPreviewModeCap.reason}
                </p>
              )}
              <FieldDescription className="text-[11px]">
                {selectedModeMeta.description}
              </FieldDescription>
            </Field>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="train-checkpoint-count" className="text-xs">
                  Intermediate Checkpoints
                </FieldLabel>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, checkpoint_count: recommendedCount }))}
                  className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                >
                  Auto ({recommendedCount})
                </button>
              </div>
              <Input
                id="train-checkpoint-count"
                type="number"
                min={1}
                max={20}
                step={1}
                value={currentCount}
                onChange={(e) => {
                  const val = Math.trunc(Number(e.target.value));
                  if (Number.isFinite(val)) {
                    const clamped = Math.max(1, Math.min(20, val));
                    setConfig((c) => ({ ...c, checkpoint_count: clamped }));
                  }
                }}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {CHECKPOINT_COUNT_PRESETS.map((preset) => {
                  const active = currentCount === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, checkpoint_count: preset }))}
                      className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-medium tabular-nums transition ${
                        active
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <FieldDescription className="text-[11px]">
                Saves every {schedule.saveEvery} steps · Keeps all {schedule.plannedSteps.length}{" "}
                checkpoint{schedule.plannedSteps.length === 1 ? "" : "s"} ({stepsLabel}).
                {effectivePreviewMode === "during" ? " Live previews run at the same steps." : ""}
              </FieldDescription>
            </Field>
          </div>

          <Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor="train-prompts" className="text-xs">
                {effectivePreviewMode === "during"
                  ? "Validation Sample Prompts (one per line)"
                  : "Default Comparison Prompts (editable after training)"}
              </FieldLabel>
              <div className="flex items-center gap-2">
                {config.trigger_word?.trim() && (
                  <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[10px]">
                    trigger: {config.trigger_word.trim()}
                  </Badge>
                )}
                {customPromptsText !== null && (
                  <button
                    type="button"
                    onClick={() => onPromptsChange(null)}
                    className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                  >
                    Reset defaults
                  </button>
                )}
              </div>
            </div>
            <Textarea
              id="train-prompts"
              rows={3}
              value={effectivePromptsText}
              onChange={(e) => onPromptsChange(e.target.value)}
              className="text-xs"
            />
            {config.trigger_word?.trim() ? (
              <FieldDescription className="text-[11px]">
                Trigger word <code>{config.trigger_word.trim()}</code> is synced from project
                settings and automatically prepended to any prompt line that omits it.
              </FieldDescription>
            ) : (
              <FieldDescription className="text-[11px]">
                Set a project trigger word above (or in project settings) to include it in
                validation samples automatically.
              </FieldDescription>
            )}
          </Field>

          {showEnginePath && (
            <Field>
              <FieldLabel htmlFor="train-toolkit-path" className="text-xs">
                Custom ostris/ai-toolkit Path (optional)
              </FieldLabel>
              <Input
                id="train-toolkit-path"
                type="text"
                value={config.ai_toolkit_path ?? ""}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, ai_toolkit_path: e.target.value || undefined }))
                }
                placeholder={defaultToolkitPath ?? "C:\\ml\\ai-toolkit"}
                className="font-mono text-xs"
              />
            </Field>
          )}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
