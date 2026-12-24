import { type ModelChip, withCapabilityChip } from "@/features/dataset/modelOptionHelpers";
import type { TrainingQuickFix } from "@/features/training/TrainingTroubleshootingCard";
import type {
  BaseModelOption,
  OptionCapability,
  TrainingConfig,
  TrainingJob,
  TrainingPresetsResponse,
  TrainingProfilePreset,
} from "@/lib/api";

export const STEP_PRESETS = [500, 800, 1000, 1200, 1500, 2000] as const;

export const VIDEO_FRAME_PRESETS = [17, 33, 49, 81] as const;
export const VIDEO_FPS_PRESETS = [16, 24] as const;

export interface CustomModelArchOption {
  value: string;
  label: string;
  modality: "image" | "video";
}

export const KNOWN_CUSTOM_ARCHES: readonly CustomModelArchOption[] = [
  { value: "sdxl", label: "SDXL / Pony / Illustrious", modality: "image" },
  { value: "flux", label: "FLUX.1", modality: "image" },
  { value: "sd35", label: "Stable Diffusion 3.5", modality: "image" },
  { value: "sd15", label: "Stable Diffusion 1.5", modality: "image" },
  { value: "wan21", label: "Wan 2.1 Video", modality: "video" },
  { value: "ltx_video", label: "LTX-Video", modality: "video" },
  { value: "hunyuan_video", label: "HunyuanVideo", modality: "video" },
];

const KNOWN_ARCH_MODALITY = new Map<string, "image" | "video">([
  ...KNOWN_CUSTOM_ARCHES.map((a) => [a.value, a.modality] as const),
  ["ltx2", "video"],
  ["wan", "video"],
  ["qwen", "image"],
]);

export function defaultCustomArchForModality(modality: "image" | "video"): string {
  return modality === "video" ? "wan21" : "sdxl";
}

export function isKnownCustomArch(arch: string): boolean {
  return KNOWN_CUSTOM_ARCHES.some((a) => a.value === arch);
}

export function resolveCustomModelArch(
  rawArch: string | null | undefined,
  modality: "image" | "video",
): string {
  const trimmed = (rawArch ?? "").trim();
  if (!trimmed) return defaultCustomArchForModality(modality);
  const mappedModality = KNOWN_ARCH_MODALITY.get(trimmed.toLowerCase());
  if (mappedModality && mappedModality !== modality) {
    return defaultCustomArchForModality(modality);
  }
  return trimmed;
}

export function isIndexedModelCompatibleWithModality(
  architecture: string | null | undefined,
  modality: "image" | "video",
): boolean {
  const normalized = (architecture ?? "").trim().toLowerCase();
  if (!normalized || normalized === "unknown") return true;
  if (normalized === "vlm") return false;
  const knownModality = KNOWN_ARCH_MODALITY.get(normalized);
  return !knownModality || knownModality === modality;
}

export function normalizeIndexedArchToCustomArch(
  architecture: string | null | undefined,
  modality: "image" | "video",
): string | undefined {
  const normalized = (architecture ?? "").trim().toLowerCase();
  if (!normalized) return undefined;
  const candidate = normalized === "wan" ? "wan21" : normalized;
  const match = KNOWN_CUSTOM_ARCHES.find((a) => a.value === candidate);
  if (!match || match.modality !== modality) return undefined;
  return match.value;
}

export const DEFAULT_SAMPLE_PROMPTS = [
  "studio portrait photo, natural lighting, sharp focus",
  "candid outdoor photograph, golden hour, 85mm lens",
] as const;

export const DEFAULT_VIDEO_SAMPLE_PROMPTS = [
  "smooth cinematic tracking shot, natural motion, film lighting",
  "slow camera pan across a sunlit scene, detailed motion",
] as const;

export const OPTIMIZER_OPTIONS: ReadonlyArray<{
  value: NonNullable<TrainingConfig["optimizer"]>;
  label: string;
}> = [
  { value: "adamw8bit", label: "adamw8bit (Recommended)" },
  { value: "prodigy", label: "prodigy (Adaptive LR)" },
  { value: "adamw", label: "adamw" },
];

