import { Box, Camera, Palette, Tags, User } from "lucide-react";
import type { ModelChip } from "@/features/dataset/modelOptionHelpers";
import type { WorkerTaskPresetItem } from "@/features/dataset/WorkerTaskPresets";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
} from "@/hooks/useHardwareCapabilities";
import type {
  AutotagStartRequest,
  HardwareCapabilitiesResponse,
  QualitySpeedTier,
} from "@/lib/api";

export type AutotagModelGroup = "vlm" | "booru" | "offline";

export interface AutotagModelOption {
  value: NonNullable<AutotagStartRequest["model"]>;
  name: string;
  label: string;
  chips: ModelChip[];
  group: AutotagModelGroup;
}

export const AUTOTAG_GROUP_LABELS: Record<AutotagModelGroup, string> = {
  vlm: "Vision-Language Models",
  booru: "Danbooru Taggers (SDXL / Pony / Illustrious)",
  offline: "Offline Fallback",
};

export const MODEL_OPTIONS: AutotagModelOption[] = [
  {
    value: "qwen25vl3b",
    name: "Qwen2.5-VL-3B",
    label: "Qwen2.5-VL-3B (4-bit · Fast 8GB)",
    chips: [
      { label: "4-bit", tone: "sky" },
      { label: "Fast 8GB", tone: "emerald" },
    ],
    group: "vlm",
  },
  {
    value: "qwen25vl",
    name: "Qwen2.5-VL-7B",
    label: "Qwen2.5-VL-7B (4-bit · Best)",
    chips: [
      { label: "4-bit", tone: "sky" },
      { label: "Best", tone: "primary" },
    ],
    group: "vlm",
  },
  {
    value: "florence2",
    name: "Florence-2",
    label: "Florence-2 (Ultra-Fast · Low VRAM)",
    chips: [
      { label: "Ultra-Fast", tone: "emerald" },
      { label: "Low VRAM", tone: "neutral" },
    ],
    group: "vlm",
  },
  {
    value: "joycaption_beta1",
    name: "JoyCaption Beta One",
    label: "JoyCaption Beta One (Uncensored · Latest)",
    chips: [
      { label: "Uncensored", tone: "amber" },
      { label: "Latest", tone: "primary" },
    ],
    group: "vlm",
  },
  {
    value: "joycaption",
    name: "JoyCaption Alpha Two",
    label: "JoyCaption Alpha Two (Legacy)",
    chips: [{ label: "Legacy", tone: "neutral" }],
    group: "vlm",
  },
  {
    value: "wd14_swinv2",
    name: "WD14 SwinV2 v3",
    label: "WD14 SwinV2 v3 (Fast · Danbooru)",
    chips: [
      { label: "Fast", tone: "emerald" },
      { label: "Danbooru", tone: "sky" },
    ],
    group: "booru",
  },
  {
    value: "wd14_eva02",
    name: "WD14 EVA02-Large v3",
    label: "WD14 EVA02-Large v3 (Best · Danbooru)",
    chips: [
      { label: "Best", tone: "primary" },
      { label: "Danbooru", tone: "sky" },
    ],
    group: "booru",
  },
  {
    value: "heuristic",
    name: "Local Heuristic",
    label: "Local Heuristic (Fallback · No AI)",
    chips: [{ label: "Offline", tone: "neutral" }],
    group: "offline",
  },
];

export type AutotagTaskPresetId = "portrait" | "object" | "style" | "camera_filter" | "anime_booru";

export interface AutotagTaskPreset extends WorkerTaskPresetItem<AutotagTaskPresetId> {
  mode: "vlm" | "booru";
  promptStyle: NonNullable<AutotagStartRequest["prompt_style"]>;
  customPrompt: string;
  preferredModels: readonly NonNullable<AutotagStartRequest["model"]>[];
}

