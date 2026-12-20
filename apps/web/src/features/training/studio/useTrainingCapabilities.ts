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
  resolveCustomModelArch,
} from "./trainingConfigHelpers";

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

  const effectiveCustomModelArch =
    effectiveBaseModel === "custom"
      ? resolveCustomModelArch(config.custom_model_arch, modality)
      : config.custom_model_arch;

  const effectiveConfig = useMemo<TrainingConfig>(
    () => ({
      ...config,
      base_model: effectiveBaseModel,
      custom_model_arch: effectiveCustomModelArch,
      dtype: effectiveDtype,
      optimizer: effectiveOptimizer,
    }),
    [config, effectiveBaseModel, effectiveCustomModelArch, effectiveDtype, effectiveOptimizer],
  );

  const selectedModelCap = baseModelCapMap.get(effectiveBaseModel);
  const selectedDtypeCap = dtypeCapMap.get(effectiveDtype);
  const selectedOptimizerCap = optimizerCapMap.get(effectiveOptimizer);

  const totalHiddenCount =
    filteredModels.hiddenCount +
    filteredPresets.hiddenCount +
    filteredDtypes.hiddenCount +
    filteredOptimizers.hiddenCount;
  const totalUnsupportedCount =
    filteredModels.unsupportedCount +
    filteredPresets.unsupportedCount +
    filteredDtypes.unsupportedCount +
    filteredOptimizers.unsupportedCount;

  return {
    capabilities,
    hideUnsupported,
    qualityTier,
    activeTrainingProfile,
    handleQualityTierChange,
    baseModelCapMap,
    presetCapMap,
    dtypeCapMap,
    optimizerCapMap,
    filteredModels,
    filteredPresets,
    filteredDtypes,
    filteredOptimizers,
    effectiveBaseModel,
    effectiveDtype,
    effectiveOptimizer,
    effectiveConfig,
    selectedModelCap,
    selectedDtypeCap,
    selectedOptimizerCap,
    totalHiddenCount,
    totalUnsupportedCount,
  };
}