export const DTYPE_OPTIONS: ReadonlyArray<{
  value: NonNullable<TrainingConfig["dtype"]>;
  label: string;
}> = [
  { value: "bf16", label: "bfloat16" },
  { value: "fp16", label: "float16" },
];

export function formatBaseModelDisplayName(model: BaseModelOption): string {
  if (model.id === "flux-dev-fp8") return "FLUX.1-dev";
  if (model.id === "custom") return "Custom Model";
  return model.name;
}

export function buildBaseModelChips(
  model: BaseModelOption,
  cap?: OptionCapability,
  options?: { includeSize?: boolean },
): ModelChip[] {
  const chips: ModelChip[] = [];

  if (model.id === "flux-dev-fp8") {
    chips.push({ label: "FP8", tone: "sky" });
  } else if (model.id === "flux-schnell") {
    chips.push({ label: "Fast", tone: "emerald" });
  } else if (model.id === "custom") {
    chips.push({ label: "Local / HF", tone: "neutral" });
  }

  if (model.domain === "photorealism") {
    chips.push({ label: "Photo", tone: "emerald" });
  } else if (model.domain === "anime") {
    chips.push({ label: "Anime", tone: "primary" });
  } else if (model.domain === "video") {
    chips.push({ label: "Video", tone: "primary" });
  }

  if (model.id !== "custom") {
    chips.push({
      label: `${model.min_vram_gb}GB+`,
      tone: model.min_vram_gb <= 8 ? "emerald" : "sky",
    });
  }

  if (options?.includeSize && model.approx_size_gb > 0) {
    chips.push({ label: `~${model.approx_size_gb}GB`, tone: "neutral" });
  }

  if (model.gated) {
    chips.push({ label: "Gated", tone: "amber" });
  }

  return withCapabilityChip(chips, cap);
}

export const CHECKPOINT_COUNT_PRESETS = [1, 2, 3, 4, 6, 8] as const;

export const PREVIEW_MODE_OPTIONS: ReadonlyArray<{
  value: NonNullable<TrainingConfig["preview_mode"]>;
  label: string;
  description: string;
}> = [
  {
    value: "post_training",
    label: "Post-Training Comparison (Recommended 8–12 GB)",
    description:
      "Skips mid-training previews to save VRAM and time. Compare saved checkpoints afterwards with editable prompts.",
  },
  {
    value: "during",
    label: "During Training (16+ GB)",
    description:
      "Generates live previews at every checkpoint during training so you can spot issues early.",
  },
  {
    value: "off",
    label: "Disabled",
    description: "No automatic previews during training. You can still compare checkpoints later.",
  },
];

export function recommendCheckpointCount(imageCount: number | undefined, steps: number): number {
  if (steps <= 400) return 2;
  if (steps <= 600 || (imageCount !== undefined && imageCount > 0 && imageCount <= 15)) return 3;
  if (steps <= 1200) return 4;
  if (steps <= 1800) return 5;
  return 6;
}

export function computeCheckpointSchedule(
  steps: number,
  checkpointCount: number | null | undefined,
  fallbackSaveEvery = 250,
): { saveEvery: number; plannedSteps: number[] } {
  const total = Math.max(1, Math.trunc(steps));
  if (checkpointCount !== null && checkpointCount !== undefined && checkpointCount >= 1) {
    const count = Math.trunc(checkpointCount);
    if (count === 1) {
      return { saveEvery: total, plannedSteps: [total] };
    }
    const saveEvery = Math.max(10, Math.round(total / count));
    const plannedSteps: number[] = [];
    for (let s = saveEvery; s < total; s += saveEvery) {
      plannedSteps.push(s);
    }
    if (plannedSteps.length === 0 || plannedSteps[plannedSteps.length - 1] !== total) {
      plannedSteps.push(total);
    }
    return { saveEvery, plannedSteps };
  }
  const saveEvery = Math.max(10, Math.trunc(fallbackSaveEvery));
  const plannedSteps: number[] = [];
  for (let s = saveEvery; s < total; s += saveEvery) {
    plannedSteps.push(s);
  }
  if (plannedSteps.length === 0 || plannedSteps[plannedSteps.length - 1] !== total) {
    plannedSteps.push(total);
  }
  return { saveEvery, plannedSteps };
}

