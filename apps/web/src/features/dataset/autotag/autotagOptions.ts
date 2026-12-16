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

export const MODEL_OPTIONS: Array<{
  value: NonNullable<AutotagStartRequest["model"]>;
  label: string;
}> = [
  { value: "qwen25vl3b", label: "Qwen2.5-VL-3B (4-bit · Fast 8GB)" },
  { value: "qwen25vl", label: "Qwen2.5-VL-7B (4-bit · Best)" },
  { value: "florence2", label: "Florence-2 (Ultra-Fast · Low VRAM)" },
  { value: "joycaption", label: "JoyCaption Alpha Two" },
  { value: "heuristic", label: "Local Heuristic (Fallback · No AI)" },
];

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
  const showQuantField = !hideUnsupported || effectiveModel !== "heuristic";
  const totalHiddenCount =
    filteredModels.hiddenCount + (effectiveModel !== "heuristic" ? filteredQuants.hiddenCount : 0);
  const totalUnsupportedCount =
    filteredModels.unsupportedCount +
    (effectiveModel !== "heuristic" ? filteredQuants.unsupportedCount : 0);

  return {
    activeProfile,
    modelCapMap,
    filteredModels,
    effectiveModel,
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
