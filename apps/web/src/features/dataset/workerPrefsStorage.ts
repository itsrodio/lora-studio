import type {
  AutoCropStartRequest,
  AutotagStartRequest,
  QualitySpeedTier,
  UpscaleStartRequest,
} from "@/lib/api";
import { readStoredString, writeStoredString } from "@/lib/ui-state";
import type { AutoCropTaskPresetId } from "./autocrop/autocropOptions";
import type { AutotagTaskPresetId } from "./autotag/autotagOptions";
import type { UpscaleTaskPresetId } from "./upscale/upscaleOptions";

export interface UpscaleDatasetPrefs {
  qualityTier?: QualitySpeedTier;
  activePresetId?: UpscaleTaskPresetId | null;
  manualModel?: NonNullable<UpscaleStartRequest["model"]> | null;
  manualScale?: number | null;
  customMinShortSide?: number | null;
}

export interface AutoCropDatasetPrefs {
  qualityTier?: QualitySpeedTier;
  activePresetId?: AutoCropTaskPresetId | null;
  manualModel?: NonNullable<AutoCropStartRequest["model"]> | null;
  aspect?: NonNullable<AutoCropStartRequest["aspect"]>;
  framingPreset?: NonNullable<AutoCropStartRequest["framing_preset"]>;
  subjectPrompt?: string;
  padding?: number;
  overwriteExisting?: boolean;
}

export interface AutotagDatasetPrefs {
  qualityTier?: QualitySpeedTier;
  activePresetId?: AutotagTaskPresetId | null;
  manualModel?: AutotagStartRequest["model"] | null;
  manualQuant?: AutotagStartRequest["quantization"] | null;
  promptStyle?: AutotagStartRequest["prompt_style"];
  cleanVlmFiller?: boolean;
  ignoreTraits?: string;
  customPrompt?: string;
  overwriteExisting?: boolean;
  wd14GeneralThreshold?: number;
  wd14CharacterThreshold?: number;
  wd14ReplaceUnderscores?: boolean;
  wd14IncludeCharacterTags?: boolean;
  wd14IncludeRatingTags?: boolean;
}

export interface DatasetWorkerPrefs {
  upscale?: UpscaleDatasetPrefs;
  autocrop?: AutoCropDatasetPrefs;
  autotag?: AutotagDatasetPrefs;
}

const STORAGE_PREFIX = "lora-studio:dataset-worker-prefs:";