export const AUTOTAG_TASK_PRESETS: readonly AutotagTaskPreset[] = [
  {
    id: "portrait",
    label: "Portrait / Character",
    icon: User,
    mode: "vlm",
    promptStyle: "detailed",
    preferredModels: ["qwen25vl", "qwen25vl3b", "joycaption_beta1"],
    customPrompt:
      "Describe the subject's pose, facial expression, hairstyle, clothing, accessories, background, lighting, and camera framing objectively for LoRA training. Avoid naming the person or using introductory filler phrases.",
    hint: "Focuses on pose, outfit, lighting & framing while keeping identity in the trigger word.",
  },
  {
    id: "object",
    label: "Product / Object",
    icon: Box,
    mode: "vlm",
    promptStyle: "detailed",
    preferredModels: ["qwen25vl", "qwen25vl3b", "joycaption_beta1"],
    customPrompt:
      "Describe the main object or product in detail: shape, material, surface texture, color, angle, placement, background, and lighting. Keep descriptions objective and concise for LoRA training.",
    hint: "Emphasizes material, shape, angle, and studio context for object LoRAs.",
  },
  {
    id: "style",
    label: "Art Style",
    icon: Palette,
    mode: "vlm",
    promptStyle: "detailed",
    preferredModels: ["qwen25vl", "qwen25vl3b", "joycaption_beta1"],
    customPrompt:
      "Describe only the content of the scene: subjects, objects, poses, setting, colors, and composition. Do NOT mention art style, medium, brushwork, rendering technique, or aesthetic so the LoRA learns the style itself.",
    hint: "Describes scene content only — omits medium/style words so the LoRA absorbs the style.",
  },
  {
    id: "camera_filter",
    label: "Retro / Camera Look",
    icon: Camera,
    mode: "vlm",
    promptStyle: "detailed",
    preferredModels: ["qwen25vl", "qwen25vl3b", "joycaption_beta1"],
    customPrompt:
      "Describe only the subjects, actions, clothing, environment, and composition objectively. Do NOT mention camera type, film grain, noise, blur, compression artifacts, lens distortion, vignette, color cast, or vintage/low-fi quality so the LoRA learns the camera aesthetic.",
    hint: "Omits film grain, blur, noise & camera artifacts to train vintage or bad-camera filter LoRAs.",
  },
  {
    id: "anime_booru",
    label: "Anime / Danbooru",
    icon: Tags,
    mode: "booru",
    promptStyle: "booru_tags",
    preferredModels: ["wd14_eva02", "wd14_swinv2"],
    customPrompt: "",
    hint: "Switches to WD14 Danbooru tagger for SDXL, Pony & Illustrious workflows.",
  },
];

export function isWd14Model(model: string): boolean {
  return model === "wd14_swinv2" || model === "wd14_eva02";
}

export const QUANT_OPTIONS: Array<{
  value: NonNullable<AutotagStartRequest["quantization"]>;
  label: string;
}> = [
  { value: "4bit", label: "4-bit NF4 (bitsandbytes)" },
  { value: "bf16", label: "bfloat16" },
  { value: "fp16", label: "float16" },
  { value: "none", label: "None (CPU / Full)" },
];

export const STYLE_OPTIONS: Array<{
  value: NonNullable<AutotagStartRequest["prompt_style"]>;
  label: string;
}> = [
  { value: "detailed", label: "Detailed Natural (Flux / SD3.5)" },
  { value: "booru_tags", label: "Comma Tags (SDXL)" },
  { value: "concise", label: "Concise One-Sentence" },
];

export function resolveAutotagCapabilities({
  capabilities,
  hideUnsupported,
  qualityTier,
  manualModel,
  manualQuant,
}: {
  capabilities: HardwareCapabilitiesResponse | null;
  hideUnsupported: boolean;
  qualityTier: QualitySpeedTier;
  manualModel: AutotagStartRequest["model"] | null;
  manualQuant: AutotagStartRequest["quantization"] | null;
}) {
  const activeProfile =
    capabilities?.dataset.autotag_profiles?.find((p) => p.tier === qualityTier) ?? null;

  const modelCapMap = indexCapabilities(capabilities?.dataset.autotag_models);
  const filteredModels = filterOptionsByCapability(MODEL_OPTIONS, modelCapMap, hideUnsupported);

  const desiredModel = (manualModel ?? activeProfile?.model ?? "qwen25vl3b") as NonNullable<
    AutotagStartRequest["model"]
  >;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as NonNullable<AutotagStartRequest["model"]>;

  const quantCapMap = indexCapabilities(
    capabilities?.dataset.autotag_model_quantizations?.[effectiveModel] ??
      capabilities?.dataset.autotag_quantizations,
  );
  const filteredQuants = filterOptionsByCapability(QUANT_OPTIONS, quantCapMap, hideUnsupported);

  const desiredQuant = (manualQuant ??
    (activeProfile && activeProfile.model === effectiveModel ? activeProfile.quantization : null) ??
    pickRecommendedOption(filteredQuants.visible, quantCapMap) ??
    "4bit") as NonNullable<AutotagStartRequest["quantization"]>;

  const effectiveQuant = (
    filteredQuants.visible.some((o) => o.value === desiredQuant)
      ? desiredQuant
      : (pickRecommendedOption(filteredQuants.visible, quantCapMap) ?? desiredQuant)
  ) as NonNullable<AutotagStartRequest["quantization"]>;

  const selectedModelCap = modelCapMap.get(effectiveModel);
  const selectedQuantCap = quantCapMap.get(effectiveQuant);
  const isWd14 = isWd14Model(effectiveModel);
  const showQuantField = !hideUnsupported || (effectiveModel !== "heuristic" && !isWd14);
  const countQuants = showQuantField && effectiveModel !== "heuristic";
  const totalHiddenCount =
    filteredModels.hiddenCount + (countQuants ? filteredQuants.hiddenCount : 0);
  const totalUnsupportedCount =
    filteredModels.unsupportedCount + (countQuants ? filteredQuants.unsupportedCount : 0);

  return {
    activeProfile,
    modelCapMap,
    filteredModels,
    effectiveModel,
    isWd14,
    quantCapMap,
    filteredQuants,
    effectiveQuant,
    selectedModelCap,
    selectedQuantCap,
    showQuantField,
    totalHiddenCount,
    totalUnsupportedCount,
  };
}
