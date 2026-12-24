import { Camera, Palette, Sparkles, Wand2, Zap } from "lucide-react";
import type { ModelChip } from "@/features/dataset/modelOptionHelpers";
import { filterWorkerScopeItems } from "@/features/dataset/workerScopeHelpers";
import type { WorkerTaskPresetItem } from "@/features/dataset/WorkerTaskPresets";
import type { DatasetItem, UpscaleStartRequest } from "@/lib/api";

export type UpscaleModelGroup = "photo" | "anime" | "transformer" | "offline";

export interface UpscaleModelOption {
  value: NonNullable<UpscaleStartRequest["model"]>;
  name: string;
  label: string;
  chips: ModelChip[];
  group: UpscaleModelGroup;
  description: string;
}

export const UPSCALE_GROUP_ORDER: readonly UpscaleModelGroup[] = [
  "photo",
  "anime",
  "transformer",
  "offline",
];

export const UPSCALE_GROUP_LABELS: Record<UpscaleModelGroup, string> = {
  photo: "Photorealism & Natural Texture",
  anime: "Anime & Illustration",
  transformer: "Heavy Restoration (HAT / DAT)",
  offline: "Offline Fallback",
};

export const UPSCALE_MODELS: UpscaleModelOption[] = [
  {
    value: "nomos8k_sc_x4",
    name: "4xNomos8kSC",
    label: "4xNomos8kSC (AI · Natural Skin & Grain)",
    chips: [
      { label: "Natural Skin", tone: "emerald" },
      { label: "Best Photo", tone: "primary" },
    ],
    group: "photo",
    description:
      "Preserves natural skin texture, film grain, and fabric without over-sharpening — ideal for photo LoRAs.",
  },
  {
    value: "lsdir_x4",
    name: "4xLSDIR Compact",
    label: "4xLSDIR Compact (AI · Fast Natural Photo)",
    chips: [
      { label: "Fast", tone: "emerald" },
      { label: "4–6GB", tone: "sky" },
    ],
    group: "photo",
    description: "Lightweight 4× natural photo upscaler that runs smoothly on 4–6 GB GPUs.",
  },
  {
    value: "realesrgan_x2",
    name: "Real-ESRGAN 2×",
    label: "Real-ESRGAN 2× (AI · Classic Natural)",
    chips: [
      { label: "2× Mild", tone: "sky" },
      { label: "Fast", tone: "emerald" },
    ],
    group: "photo",
    description: "Fast 2× restoration for mildly soft photos.",
  },
  {
    value: "realesrgan_x4",
    name: "Real-ESRGAN 4×",
    label: "Real-ESRGAN 4× (AI · Heavy Upscale)",
    chips: [{ label: "4× General", tone: "sky" }],
    group: "photo",
    description: "Classic 4× general-purpose photo restoration.",
  },
  {
    value: "ultrasharp_x4",
    name: "4x-UltraSharp",
    label: "4x-UltraSharp (AI · Crisp Details)",
    chips: [
      { label: "Crisp Edges", tone: "amber" },
      { label: "Textures", tone: "neutral" },
    ],
    group: "photo",
    description: "High-sharpness detail enhancement for textures and edges.",
  },
  {
    value: "animesharp_x4",
    name: "4x-AnimeSharp",
    label: "4x-AnimeSharp (AI · Crisp Line Art)",
    chips: [
      { label: "Anime", tone: "amber" },
      { label: "Sharp Lines", tone: "primary" },
    ],
    group: "anime",
    description: "Keeps anime and illustration line-art sharp without plastic artifacts.",
  },
  {
    value: "realesrgan_anime_x4",
    name: "Real-ESRGAN Anime 6B",
    label: "Real-ESRGAN Anime 6B (AI · Fast Anime)",
    chips: [
      { label: "Anime", tone: "amber" },
      { label: "Fast 4GB", tone: "emerald" },
    ],
    group: "anime",
    description: "Ultra-lightweight 6-block model tuned for anime/2D artwork on ≥4 GB GPUs.",
  },
  {
    value: "nomos8k_dat_x4",
    name: "4xNomos8kDAT",
    label: "4xNomos8kDAT (AI · DAT Transformer)",
    chips: [
      { label: "Degraded / JPEG", tone: "amber" },
      { label: "8GB+", tone: "sky" },
    ],
    group: "transformer",
    description:
      "Dual Aggregation Transformer for heavily compressed or degraded photos (≥8 GB VRAM).",
  },
  {
    value: "nomos8k_hat_x4",
    name: "4xNomos8kHAT-L",
    label: "4xNomos8kHAT-L (AI · HAT Transformer)",
    chips: [
      { label: "Max Recovery", tone: "primary" },
      { label: "Heavy 8GB+", tone: "amber" },
    ],
    group: "transformer",
    description:
      "Hybrid Attention Transformer Large for maximum recovery of low-quality sources (≥8 GB VRAM).",
  },
  {
    value: "lanczos",
    name: "Lanczos + Sharpen",
    label: "Fast Lanczos + Sharpen (Offline · No GPU)",
    chips: [
      { label: "Offline", tone: "neutral" },
      { label: "Keeps Grain", tone: "emerald" },
    ],
    group: "offline",
    description: "Instant CPU resize with mild unsharp mask.",
  },
];

