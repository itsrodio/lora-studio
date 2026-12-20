import type { ReactNode } from "react";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  HardwareProfile,
  OptionCapability,
  QualitySpeedTier,
  TrainingConfig,
  TrainingPresetsResponse,
  TrainingProfilePreset,
  VramPreset,
} from "@/lib/api";
import { formatGb } from "@/lib/format";

interface TrainingProfileCardProps {
  hideUnsupported: boolean;
  activeTrainingProfile: TrainingProfilePreset | null;
  qualityTier: QualitySpeedTier;
  onQualityTierChange: (tier: QualitySpeedTier) => void;
  hardware?: HardwareProfile;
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
  hideUnsupported,
  activeTrainingProfile,
  qualityTier,
  onQualityTierChange,
  hardware,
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
  if (hideUnsupported && activeTrainingProfile) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">Rig-Optimized Profile</CardTitle>
            {headerNotice}
          </div>
          <CardDescription className="text-xs">
            Automatically tuned to squeeze maximum quality out of{" "}
            {presetsData?.detected_gpu
              ? `${presetsData.detected_gpu} (${formatGb(presetsData.detected_vram_mb, 1)})`
              : "your system"}
            . Slide between Speed and Max Quality to adjust model, rank, and resolution.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <QualitySpeedControl
            value={qualityTier}
            onChange={onQualityTierChange}
            description={activeTrainingProfile.description}
            hardware={hardware}
          />
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Badge variant="secondary" className="h-5 px-2 text-[10px]">
              {selectedBaseModelName ?? effectiveBaseModel}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
              Rank {config.lora_rank}/{config.lora_alpha}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
              {(config.resolution ?? []).join(" / ")}px
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px]">
              {effectiveDtype} · {effectiveOptimizer}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 text-[10px]">
              {effectivePreviewMode === "during"
                ? "Live previews"
                : effectivePreviewMode === "off"
                  ? "No previews"
                  : "Post-train"}
            </Badge>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!presetsData) return null;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm">VRAM Hardware Presets</CardTitle>
          {headerNotice}
        </div>
        <CardDescription className="text-xs">
          Choose a hardware profile to auto-tune precision, quantization, and offloading for{" "}
          {presetsData.detected_gpu
            ? `${presetsData.detected_gpu} (${formatGb(presetsData.detected_vram_mb, 1)})`
            : "CPU mode"}
          .
        </CardDescription>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>
  );
}
