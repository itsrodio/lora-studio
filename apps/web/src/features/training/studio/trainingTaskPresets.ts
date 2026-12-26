import { Film, Palette, Sparkles, User, Zap } from "lucide-react";
import type { WorkerTaskPresetItem } from "@/features/dataset/WorkerTaskPresets";
import type { BaseModelOption, TrainingConfig } from "@/lib/api";
import { recommendCheckpointCount, recommendStepsForDataset } from "./trainingConfigHelpers";
import {
  isMemoryProfileMatched,
  type ModelMemoryClass,
  type ModelMemoryProfile,
  resolveEffectiveArch,
  resolveModelMemoryClass,
  resolveModelMemoryProfile,
  resolveModelSafeRankLimit,
  resolveTrainingHardwareContext,
  type TrainingHardwareContext,
} from "./trainingMemoryProfile";
import { clampLoraDimension } from "./trainingParamLimits";

export {
  isMemoryProfileMatched,
  resolveEffectiveArch,
  resolveModelMemoryProfile,
  resolveModelSafeRankLimit,
  resolveTrainingHardwareContext,
};
export type { ModelMemoryProfile, TrainingHardwareContext };

export type ImageTrainingPresetId = "quick_test" | "character" | "style" | "max_quality";
export type VideoTrainingPresetId = "video_fast_draft" | "video_balanced" | "video_high_coherence";
export type TrainingTaskPresetId = ImageTrainingPresetId | VideoTrainingPresetId;

export const IMAGE_TRAINING_PRESETS: readonly WorkerTaskPresetItem<ImageTrainingPresetId>[] = [
  {
    id: "quick_test",
    label: "Quick Test",
    icon: Zap,
    hint: "Fast draft run (~50% steps, lower rank & resolution) to verify dataset, captions, and trigger word.",
  },
  {
    id: "character",
    label: "Character / Object",
    icon: User,
    hint: "Balanced capacity & dataset-scaled steps for faces, people, characters, and specific objects.",
  },
  {
    id: "style",
    label: "Style / Aesthetic",
    icon: Palette,
    hint: "Higher LoRA rank & longer schedule to absorb art style, lighting, or camera look.",
  },
  {
    id: "max_quality",
    label: "Max Quality",
    icon: Sparkles,
    hint: "Maximum safe rank, native resolution, and full schedule for the selected model & GPU.",
  },
];

export const VIDEO_TRAINING_PRESETS: readonly WorkerTaskPresetItem<VideoTrainingPresetId>[] = [
  {
    id: "video_fast_draft",
    label: "Fast Draft",
    icon: Zap,
    hint: "Short temporal clip window & ~50% steps to verify motion and trigger quickly.",
  },
  {
    id: "video_balanced",
    label: "Balanced Motion",
    icon: Film,
    hint: "Standard 49-frame window and balanced capacity for everyday video LoRAs.",
  },
  {
    id: "video_high_coherence",
    label: "High Coherence",
    icon: Sparkles,
    hint: "Extended schedule & temporal capacity for smoother motion and consistency.",
  },
];

export function getTrainingPresetsForModality(
  modality: "image" | "video",
): readonly WorkerTaskPresetItem<TrainingTaskPresetId>[] {
  return modality === "video" ? VIDEO_TRAINING_PRESETS : IMAGE_TRAINING_PRESETS;
}

export function getDefaultTrainingPresetId(modality: "image" | "video"): TrainingTaskPresetId {
  return modality === "video" ? "video_balanced" : "character";
}

export function isPresetForModality(
  presetId: TrainingTaskPresetId | null,
  modality: "image" | "video",
): boolean {
  if (!presetId) return false;
  return modality === "video" ? presetId.startsWith("video_") : !presetId.startsWith("video_");
}

