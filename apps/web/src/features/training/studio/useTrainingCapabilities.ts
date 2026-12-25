import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import type { RemoteServerProbeResponse, TrainingConfig, TrainingPresetsResponse } from "@/lib/api";
import {
  applyBaseModelSelection,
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
import {
  buildTrainingPresetOverrides,
  getDefaultTrainingPresetId,
  isMemoryProfileMatched,
  isPresetForModality,
  resolveModelMemoryProfile,
  resolveModelSafeRankLimit,
  resolveTrainingHardwareContext,
  type TrainingTaskPresetId,
} from "./trainingTaskPresets";

interface UseTrainingCapabilitiesParams {
  isActiveTab: boolean;
  modality: "image" | "video";
  presetsData: TrainingPresetsResponse | null;
  remoteProbe?: RemoteServerProbeResponse | null;
  datasetItemCount?: number;
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  setActivePresetId: Dispatch<SetStateAction<string | null>>;
  activeTaskPresetId: TrainingTaskPresetId | null;
  setActiveTaskPresetId: Dispatch<SetStateAction<TrainingTaskPresetId | null>>;
  appliedSmartDefaultRef: RefObject<boolean>;
}

export function useTrainingCapabilities({
  isActiveTab,
  modality,
  presetsData,
  remoteProbe,
  datasetItemCount,
  config,
  setConfig,
  setActivePresetId,
  activeTaskPresetId,
  setActiveTaskPresetId,
  appliedSmartDefaultRef,
}: UseTrainingCapabilitiesParams) {
  const { capabilities, hideUnsupported } = useHardwareCapabilities(isActiveTab);

  const isRemoteTarget = config.engine === "remote";
  const effectiveHideUnsupported = hideUnsupported && !isRemoteTarget;

  const supportsBnb = useMemo(
    () =>
      !capabilities?.training.optimizers?.some(
        (o) => o.id === "adamw8bit" && o.support === "unsupported",
      ),
    [capabilities],
  );

  const hardwareContext = useMemo(
    () =>
      resolveTrainingHardwareContext({
        hardware: capabilities?.hardware,
        remoteProbe,
        isRemote: isRemoteTarget,
        supportsBnb,
      }),
    [capabilities?.hardware, isRemoteTarget, remoteProbe, supportsBnb],
  );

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

  const selectedModelMeta = useMemo(
    () => (presetsData?.models ?? []).find((m) => m.id === effectiveBaseModel),
    [effectiveBaseModel, presetsData?.models],
  );

  const maxSafeRank = useMemo(
    () =>
      resolveModelSafeRankLimit(
        selectedModelMeta,
        effectiveCustomModelArch,
        modality,
        hardwareContext,
        effectiveHideUnsupported,
      ),
    [
      effectiveCustomModelArch,
      effectiveHideUnsupported,
      hardwareContext,
      modality,
      selectedModelMeta,
    ],
  );

  const loraLimits = useMemo(
    () =>
      resolveLoraDimensionLimits(Boolean(capabilities) && effectiveHideUnsupported, maxSafeRank),
    [capabilities, effectiveHideUnsupported, maxSafeRank],
  );

  const effectiveLoraRank = clampLoraDimension(config.lora_rank ?? 16, loraLimits.rankMax);
  const effectiveLoraAlpha = clampLoraDimension(config.lora_alpha ?? 16, loraLimits.alphaMax);
  const effectiveLearningRate = clampLearningRate(config.learning_rate ?? DEFAULT_LEARNING_RATE);

  const recommendedMemory = useMemo(
    () =>
      resolveModelMemoryProfile(
        selectedModelMeta,
        effectiveCustomModelArch,
        modality,
        hardwareContext,
        activeTaskPresetId === "max_quality",
      ),
    [activeTaskPresetId, effectiveCustomModelArch, hardwareContext, modality, selectedModelMeta],
  );

  const handleSelectTaskPreset = useCallback(
    (presetId: TrainingTaskPresetId, overrideHw = hardwareContext) => {
      const overrides = buildTrainingPresetOverrides({
        presetId,
        model: selectedModelMeta,
        customArch: effectiveCustomModelArch,
        modality,
        hw: overrideHw,
        hideUnsupported: overrideHw.isRemote ? false : hideUnsupported,
        datasetItemCount,
      });
      setActivePresetId(null);
      setActiveTaskPresetId(presetId);
      setConfig((prev) => ({ ...prev, ...overrides }));
    },
    [
      datasetItemCount,
      effectiveCustomModelArch,
      hardwareContext,
      hideUnsupported,
      modality,
      selectedModelMeta,
      setActivePresetId,
      setActiveTaskPresetId,
      setConfig,
    ],
  );

  const handleAutoTuneMemory = useCallback(() => {
    setActivePresetId(null);
    setConfig((prev) => ({
      ...prev,
      dtype: recommendedMemory.dtype,
      optimizer: recommendedMemory.optimizer,
      quantize: recommendedMemory.quantize,
      low_vram: recommendedMemory.low_vram,
      gradient_checkpointing: recommendedMemory.gradient_checkpointing,
      cache_text_embeddings: recommendedMemory.cache_text_embeddings,
      batch_size: recommendedMemory.batch_size,
      gradient_accumulation: recommendedMemory.gradient_accumulation,
      preview_mode: recommendedMemory.preview_mode,
      ...(modality === "video" && recommendedMemory.video_cache_latents !== undefined
        ? { video_cache_latents: recommendedMemory.video_cache_latents }
        : {}),
    }));
  }, [modality, recommendedMemory, setActivePresetId, setConfig]);

  const handleSelectBaseModel = useCallback(
    (modelId: NonNullable<TrainingConfig["base_model"]>) => {
      const nextModel = (presetsData?.models ?? []).find((m) => m.id === modelId);
      setActivePresetId(null);
      setConfig((prev) => {
        const withModel = applyBaseModelSelection(prev, nextModel, modelId, modality);
        const nextArch =
          modelId === "custom"
            ? resolveCustomModelArch(withModel.custom_model_arch, modality)
            : withModel.custom_model_arch;

        if (activeTaskPresetId && isPresetForModality(activeTaskPresetId, modality)) {
          const overrides = buildTrainingPresetOverrides({
            presetId: activeTaskPresetId,
            model: nextModel,
            customArch: nextArch,
            modality,
            hw: hardwareContext,
            hideUnsupported: effectiveHideUnsupported,
            datasetItemCount,
          });
          return { ...withModel, ...overrides };
        }

        const nextMemory = resolveModelMemoryProfile(
          nextModel,
          nextArch,
          modality,
          hardwareContext,
          false,
        );
        const nextRankCap = resolveModelSafeRankLimit(
          nextModel,
          nextArch,
          modality,
          hardwareContext,
          effectiveHideUnsupported,
        );
        return {
          ...prev,
          base_model: modelId,
          custom_model_path: modelId === "custom" ? prev.custom_model_path : undefined,
          custom_model_arch: modelId === "custom" ? nextArch : undefined,
          learning_rate: nextModel?.default_lr ?? prev.learning_rate,
          resolution: nextModel?.default_resolution ?? prev.resolution,
          ...(modality === "video" && nextModel?.toolkit
            ? {
                video_num_frames:
                  nextModel.toolkit.default_num_frames ?? prev.video_num_frames ?? 49,
                video_fps: nextModel.toolkit.default_fps ?? prev.video_fps ?? 16,
                sample_num_frames:
                  nextModel.toolkit.default_sample_num_frames ?? prev.sample_num_frames ?? 41,
                sample_fps: nextModel.toolkit.default_sample_fps ?? prev.sample_fps ?? 16,
              }
            : {}),
          lora_rank: clampLoraDimension(prev.lora_rank ?? 16, nextRankCap),
          lora_alpha: clampLoraDimension(prev.lora_alpha ?? 16, nextRankCap),
          ...nextMemory,
        };
      });
    },
    [
      activeTaskPresetId,
      datasetItemCount,
      effectiveHideUnsupported,
      hardwareContext,
      modality,
      presetsData?.models,
      setActivePresetId,
      setConfig,
    ],
  );

  // Auto-apply recommended base model + default recipe preset once both capabilities and presets load
  useEffect(() => {
    if (appliedSmartDefaultRef.current || !capabilities || !presetsData) return;
    appliedSmartDefaultRef.current = true;
    const defaultPresetId = getDefaultTrainingPresetId(modality);
    const chosenModelId = (
      filteredModels.visible.length === 0 ||
      filteredModels.visible.some((m) => m.id === config.base_model)
        ? config.base_model
        : (pickRecommendedOption(filteredModels.visible, baseModelCapMap) ?? config.base_model)
    ) as NonNullable<TrainingConfig["base_model"]>;
    const chosenModel = presetsData.models.find((m) => m.id === chosenModelId);
    const chosenCustomArch =
      chosenModelId === "custom"
        ? resolveCustomModelArch(config.custom_model_arch, modality)
        : config.custom_model_arch;
    const overrides = buildTrainingPresetOverrides({
      presetId: defaultPresetId,
      model: chosenModel,
      customArch: chosenCustomArch,
      modality,
      hw: hardwareContext,
      hideUnsupported: effectiveHideUnsupported,
      datasetItemCount,
    });
    const timer = window.setTimeout(() => {
      setActivePresetId(null);
      setActiveTaskPresetId(defaultPresetId);
      setConfig((prev) => ({
        ...prev,
        base_model: chosenModelId,
        custom_model_arch: chosenCustomArch,
        ...overrides,
      }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    appliedSmartDefaultRef,
    baseModelCapMap,
    capabilities,
    config.base_model,
    config.custom_model_arch,
    datasetItemCount,
    effectiveHideUnsupported,
    filteredModels.visible,
    hardwareContext,
    modality,
    presetsData,
    setActivePresetId,
    setActiveTaskPresetId,
    setConfig,
  ]);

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

  const memoryAutoTuned = useMemo(
    () => isMemoryProfileMatched(effectiveConfig, recommendedMemory),
    [effectiveConfig, recommendedMemory],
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
    supportsBnb,
    hardwareContext,
    recommendedMemory,
    memoryAutoTuned,
    handleSelectTaskPreset,
    handleAutoTuneMemory,
    handleSelectBaseModel,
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