export type UpscaleTaskPresetId =
  | "natural_photo"
  | "vintage_degraded"
  | "crisp_detail"
  | "anime_art"
  | "preserve_grain";

export interface UpscaleTaskPreset extends WorkerTaskPresetItem<UpscaleTaskPresetId> {
  preferredModels: readonly NonNullable<UpscaleStartRequest["model"]>[];
}

export const UPSCALE_TASK_PRESETS: readonly UpscaleTaskPreset[] = [
  {
    id: "natural_photo",
    label: "Natural Photo",
    icon: Camera,
    preferredModels: ["nomos8k_sc_x4", "lsdir_x4", "realesrgan_x2"],
    hint: "Preserves natural skin texture & subtle grain",
  },
  {
    id: "vintage_degraded",
    label: "Old / Compressed",
    icon: Wand2,
    preferredModels: ["nomos8k_dat_x4", "nomos8k_hat_x4", "realesrgan_x4", "nomos8k_sc_x4"],
    hint: "Heavy artifact & JPEG recovery for degraded sources",
  },
  {
    id: "crisp_detail",
    label: "Sharp Textures",
    icon: Sparkles,
    preferredModels: ["ultrasharp_x4", "realesrgan_x4", "nomos8k_sc_x4"],
    hint: "Crisp edge & surface detail for products and architecture",
  },
  {
    id: "anime_art",
    label: "Anime / 2D Art",
    icon: Palette,
    preferredModels: ["animesharp_x4", "realesrgan_anime_x4"],
    hint: "Clean line-art recovery without plastic smoothing",
  },
  {
    id: "preserve_grain",
    label: "Keep Grain / Offline",
    icon: Zap,
    preferredModels: ["lanczos"],
    hint: "Offline Lanczos resize — keeps authentic film grain & camera artifacts intact",
  },
];

const BUCKET_DIM_RE = /\((\d+)[×x](\d+)\)/;

function resolveItemHealthThreshold(
  item: DatasetItem,
  threshold: number,
  defaultThreshold: number,
): number {
  if (threshold > defaultThreshold) return threshold;
  const match = BUCKET_DIM_RE.exec(item.bucket_label);
  if (!match) return threshold;
  const bw = Number(match[1]);
  const bh = Number(match[2]);
  if (!Number.isFinite(bw) || !Number.isFinite(bh)) return threshold;
  return Math.min(threshold, bw, bh);
}

export function pickPresetCompareModels(
  preset: UpscaleTaskPreset,
  visibleModels: ReadonlyArray<{ value: UpscaleModelOption["value"] }>,
  maxCount = 3,
): UpscaleModelOption["value"][] {
  const limit = Math.max(1, Math.min(4, maxCount));
  const picked: UpscaleModelOption["value"][] = [];
  for (const candidate of preset.preferredModels) {
    if (picked.includes(candidate)) continue;
    if (visibleModels.some((opt) => opt.value === candidate)) {
      picked.push(candidate);
      if (picked.length >= limit) break;
    }
  }
  if (picked.length === 0 && visibleModels.length > 0) {
    picked.push(visibleModels[0].value);
  }
  return picked;
}

