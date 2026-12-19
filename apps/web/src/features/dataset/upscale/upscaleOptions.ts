import type { ModelChip } from "@/features/dataset/modelOptionHelpers";
import type { UpscaleStartRequest } from "@/lib/api";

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
