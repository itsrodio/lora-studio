import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import type {
  QualitySpeedTier,
  TrainingConfig,
  TrainingPresetsResponse,
  TrainingProfilePreset,
} from "@/lib/api";
import {
  applyProfileToConfig,
  DTYPE_OPTIONS,
  OPTIMIZER_OPTIONS,
  PREVIEW_MODE_OPTIONS,
  resolveCustomModelArch,
} from "./trainingConfigHelpers";
import {
  clampLearningRate,
  clampLoraDimension,
  DEFAULT_LEARNING_RATE,
  resolveLoraDimensionLimits,
} from "./trainingParamLimits";

interface UseTrainingCapabilitiesParams {
  isActiveTab: boolean;
  modality: "image" | "video";
  presetsData: TrainingPresetsResponse | null;
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  setActivePresetId: Dispatch<SetStateAction<string | null>>;
  appliedSmartDefaultRef: RefObject<boolean>;
}

export function useTrainingCapabilities({
  isActiveTab,
  modality,
  presetsData,
  config,
  setConfig,
  setActivePresetId,
  appliedSmartDefaultRef,
}: UseTrainingCapabilitiesParams) {
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>("quality");
  const { capabilities, hideUnsupported } = useHardwareCapabilities(isActiveTab);

  const isRemoteTarget = config.engine === "remote";
  const effectiveHideUnsupported = hideUnsupported && !isRemoteTarget;

  const activeTrainingProfile = useMemo(
    () => capabilities?.training.profiles?.find((p) => p.tier === qualityTier) ?? null,
    [capabilities, qualityTier],
  );

  const loraLimits = useMemo(
    () =>
      resolveLoraDimensionLimits(
        Boolean(capabilities) && effectiveHideUnsupported,
        activeTrainingProfile,
      ),
    [activeTrainingProfile, capabilities, effectiveHideUnsupported],
  );

  const applyTrainingProfile = useCallback(
    (profile: TrainingProfilePreset) => {
      setActivePresetId(profile.preset_id);
      setConfig((prev) => applyProfileToConfig(prev, profile, modality));
    },
    [modality, setActivePresetId, setConfig],
  );

  const handleQualityTierChange = useCallback(
    (nextTier: QualitySpeedTier) => {
      setQualityTier(nextTier);
      const profile = capabilities?.training.profiles?.find((p) => p.tier === nextTier);
      if (profile) {
        applyTrainingProfile(profile);
      }
    },
    [applyTrainingProfile, capabilities],
  );

  // Auto-apply the Max Quality profile tuned for the user's rig once capabilities load
  useEffect(() => {
    if (appliedSmartDefaultRef.current || !capabilities || !effectiveHideUnsupported) return;
    const maxProfile = capabilities.training.profiles?.find((p) => p.tier === "quality");
    if (!maxProfile) return;
    appliedSmartDefaultRef.current = true;
    const timer = window.setTimeout(() => {
      applyTrainingProfile(maxProfile);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [appliedSmartDefaultRef, applyTrainingProfile, capabilities, effectiveHideUnsupported]);

  const baseModelCapMap = useMemo(
    () => indexCapabilities(isRemoteTarget ? undefined : capabilities?.training.base_models),
    [capabilities, isRemoteTarget],
  );
  const presetCapMap = useMemo(
    () => indexCapabilities(isRemoteTarget ? undefined : capabilities?.training.vram_presets),
    [capabilities, isRemoteTarget],
  );
  const dtypeCapMap = useMemo(
    () => indexCapabilities(isRemoteTarget ? undefined : capabilities?.training.dtypes),
    [capabilities, isRemoteTarget],
  );
  const optimizerCapMap = useMemo(
    () => indexCapabilities(isRemoteTarget ? undefined : capabilities?.training.optimizers),
    [capabilities, isRemoteTarget],
  );
  const previewModeCapMap = useMemo(
    () => indexCapabilities(isRemoteTarget ? undefined : capabilities?.training.preview_modes),
    [capabilities, isRemoteTarget],
  );

  const filteredModels = useMemo(() => {
    const modalityModels = (presetsData?.models ?? []).filter((m) => {
      const mMod = m.modality ?? "image";
      return mMod === modality || mMod === "both";
    });
    const wrapped = modalityModels.map((m) => ({ ...m, value: m.id }));
    return filterOptionsByCapability(wrapped, baseModelCapMap, effectiveHideUnsupported);
  }, [baseModelCapMap, effectiveHideUnsupported, modality, presetsData?.models]);

  const filteredPresets = useMemo(() => {
    const wrapped = (presetsData?.presets ?? []).map((p) => ({ ...p, value: p.id }));
    return filterOptionsByCapability(wrapped, presetCapMap, effectiveHideUnsupported);
  }, [effectiveHideUnsupported, presetCapMap, presetsData?.presets]);

  const filteredDtypes = useMemo(
    () => filterOptionsByCapability(DTYPE_OPTIONS, dtypeCapMap, effectiveHideUnsupported),
    [dtypeCapMap, effectiveHideUnsupported],
  );

  const filteredOptimizers = useMemo(
    () => filterOptionsByCapability(OPTIMIZER_OPTIONS, optimizerCapMap, effectiveHideUnsupported),
    [effectiveHideUnsupported, optimizerCapMap],
  );

  const filteredPreviewModes = useMemo(
    () =>
      filterOptionsByCapability(PREVIEW_MODE_OPTIONS, previewModeCapMap, effectiveHideUnsupported),
    [effectiveHideUnsupported, previewModeCapMap],
  );

  const effectiveBaseModel = (
    filteredModels.visible.length === 0 ||
    filteredModels.visible.some((m) => m.id === config.base_model)
      ? config.base_model
      : (pickRecommendedOption(filteredModels.visible, baseModelCapMap) ?? config.base_model)
  ) as NonNullable<TrainingConfig["base_model"]>;

  const effectiveDtype = (
    filteredDtypes.visible.some((d) => d.value === (config.dtype ?? "bf16"))
      ? (config.dtype ?? "bf16")
      : (pickRecommendedOption(filteredDtypes.visible, dtypeCapMap) ?? config.dtype ?? "bf16")
  ) as NonNullable<TrainingConfig["dtype"]>;

  const effectiveOptimizer = (
    filteredOptimizers.visible.some((o) => o.value === (config.optimizer ?? "adamw8bit"))
      ? (config.optimizer ?? "adamw8bit")
      : (pickRecommendedOption(filteredOptimizers.visible, optimizerCapMap) ??
        config.optimizer ??
        "adamw8bit")
  ) as NonNullable<TrainingConfig["optimizer"]>;

  const effectivePreviewMode = (
    filteredPreviewModes.visible.some((m) => m.value === (config.preview_mode ?? "post_training"))
      ? (config.preview_mode ?? "post_training")
      : (pickRecommendedOption(filteredPreviewModes.visible, previewModeCapMap) ??
        config.preview_mode ??
        "post_training")
  ) as NonNullable<TrainingConfig["preview_mode"]>;

  const effectiveCustomModelArch =
    effectiveBaseModel === "custom"
      ? resolveCustomModelArch(config.custom_model_arch, modality)
      : config.custom_model_arch;

  const effectiveLoraRank = clampLoraDimension(config.lora_rank ?? 16, loraLimits.rankMax);
  const effectiveLoraAlpha = clampLoraDimension(config.lora_alpha ?? 16, loraLimits.alphaMax);
  const effectiveLearningRate = clampLearningRate(config.learning_rate ?? DEFAULT_LEARNING_RATE);

  useEffect(() => {
    setConfig((prev) => {
      const lora_rank = clampLoraDimension(prev.lora_rank ?? 16, loraLimits.rankMax);
      const lora_alpha = clampLoraDimension(prev.lora_alpha ?? 16, loraLimits.alphaMax);
      const learning_rate = clampLearningRate(prev.learning_rate ?? DEFAULT_LEARNING_RATE);
      if (
        prev.lora_rank === lora_rank &&
        prev.lora_alpha === lora_alpha &&
        prev.learning_rate === learning_rate
      ) {
        return prev;
      }
      return { ...prev, lora_rank, lora_alpha, learning_rate };
    });
  }, [
    config.lora_alpha,
    config.lora_rank,
    config.learning_rate,
    loraLimits.alphaMax,
    loraLimits.rankMax,
    setConfig,
  ]);

  const effectiveConfig = useMemo<TrainingConfig>(
    () => ({
      ...config,
      base_model: effectiveBaseModel,
      custom_model_arch: effectiveCustomModelArch,
      dtype: effectiveDtype,
      optimizer: effectiveOptimizer,
      preview_mode: effectivePreviewMode,
      lora_rank: effectiveLoraRank,
      lora_alpha: effectiveLoraAlpha,
      learning_rate: effectiveLearningRate,
    }),
    [
      config,
      effectiveBaseModel,
      effectiveCustomModelArch,
      effectiveDtype,
      effectiveOptimizer,
      effectivePreviewMode,
      effectiveLoraRank,
      effectiveLoraAlpha,
      effectiveLearningRate,
    ],
  );

  const selectedModelCap = baseModelCapMap.get(effectiveBaseModel);
  const selectedDtypeCap = dtypeCapMap.get(effectiveDtype);
  const selectedOptimizerCap = optimizerCapMap.get(effectiveOptimizer);
  const selectedPreviewModeCap = previewModeCapMap.get(effectivePreviewMode);

  const totalHiddenCount =
    filteredModels.hiddenCount +
    filteredPresets.hiddenCount +
    filteredDtypes.hiddenCount +
    filteredOptimizers.hiddenCount +
    filteredPreviewModes.hiddenCount;
  const totalUnsupportedCount =
    filteredModels.unsupportedCount +
    filteredPresets.unsupportedCount +
    filteredDtypes.unsupportedCount +
    filteredOptimizers.unsupportedCount +
    filteredPreviewModes.unsupportedCount;

  return {
    capabilities,
    hideUnsupported,
    effectiveHideUnsupported,
    qualityTier,
    activeTrainingProfile,
    handleQualityTierChange,
    baseModelCapMap,
    presetCapMap,
    dtypeCapMap,
    optimizerCapMap,
    previewModeCapMap,
    filteredModels,
    filteredPresets,
    filteredDtypes,
    filteredOptimizers,
    filteredPreviewModes,
    effectiveBaseModel,
    effectiveDtype,
    effectiveOptimizer,
    effectivePreviewMode,
    loraRankMax: loraLimits.rankMax,
    loraAlphaMax: loraLimits.alphaMax,
    effectiveConfig,
    selectedModelCap,
    selectedDtypeCap,
    selectedOptimizerCap,
    selectedPreviewModeCap,
    totalHiddenCount,
    totalUnsupportedCount,
  };
}
