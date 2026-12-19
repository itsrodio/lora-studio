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

export type AutotagChipTone = "neutral" | "primary" | "emerald" | "sky" | "amber" | "destructive";

export interface AutotagModelChip {
  label: string;
  tone: AutotagChipTone;
}

export interface AutotagModelOption {
  value: NonNullable<AutotagStartRequest["model"]>;
  name: string;
  label: string;
  chips: AutotagModelChip[];
  group: AutotagModelGroup;
}

export const CHIP_TONE_CLASSES: Record<AutotagChipTone, string> = {
  neutral: "h-4 border-border/80 bg-muted/60 px-1.5 text-[10px] font-medium text-muted-foreground",
  primary: "h-4 border-primary/30 bg-primary/10 px-1.5 text-[10px] font-medium text-primary",
  emerald:
    "h-4 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400",
  sky: "h-4 border-sky-500/30 bg-sky-500/10 px-1.5 text-[10px] font-medium text-sky-700 dark:text-sky-400",
  amber:
    "h-4 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-400",
  destructive:
    "h-4 border-destructive/30 bg-destructive/10 px-1.5 text-[10px] font-medium text-destructive",
};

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