function roundTo100(value: number): number {
  return Math.round(value / 100) * 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function resolvePresetResolution(
  presetId: TrainingTaskPresetId,
  memoryClass: ModelMemoryClass,
  model: BaseModelOption | undefined,
  modality: "image" | "video",
  hw: TrainingHardwareContext,
): number[] {
  if (modality === "video" || memoryClass === "video") {
    const defaults = model?.default_resolution ?? [480];
    const baseRes = defaults[0] ?? 480;
    if (
      presetId === "video_high_coherence" &&
      hw.hasGpu &&
      hw.vramGb >= 22 &&
      defaults.length > 1
    ) {
      return [...defaults];
    }
    return [baseRes];
  }

  if (memoryClass === "light") return [512];

  if (memoryClass === "medium") {
    if (presetId === "quick_test") return hw.hasGpu && hw.vramGb >= 10.5 ? [512, 768] : [512];
    if (presetId === "max_quality") {
      return hw.hasGpu && hw.vramGb >= 10.5 ? [768, 1024] : [512, 768];
    }
    return hw.hasGpu && hw.vramGb >= 10.5 ? [512, 768, 1024] : [512, 768];
  }

  if (hw.isAppleMflux) {
    if (presetId === "style" || presetId === "max_quality") {
      return hw.ramGb >= 32 ? [768] : [512];
    }
    return [512];
  }

  if (presetId === "quick_test") return hw.hasGpu && hw.vramGb >= 10.5 ? [512, 768] : [512];
  if (presetId === "max_quality") {
    if (hw.hasGpu && hw.vramGb >= 22) return [768, 1024];
    if (hw.hasGpu && hw.vramGb >= 10.5) return [512, 768, 1024];
    return [512, 768];
  }
  return hw.hasGpu && hw.vramGb >= 10.5 ? [512, 768, 1024] : [512];
}

export function buildTrainingPresetOverrides({
  presetId,
  model,
  customArch,
  modality,
  hw,
  hideUnsupported,
  datasetItemCount,
}: {
  presetId: TrainingTaskPresetId;
  model: BaseModelOption | undefined;
  customArch?: string | null;
  modality: "image" | "video";
  hw: TrainingHardwareContext;
  hideUnsupported: boolean;
  datasetItemCount?: number;
}): Partial<TrainingConfig> {
  const memoryClass = resolveModelMemoryClass(model, customArch, modality);
  const maxSafeRank = resolveModelSafeRankLimit(model, customArch, modality, hw, hideUnsupported);
  const memory = resolveModelMemoryProfile(
    model,
    customArch,
    modality,
    hw,
    presetId === "max_quality",
  );

  let steps: number;
  if (modality === "video") {
    const baseSteps = model?.default_steps ?? 1500;
    if (presetId === "video_fast_draft") steps = Math.max(400, roundTo100(baseSteps * 0.5));
    else if (presetId === "video_high_coherence") steps = roundTo100(baseSteps * 1.3);
    else steps = baseSteps;
  } else {
    const baseSteps = recommendStepsForDataset(datasetItemCount, model?.default_steps ?? 1000);
    if (presetId === "quick_test") steps = clamp(roundTo100(baseSteps * 0.5), 300, 800);
    else if (presetId === "style") steps = clamp(roundTo100(baseSteps * 1.25), 600, 3500);
    else if (presetId === "max_quality") steps = clamp(roundTo100(baseSteps * 1.35), 800, 4000);
    else steps = baseSteps;
  }

  let rank: number;
  let alpha: number;
  if (presetId === "quick_test" || presetId === "video_fast_draft") {
    rank = 8;
    alpha = 8;
  } else if (presetId === "character" || presetId === "video_balanced") {
    rank = hw.hasGpu && hw.vramGb < 10.5 && memoryClass === "heavy" ? 8 : Math.min(16, maxSafeRank);
    alpha = rank;
  } else if (presetId === "style") {
    rank = Math.min(32, maxSafeRank);
    alpha = rank >= 32 ? Math.min(16, maxSafeRank) : rank;
  } else {
    rank = Math.min(32, maxSafeRank);
    alpha = hw.hasGpu && hw.vramGb >= 22 ? rank : Math.min(16, rank);
  }

  rank = clampLoraDimension(rank, maxSafeRank);
  alpha = clampLoraDimension(alpha, maxSafeRank);

  const resolution = resolvePresetResolution(presetId, memoryClass, model, modality, hw);
  const videoFields: Partial<TrainingConfig> = {};
  if (modality === "video") {
    const tpl = model?.toolkit;
    const defaultFps = tpl?.default_fps ?? 16;
    const sampleFps = tpl?.default_sample_fps ?? defaultFps;
    videoFields.video_fps = defaultFps;
    videoFields.sample_fps = sampleFps;
    if (presetId === "video_fast_draft") {
      videoFields.video_num_frames = hw.hasGpu && hw.vramGb >= 14.5 ? 33 : 17;
      videoFields.sample_num_frames = 17;
    } else if (presetId === "video_high_coherence") {
      videoFields.video_num_frames =
        hw.hasGpu && hw.vramGb >= 22 ? 81 : (tpl?.default_num_frames ?? 49);
      videoFields.sample_num_frames = tpl?.default_sample_num_frames ?? 41;
    } else {
      videoFields.video_num_frames = tpl?.default_num_frames ?? 49;
      videoFields.sample_num_frames = tpl?.default_sample_num_frames ?? 41;
    }
  }

  return {
    lora_rank: rank,
    lora_alpha: alpha,
    steps,
    learning_rate: model?.default_lr ?? 0.0001,
    resolution,
    checkpoint_count: recommendCheckpointCount(datasetItemCount, steps),
    ...memory,
    ...videoFields,
  };
}

function sameNumberArray(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every((val, idx) => val === right[idx]);
}

export function hasPresetTrackedFieldChanged(prev: TrainingConfig, next: TrainingConfig): boolean {
  return (
    prev.lora_rank !== next.lora_rank ||
    prev.lora_alpha !== next.lora_alpha ||
    prev.steps !== next.steps ||
    prev.learning_rate !== next.learning_rate ||
    prev.batch_size !== next.batch_size ||
    prev.gradient_accumulation !== next.gradient_accumulation ||
    !sameNumberArray(prev.resolution, next.resolution) ||
    prev.optimizer !== next.optimizer ||
    prev.dtype !== next.dtype ||
    Boolean(prev.quantize) !== Boolean(next.quantize) ||
    Boolean(prev.low_vram) !== Boolean(next.low_vram) ||
    Boolean(prev.gradient_checkpointing) !== Boolean(next.gradient_checkpointing) ||
    Boolean(prev.cache_text_embeddings) !== Boolean(next.cache_text_embeddings) ||
    prev.preview_mode !== next.preview_mode ||
    prev.video_num_frames !== next.video_num_frames ||
    prev.video_fps !== next.video_fps ||
    prev.sample_num_frames !== next.sample_num_frames ||
    prev.sample_fps !== next.sample_fps
  );
}
