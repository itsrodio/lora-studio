import { Check, Cpu } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { WorkerTaskPresets } from "@/features/dataset/WorkerTaskPresets";
import type {
  OptionCapability,
  TrainingConfig,
  TrainingPresetsResponse,
  VramPreset,
} from "@/lib/api";
import { formatGb } from "@/lib/format";
import { getTrainingPresetsForModality, type TrainingTaskPresetId } from "./trainingTaskPresets";

interface TrainingProfileCardProps {
  modality: "image" | "video";
  effectiveHideUnsupported: boolean;
  activeTaskPresetId: TrainingTaskPresetId | null;
  onSelectTaskPreset: (presetId: TrainingTaskPresetId) => void;
  memoryAutoTuned: boolean;
  onAutoTuneMemory: () => void;
  targetLabel: string;
  presetsData: TrainingPresetsResponse | null;
  selectedBaseModelName?: string;
  effectiveBaseModel: NonNullable<TrainingConfig["base_model"]>;
  effectiveDtype: NonNullable<TrainingConfig["dtype"]>;
  effectiveOptimizer: NonNullable<TrainingConfig["optimizer"]>;
  effectivePreviewMode: NonNullable<TrainingConfig["preview_mode"]>;
  config: TrainingConfig;
  visiblePresets: VramPreset[];
  activePresetId: string | null;
  presetCapMap: Map<string, OptionCapability>;
  onApplyPreset: (preset: VramPreset) => void;
  headerNotice?: ReactNode;
}

export function TrainingProfileCard({
  modality,
  effectiveHideUnsupported,
  activeTaskPresetId,
  onSelectTaskPreset,
  memoryAutoTuned,
  onAutoTuneMemory,
  targetLabel,
  presetsData,
  selectedBaseModelName,
  effectiveBaseModel,
  effectiveDtype,
  effectiveOptimizer,
  effectivePreviewMode,
  config,
  visiblePresets,
  activePresetId,
  presetCapMap,
  onApplyPreset,
  headerNotice,
}: TrainingProfileCardProps) {
  const presets = getTrainingPresetsForModality(modality);
  const modelLabel = selectedBaseModelName ?? effectiveBaseModel;
  const resolutionLabel =
    modality === "video"
      ? `${(config.resolution ?? []).join(" / ")}px · ${config.video_num_frames ?? 49}f @ ${config.video_fps ?? 16}fps`
      : `${(config.resolution ?? []).join(" / ")}px`;
  const showVramOverrides =
    !effectiveHideUnsupported && Boolean(presetsData) && visiblePresets.length > 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-sm">Training Preset</CardTitle>
            {activeTaskPresetId === null && (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
                Custom
              </Badge>
            )}
          </div>
          {headerNotice}
        </div>
        <CardDescription className="text-xs">
          Tuned for <span className="font-medium text-foreground">{modelLabel}</span> on{" "}
          {targetLabel}. Presets adjust training depth &amp; memory without changing your base
          model.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3.5">
        <WorkerTaskPresets
          label="Training Recipe"
          presets={presets}
          activePresetId={activeTaskPresetId}
          onSelect={onSelectTaskPreset}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
              Rank {config.lora_rank ?? 16}/{config.lora_alpha ?? 16}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
              {config.steps ?? 1000} steps
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
              {resolutionLabel}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px]">
              {effectiveDtype} · {effectiveOptimizer}
            </Badge>
            <Badge variant="secondary" className="h-5 px-2 text-[10px]">
              {config.quantize ? "Quantized" : "Full precision"}
            </Badge>
            {config.low_vram && (
              <Badge variant="secondary" className="h-5 px-2 text-[10px]">
                Low-VRAM offload
              </Badge>
            )}
            <Badge variant="outline" className="h-5 px-2 text-[10px]">
              {effectivePreviewMode === "during"
                ? "Live previews"
                : effectivePreviewMode === "off"
                  ? "No previews"
                  : "Post-train"}
            </Badge>
          </div>

          {memoryAutoTuned ? (
            <Badge
              variant="outline"
              className="h-5 gap-1 border-emerald-500/30 bg-emerald-500/10 px-2 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
            >
              <Check className="size-2.5" aria-hidden="true" />
              Memory auto-tuned
            </Badge>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={onAutoTuneMemory}
              className="h-6 gap-1 px-2 text-[10px]"
            >
              <Cpu className="size-3" aria-hidden="true" />
              Auto-tune memory
            </Button>
          )}
        </div>

        {showVramOverrides && presetsData && (
          <>
            <Separator />
            <div className="space-y-2.5">
              <div>
                <p className="text-xs font-medium text-foreground">VRAM Hardware Overrides</p>
                <p className="text-[11px] text-muted-foreground">
                  Manually apply a memory profile for{" "}
                  {presetsData.detected_gpu
                    ? `${presetsData.detected_gpu} (${formatGb(presetsData.detected_vram_mb, 1)})`
                    : "CPU mode"}
                  .
                </p>
              </div>
              <div
                className={`grid gap-2.5 sm:grid-cols-2 ${
                  visiblePresets.length >= 4
                    ? "lg:grid-cols-4"
                    : visiblePresets.length === 3
                      ? "lg:grid-cols-3"
                      : "lg:grid-cols-2"
                }`}
              >
                {visiblePresets.map((preset) => {
                  const active = activePresetId === preset.id;
                  const cap = presetCapMap.get(preset.id);
                  const isUnsupported = cap?.support === "unsupported";
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      title={cap?.reason ?? undefined}
                      onClick={() => onApplyPreset(preset)}
                      className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        active
                          ? "border-primary bg-primary/10 ring-1 ring-primary"
                          : isUnsupported
                            ? "border-destructive/30 bg-destructive/5 opacity-80 hover:border-destructive/50"
                            : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="text-xs font-semibold">{preset.label}</span>
                        {isUnsupported ? (
                          <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                            Unsupported
                          </Badge>
                        ) : (
                          preset.recommended && (
                            <Badge
                              variant="outline"
                              className="h-4 border-emerald-500/30 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                            >
                              Auto
                            </Badge>
                          )
                        )}
                      </div>
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        {isUnsupported && cap?.reason ? cap.reason : preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