export interface ItemUpscaleHealthEvaluation {
  outWidth: number;
  outHeight: number;
  effectiveOutShortSide: number;
  neededThreshold: number;
  recommendedScale: 2 | 3 | 4;
  passesHealthCheck: boolean;
}

export function evaluateItemUpscaleHealth(
  item: DatasetItem,
  scale: number,
  threshold: number,
  defaultThreshold: number,
): ItemUpscaleHealthEvaluation {
  const effectiveThreshold =
    Number.isFinite(threshold) && threshold > 0 ? threshold : defaultThreshold;
  const neededThreshold = resolveItemHealthThreshold(item, effectiveThreshold, defaultThreshold);
  const recommendedScale = computeRecommendedUpscaleScale(
    [item],
    effectiveThreshold,
    defaultThreshold,
  );
  const outWidth = item.width * scale;
  const outHeight = item.height * scale;
  const effectiveOutShortSide = Math.min(item.effective_width, item.effective_height) * scale;
  return {
    outWidth,
    outHeight,
    effectiveOutShortSide,
    neededThreshold,
    recommendedScale,
    passesHealthCheck: effectiveOutShortSide >= neededThreshold,
  };
}

export function computeRecommendedUpscaleScale(
  targetItems: DatasetItem[],
  threshold: number,
  defaultThreshold: number,
): 2 | 3 | 4 {
  if (targetItems.length === 0) return 2;
  let maxRequired = 2;
  for (const it of targetItems) {
    const shortSide = Math.max(1, Math.min(it.effective_width, it.effective_height));
    const needed = resolveItemHealthThreshold(it, threshold, defaultThreshold);
    const reqScale = Math.ceil(needed / shortSide);
    if (reqScale > maxRequired) {
      maxRequired = reqScale;
    }
  }
  return maxRequired <= 2 ? 2 : maxRequired === 3 ? 3 : 4;
}

export function computeUpscaleTargets({
  items,
  onlySelected,
  selectedIds,
  onlyLowRes,
  minShortSide,
  defaultThreshold,
  fallbackLowResCount,
}: {
  items: DatasetItem[];
  onlySelected: boolean;
  selectedIds: string[];
  onlyLowRes: boolean;
  minShortSide: number;
  defaultThreshold: number;
  fallbackLowResCount: number;
}) {
  const scopeItems = filterWorkerScopeItems(items, onlySelected, selectedIds);
  const effectiveMinShortSide =
    Number.isFinite(minShortSide) && minShortSide > 0 ? minShortSide : defaultThreshold;
  const lowResItems =
    items.length === 0
      ? []
      : effectiveMinShortSide === defaultThreshold
        ? scopeItems.filter((it) => it.is_low_res)
        : scopeItems.filter(
            (it) => Math.min(it.effective_width, it.effective_height) < effectiveMinShortSide,
          );
  const matchingLowResCount = items.length === 0 ? fallbackLowResCount : lowResItems.length;
  const targetItems = onlyLowRes ? lowResItems : scopeItems;
  const recommendedScale = computeRecommendedUpscaleScale(
    targetItems,
    effectiveMinShortSide,
    defaultThreshold,
  );
  const targetCount = onlyLowRes ? matchingLowResCount : scopeItems.length;
  const noMatchingTargets = items.length > 0 && targetCount === 0;
  const emptyMessage =
    scopeItems.length === 0
      ? "No active (non-excluded) images in the current selection."
      : `All ${scopeItems.length} ${onlySelected ? "selected" : "active"} image(s) are already at least ${effectiveMinShortSide}px. Uncheck "Only images below ${effectiveMinShortSide}px" or raise the threshold to upscale them.`;
  const canUpscaleAll = scopeItems.length > 0 && onlyLowRes;
  return {
    scopeItems,
    effectiveMinShortSide,
    matchingLowResCount,
    targetCount,
    recommendedScale,
    noMatchingTargets,
    emptyMessage,
    canUpscaleAll,
  };
}
