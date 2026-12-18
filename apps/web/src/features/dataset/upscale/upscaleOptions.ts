import type { UpscaleStartRequest } from "@/lib/api";

export type UpscaleModelGroup = "photo" | "anime" | "transformer" | "offline";

export interface UpscaleModelOption {
  value: NonNullable<UpscaleStartRequest["model"]>;
  label: string;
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
    label: "4xNomos8kSC (AI · Natural Skin & Grain)",
    group: "photo",
    description:
      "Preserves natural skin texture, film grain, and fabric without over-sharpening — ideal for photo LoRAs.",
  },
  {
    value: "lsdir_x4",
    label: "4xLSDIR Compact (AI · Fast Natural Photo)",
    group: "photo",
    description: "Lightweight 4× natural photo upscaler that runs smoothly on 4–6 GB GPUs.",
  },
  {
    value: "realesrgan_x2",
    label: "Real-ESRGAN 2× (AI · Classic Natural)",
    group: "photo",
    description: "Fast 2× restoration for mildly soft photos.",
  },
  {
    value: "realesrgan_x4",
    label: "Real-ESRGAN 4× (AI · Heavy Upscale)",
    group: "photo",
    description: "Classic 4× general-purpose photo restoration.",
  },
  {
    value: "ultrasharp_x4",
    label: "4x-UltraSharp (AI · Crisp Details)",
    group: "photo",
    description: "High-sharpness detail enhancement for textures and edges.",
  },
  {
    value: "animesharp_x4",
    label: "4x-AnimeSharp (AI · Crisp Line Art)",
    group: "anime",
    description: "Keeps anime and illustration line-art sharp without plastic artifacts.",
  },
  {
    value: "realesrgan_anime_x4",
    label: "Real-ESRGAN Anime 6B (AI · Fast Anime)",
    group: "anime",
    description: "Ultra-lightweight 6-block model tuned for anime/2D artwork on ≥4 GB GPUs.",
  },
  {
    value: "nomos8k_dat_x4",
    label: "4xNomos8kDAT (AI · DAT Transformer)",
    group: "transformer",
    description:
      "Dual Aggregation Transformer for heavily compressed or degraded photos (≥8 GB VRAM).",
  },
  {
    value: "nomos8k_hat_x4",
    label: "4xNomos8kHAT-L (AI · HAT Transformer)",
    group: "transformer",
    description:
      "Hybrid Attention Transformer Large for maximum recovery of low-quality sources (≥8 GB VRAM).",
  },
  {
    value: "lanczos",
    label: "Fast Lanczos + Sharpen (Offline · No GPU)",
    group: "offline",
    description: "Instant CPU resize with mild unsharp mask.",
  },
];
