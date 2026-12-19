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
  scale: number;
}

export const UPSCALE_TASK_PRESETS: readonly UpscaleTaskPreset[] = [
  {
    id: "natural_photo",
    label: "Natural Photo",
    icon: Camera,
    preferredModels: ["nomos8k_sc_x4", "lsdir_x4", "realesrgan_x2"],
    scale: 2,
    hint: "Preserves natural skin texture & subtle grain (2×)",
  },
  {
    id: "vintage_degraded",
    label: "Old / Compressed",
    icon: Wand2,
    preferredModels: ["nomos8k_dat_x4", "nomos8k_hat_x4", "realesrgan_x4", "nomos8k_sc_x4"],
    scale: 4,
    hint: "Heavy artifact & JPEG recovery for degraded sources (4×)",
  },
  {
    id: "crisp_detail",
    label: "Sharp Textures",
    icon: Sparkles,
    preferredModels: ["ultrasharp_x4", "realesrgan_x4", "nomos8k_sc_x4"],
    scale: 2,
    hint: "Crisp edge & surface detail for products and architecture (2×)",
  },
  {
    id: "anime_art",
    label: "Anime / 2D Art",
    icon: Palette,
    preferredModels: ["animesharp_x4", "realesrgan_anime_x4"],
    scale: 2,
    hint: "Clean line-art recovery without plastic smoothing (2×)",
  },
  {
    id: "preserve_grain",
    label: "Keep Grain / Offline",
    icon: Zap,
    preferredModels: ["lanczos"],
    scale: 2,
    hint: "Offline Lanczos resize — keeps authentic film grain & camera artifacts intact",
  },
];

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
  const matchingLowResCount =
    items.length === 0
      ? fallbackLowResCount
      : effectiveMinShortSide === defaultThreshold
        ? scopeItems.filter((it) => it.is_low_res).length
        : scopeItems.filter(
            (it) => Math.min(it.effective_width, it.effective_height) < effectiveMinShortSide,
          ).length;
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
    noMatchingTargets,
    emptyMessage,
    canUpscaleAll,
  };
}