export function createInitialTrainingConfig(initialDatasetId?: string | null): TrainingConfig {
  return {
    dataset_id: initialDatasetId ?? "",
    name: "my-photo-lora-v1",
    base_model: "flux-dev",
    trigger_word: "",
    lora_rank: 16,
    lora_alpha: 16,
    steps: 1000,
    learning_rate: 0.0001,
    batch_size: 1,
    gradient_accumulation: 1,
    resolution: [512, 768, 1024],
    optimizer: "adamw8bit",
    dtype: "bf16",
    quantize: true,
    low_vram: true,
    gradient_checkpointing: true,
    cache_text_embeddings: true,
    preview_mode: "post_training",
    checkpoint_count: 4,
    sample_every: 250,
    save_every: 250,
    sample_prompts: [...DEFAULT_SAMPLE_PROMPTS],
    seed: 42,
    video_num_frames: 49,
    video_fps: 16,
    shrink_video_to_frames: true,
    video_cache_latents: true,
    sample_num_frames: 41,
    sample_fps: 16,
    dry_run: false,
  };
}

export function applyBaseModelSelection(
  prev: TrainingConfig,
  nextModel?: BaseModelOption,
  modelId?: TrainingConfig["base_model"],
  modality?: "image" | "video",
): TrainingConfig {
  const effectiveId = modelId ?? nextModel?.id ?? prev.base_model;
  const tpl = nextModel?.toolkit;
  const effectiveModality: "image" | "video" =
    nextModel?.modality === "video"
      ? "video"
      : nextModel?.modality === "image"
        ? "image"
        : (modality ?? "image");
  const isVideo = effectiveModality === "video";
  return {
    ...prev,
    base_model: effectiveId,
    steps: nextModel?.default_steps ?? prev.steps,
    learning_rate: nextModel?.default_lr ?? prev.learning_rate,
    resolution: nextModel?.default_resolution ?? prev.resolution,
    ...(isVideo && tpl
      ? {
          video_num_frames: tpl.default_num_frames ?? prev.video_num_frames ?? 49,
          video_fps: tpl.default_fps ?? prev.video_fps ?? 16,
          sample_num_frames: tpl.default_sample_num_frames ?? prev.sample_num_frames ?? 41,
          sample_fps: tpl.default_sample_fps ?? prev.sample_fps ?? 16,
        }
      : {}),
    custom_model_path: effectiveId === "custom" ? prev.custom_model_path : undefined,
    custom_model_arch:
      effectiveId === "custom"
        ? resolveCustomModelArch(prev.custom_model_arch, effectiveModality)
        : undefined,
  };
}

export function buildDefaultPromptsText(
  triggerWord: string,
  modelDefaultPrompts?: readonly string[] | null,
): string {
  const tw = triggerWord.trim();
  const basePrompts =
    modelDefaultPrompts && modelDefaultPrompts.length > 0
      ? modelDefaultPrompts
      : DEFAULT_SAMPLE_PROMPTS;
  return basePrompts.map((p) => (tw ? `${tw}, ${p}` : p)).join("\n");
}

export function recommendStepsForDataset(
  imageCount: number | undefined,
  modelDefault: number,
): number {
  if (!imageCount || imageCount <= 0) return modelDefault;
  // Rule of thumb for photo LoRA: ~40 steps per image, rounded to nearest 100, clamped [400, 3000]
  const raw = Math.round((imageCount * 40) / 100) * 100;
  return Math.max(400, Math.min(3000, raw));
}

