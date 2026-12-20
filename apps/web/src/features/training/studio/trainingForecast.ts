import type { BaseModelOption, TrainingConfig } from "@/lib/api";

export type VramFitStatus = "dry_run" | "comfortable" | "tight" | "exceeds" | "unknown";

export interface TrainingForecast {
  estVramGb: number;
  availableVramGb: number | null;
  vramUsagePct: number | null;
  vramFit: VramFitStatus;
  durationLabel: string;
  isDryRun: boolean;
}

function formatDurationRange(midSec: number): string {
  const lowSec = midSec * 0.8;
  const highSec = midSec * 1.25;
  if (midSec < 90) {
    return "~1–2 min";
  }
  const lowMin = lowSec / 60;
  const highMin = highSec / 60;
  if (highMin < 90) {
    return `~${Math.max(1, Math.round(lowMin))}–${Math.max(2, Math.round(highMin))} min`;
  }
  return `~${(lowMin / 60).toFixed(1)}–${(highMin / 60).toFixed(1)} hr`;
}

export function estimateTrainingForecast({
  config,
  selectedBaseModel,
  availableVramMb,
}: {
  config: TrainingConfig;
  selectedBaseModel?: BaseModelOption;
  availableVramMb: number;
}): TrainingForecast {
  const availableVramGb =
    availableVramMb > 0 ? Math.round((availableVramMb / 1024) * 10) / 10 : null;

  if (config.dry_run) {
    return {
      estVramGb: 0,
      availableVramGb,
      vramUsagePct: 0,
      vramFit: "dry_run",
      durationLabel: "~5 sec",
      isDryRun: true,
    };
  }

  const isVideo = selectedBaseModel?.modality === "video";
  const numFrames = isVideo ? Math.max(1, config.video_num_frames ?? 49) : 1;
  const base = selectedBaseModel?.min_vram_gb ?? 8;
  let est = base;

  if (!config.quantize) est += base * 0.45;
  if (!config.low_vram && base >= 12) est += 2.5;
  if (!config.gradient_checkpointing) est += 2.5;
  if (isVideo && numFrames > 49) {
    est += ((numFrames - 49) / 16) * 1.4;
  }

  const resolutions = config.resolution && config.resolution.length > 0 ? config.resolution : [512];
  const maxRes = Math.max(...resolutions);
  if (maxRes >= 1024) est += 1.2;
  else if (maxRes >= 720 && isVideo) est += 2.0;
  else if (maxRes <= 512) est -= 0.8;

  const batchSize = Math.max(1, config.batch_size ?? 1);
  est += (batchSize - 1) * 1.8;

  const rank = config.lora_rank ?? 16;
  if (rank >= 64) est += 1.2;
  else if (rank >= 32) est += 0.6;

  const estVramGb = Math.max(3.5, Math.round(est * 2) / 2);
  const vramUsagePct = availableVramGb
    ? Math.min(100, Math.round((estVramGb / availableVramGb) * 100))
    : null;

  let vramFit: VramFitStatus = "unknown";
  if (availableVramGb !== null) {
    if (estVramGb > availableVramGb * 1.02) vramFit = "exceeds";
    else if (estVramGb > availableVramGb * 0.85) vramFit = "tight";
    else vramFit = "comfortable";
  }

  const steps = Math.max(10, config.steps ?? 1000);
  const group = selectedBaseModel?.group ?? "sdxl";
  const baseSecPerStep =
    group === "hunyuan"
      ? 9.5
      : group === "wan"
        ? selectedBaseModel?.id === "wan21-14b"
          ? 8.5
          : 4.5
        : group === "ltx"
          ? 4.0
          : group === "flux" || group === "sd35"
            ? 3.2
            : group === "sdxl"
              ? 1.4
              : group === "sd15"
                ? 0.55
                : 1.8;
  const frameFactor = isVideo ? Math.max(0.5, numFrames / 49) : 1.0;
  const resFactor = maxRes <= 512 ? 0.55 : maxRes <= 768 ? 0.8 : 1.0;
  const offloadFactor = config.low_vram ? 1.25 : 1.0;
  const hwFactor =
    availableVramGb === null
      ? 4.0
      : availableVramGb >= 22
        ? 0.55
        : availableVramGb >= 15
          ? 0.8
          : availableVramGb >= 11
            ? 1.0
            : 1.45;
  const batchFactor = 1 + (batchSize - 1) * 0.65;

  const midSec =
    steps * baseSecPerStep * frameFactor * resFactor * offloadFactor * hwFactor * batchFactor;

  return {
    estVramGb,
    availableVramGb,
    vramUsagePct,
    vramFit,
    durationLabel: formatDurationRange(midSec),
    isDryRun: false,
  };
}