const QUALITY_TIERS: readonly QualitySpeedTier[] = ["fast", "balanced", "quality"];
const UPSCALE_PRESET_IDS: readonly UpscaleTaskPresetId[] = [
  "natural_photo",
  "vintage_degraded",
  "crisp_detail",
  "anime_art",
  "preserve_grain",
];
const UPSCALE_MODELS: readonly NonNullable<UpscaleStartRequest["model"]>[] = [
  "realesrgan_x2",
  "realesrgan_x4",
  "ultrasharp_x4",
  "nomos8k_sc_x4",
  "lsdir_x4",
  "animesharp_x4",
  "realesrgan_anime_x4",
  "nomos8k_dat_x4",
  "nomos8k_hat_x4",
  "lanczos",
];
const AUTOCROP_PRESET_IDS: readonly AutoCropTaskPresetId[] = [
  "portrait_photo",
  "full_body",
  "anime_character",
  "product_object",
  "wide_scene",
];
const AUTOCROP_MODELS: readonly NonNullable<AutoCropStartRequest["model"]>[] = [
  "florence2",
  "yolo_face",
  "yolo_person",
  "yolo_anime_face",
  "yolo_anime_person",
  "heuristic",
];
const AUTOCROP_ASPECTS: readonly NonNullable<AutoCropStartRequest["aspect"]>[] = [
  "auto_bucket",
  "1:1",
  "4:5",
  "5:4",
  "3:4",
  "4:3",
  "2:3",
  "3:2",
  "9:16",
  "16:9",
];
const AUTOCROP_FRAMINGS: readonly NonNullable<AutoCropStartRequest["framing_preset"]>[] = [
  "auto",
  "headshot",
  "upper_body",
  "full_body",
];
const AUTOTAG_PRESET_IDS: readonly AutotagTaskPresetId[] = [
  "portrait",
  "object",
  "style",
  "camera_filter",
  "anime_booru",
];
const AUTOTAG_MODELS: readonly NonNullable<AutotagStartRequest["model"]>[] = [
  "florence2",
  "qwen25vl3b",
  "qwen25vl",
  "joycaption",
  "joycaption_beta1",
  "wd14_swinv2",
  "wd14_eva02",
  "heuristic",
];
const AUTOTAG_QUANTS: readonly NonNullable<AutotagStartRequest["quantization"]>[] = [
  "4bit",
  "bf16",
  "fp16",
  "none",
];
const AUTOTAG_STYLES: readonly NonNullable<AutotagStartRequest["prompt_style"]>[] = [
  "detailed",
  "booru_tags",
  "concise",
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asOneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function asNullableOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null | undefined {
  if (value === null) return null;
  return asOneOf(value, allowed);
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function sanitizeUpscalePrefs(raw: unknown): UpscaleDatasetPrefs | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const manualScale =
    raw.manualScale === null
      ? null
      : typeof raw.manualScale === "number" && [2, 3, 4].includes(raw.manualScale)
        ? raw.manualScale
        : undefined;
  const customMinShortSide =
    raw.customMinShortSide === null
      ? null
      : typeof raw.customMinShortSide === "number" &&
          Number.isFinite(raw.customMinShortSide) &&
          raw.customMinShortSide >= 256 &&
          raw.customMinShortSide <= 2048
        ? raw.customMinShortSide
        : undefined;
  return {
    qualityTier: asOneOf(raw.qualityTier, QUALITY_TIERS),
    activePresetId: asNullableOneOf(raw.activePresetId, UPSCALE_PRESET_IDS),
    manualModel: asNullableOneOf(raw.manualModel, UPSCALE_MODELS),
    manualScale,
    customMinShortSide,
  };
}

function sanitizeAutoCropPrefs(raw: unknown): AutoCropDatasetPrefs | undefined {
  if (!isPlainRecord(raw)) return undefined;
  return {
    qualityTier: asOneOf(raw.qualityTier, QUALITY_TIERS),
    activePresetId: asNullableOneOf(raw.activePresetId, AUTOCROP_PRESET_IDS),
    manualModel: asNullableOneOf(raw.manualModel, AUTOCROP_MODELS),
    aspect: asOneOf(raw.aspect, AUTOCROP_ASPECTS),
    framingPreset: asOneOf(raw.framingPreset, AUTOCROP_FRAMINGS),
    subjectPrompt: asString(raw.subjectPrompt),
    padding: asFiniteNumber(raw.padding),
    overwriteExisting: asBoolean(raw.overwriteExisting),
  };
}

function sanitizeAutotagPrefs(raw: unknown): AutotagDatasetPrefs | undefined {
  if (!isPlainRecord(raw)) return undefined;
  return {
    qualityTier: asOneOf(raw.qualityTier, QUALITY_TIERS),
    activePresetId: asNullableOneOf(raw.activePresetId, AUTOTAG_PRESET_IDS),
    manualModel: asNullableOneOf(raw.manualModel, AUTOTAG_MODELS),
    manualQuant: asNullableOneOf(raw.manualQuant, AUTOTAG_QUANTS),
    promptStyle: asOneOf(raw.promptStyle, AUTOTAG_STYLES),
    cleanVlmFiller: asBoolean(raw.cleanVlmFiller),
    ignoreTraits: asString(raw.ignoreTraits),
    customPrompt: asString(raw.customPrompt),
    overwriteExisting: asBoolean(raw.overwriteExisting),
    wd14GeneralThreshold: asFiniteNumber(raw.wd14GeneralThreshold),
    wd14CharacterThreshold: asFiniteNumber(raw.wd14CharacterThreshold),
    wd14ReplaceUnderscores: asBoolean(raw.wd14ReplaceUnderscores),
    wd14IncludeCharacterTags: asBoolean(raw.wd14IncludeCharacterTags),
    wd14IncludeRatingTags: asBoolean(raw.wd14IncludeRatingTags),
  };
}

export function readDatasetWorkerPrefs(datasetId: string): DatasetWorkerPrefs {
  const raw = readStoredString(`${STORAGE_PREFIX}${datasetId}`);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    return {
      upscale: sanitizeUpscalePrefs(parsed.upscale),
      autocrop: sanitizeAutoCropPrefs(parsed.autocrop),
      autotag: sanitizeAutotagPrefs(parsed.autotag),
    };
  } catch {
    return {};
  }
}

export function writeDatasetWorkerPrefs(
  datasetId: string,
  patch: Partial<DatasetWorkerPrefs>,
): void {
  const current = readDatasetWorkerPrefs(datasetId);
  const next: DatasetWorkerPrefs = {
    upscale: patch.upscale !== undefined ? patch.upscale : current.upscale,
    autocrop: patch.autocrop !== undefined ? patch.autocrop : current.autocrop,
    autotag: patch.autotag !== undefined ? patch.autotag : current.autotag,
  };
  writeStoredString(`${STORAGE_PREFIX}${datasetId}`, JSON.stringify(next));
}