export function statusDotClass(status: TrainingJob["status"]): string {
  switch (status) {
    case "running":
    case "exporting":
      return "bg-sky-400";
    case "completed":
      return "bg-emerald-400";
    case "failed":
      return "bg-rose-400";
    default:
      return "bg-zinc-400";
  }
}

export function applyProfileToConfig(
  prev: TrainingConfig,
  profile: TrainingProfilePreset,
  modality: "image" | "video" = "image",
): TrainingConfig {
  if (modality === "video") {
    return {
      ...prev,
      lora_rank: profile.lora_rank,
      lora_alpha: profile.lora_alpha,
      batch_size: profile.batch_size,
      gradient_accumulation: profile.gradient_accumulation,
      optimizer: profile.optimizer as TrainingConfig["optimizer"],
      dtype: profile.dtype as TrainingConfig["dtype"],
      quantize: profile.quantize,
      low_vram: profile.low_vram,
      gradient_checkpointing: profile.gradient_checkpointing,
      cache_text_embeddings: profile.cache_text_embeddings,
      preview_mode: profile.preview_mode ?? prev.preview_mode ?? "post_training",
    };
  }
  return {
    ...prev,
    base_model: profile.base_model as TrainingConfig["base_model"],
    lora_rank: profile.lora_rank,
    lora_alpha: profile.lora_alpha,
    steps: profile.steps,
    batch_size: profile.batch_size,
    gradient_accumulation: profile.gradient_accumulation,
    resolution: profile.resolution,
    optimizer: profile.optimizer as TrainingConfig["optimizer"],
    dtype: profile.dtype as TrainingConfig["dtype"],
    quantize: profile.quantize,
    low_vram: profile.low_vram,
    gradient_checkpointing: profile.gradient_checkpointing,
    cache_text_embeddings: profile.cache_text_embeddings,
    preview_mode: profile.preview_mode ?? prev.preview_mode ?? "post_training",
  };
}

export function buildFinalTrainingConfig(
  effectiveConfig: TrainingConfig,
  promptsText: string,
): TrainingConfig {
  const schedule = computeCheckpointSchedule(
    effectiveConfig.steps ?? 1000,
    effectiveConfig.checkpoint_count,
    effectiveConfig.save_every ?? 250,
  );
  return {
    ...effectiveConfig,
    ...(effectiveConfig.checkpoint_count
      ? { save_every: schedule.saveEvery, sample_every: schedule.saveEvery }
      : {}),
    sample_prompts: promptsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export function buildQuickFixResult(
  sourceJob: TrainingJob,
  fix: Exclude<TrainingQuickFix, "repair_engine">,
  presetsData: TrainingPresetsResponse | null,
): { config: TrainingConfig; presetId?: string | null; message: string } {
  if (fix === "switch_sdxl") {
    const sdxlMeta = (presetsData?.models ?? []).find((m) => m.id === "sdxl");
    return {
      config: {
        ...sourceJob.config,
        base_model: "sdxl",
        resolution: [512, 768],
        steps: sdxlMeta?.default_steps ?? sourceJob.config.steps,
      },
      message: "Switched base model to SDXL 1.0 Base for lower RAM/VRAM usage",
    };
  }
  const lowPreset = presetsData?.presets.find((p) => p.id === "8gb");
  return {
    presetId: lowPreset?.id ?? null,
    config: {
      ...sourceJob.config,
      ...(lowPreset?.overrides ?? {
        lora_rank: 8,
        lora_alpha: 8,
        batch_size: 1,
        gradient_accumulation: 1,
        resolution: [512],
        quantize: true,
        low_vram: true,
        gradient_checkpointing: true,
      }),
    },
    message: "Applied 8 GB Ultra-Low VRAM preset to configuration",
  };
}

export function isActiveTrainingJob(job: Pick<TrainingJob, "status">): boolean {
  return job.status === "pending" || job.status === "exporting" || job.status === "running";
}

export function findActiveProjectJob(
  jobs: readonly TrainingJob[],
  projectId: string,
): TrainingJob | null {
  return jobs.find((j) => j.dataset_id === projectId && isActiveTrainingJob(j)) ?? null;
}
