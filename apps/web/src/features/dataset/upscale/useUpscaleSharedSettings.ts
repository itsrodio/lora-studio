import { useCallback, useEffect, useMemo, useState } from "react";
import { pickFirstVisibleModel } from "@/features/dataset/modelOptionHelpers";
import {
  UPSCALE_MODELS,
  UPSCALE_TASK_PRESETS,
  type UpscaleTaskPresetId,
} from "@/features/dataset/upscale/upscaleOptions";
import {
  readDatasetWorkerPrefs,
  writeDatasetWorkerPrefs,
} from "@/features/dataset/workerPrefsStorage";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import type { QualitySpeedTier, UpscaleStartRequest } from "@/lib/api";

export type UpscaleModelId = NonNullable<UpscaleStartRequest["model"]>;

interface UseUpscaleSharedSettingsParams {
  open: boolean;
  datasetId: string;
  defaultThreshold: number;
}

/**
 * Shared upscale configuration, hardware filtering, and per-dataset persistence
 * for both Batch and Compare & Preview modes.
 */
export function useUpscaleSharedSettings({
  open,
  datasetId,
  defaultThreshold,
}: UseUpscaleSharedSettingsParams) {
  const savedPrefs = useMemo(() => readDatasetWorkerPrefs(datasetId).upscale, [datasetId]);
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>(
    savedPrefs?.qualityTier ?? "quality",
  );
  const [manualModel, setManualModel] = useState<UpscaleModelId | null>(
    savedPrefs?.manualModel ?? null,
  );
  const [manualScale, setManualScale] = useState<number | null>(savedPrefs?.manualScale ?? null);
  const [minShortSide, setMinShortSide] = useState<number>(
    savedPrefs?.customMinShortSide ?? defaultThreshold,
  );
  const [activePresetId, setActivePresetId] = useState<UpscaleTaskPresetId | null>(
    savedPrefs?.activePresetId ?? null,
  );

  useEffect(() => {
    writeDatasetWorkerPrefs(datasetId, {
      upscale: {
        qualityTier,
        activePresetId,
        manualModel,
        manualScale,
        customMinShortSide: minShortSide === defaultThreshold ? null : minShortSide,
      },
    });
  }, [
    activePresetId,
    datasetId,
    defaultThreshold,
    manualModel,
    manualScale,
    minShortSide,
    qualityTier,
  ]);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);

  const activeProfile = useMemo(
    () => capabilities?.dataset.upscale_profiles?.find((p) => p.tier === qualityTier) ?? null,
    [capabilities, qualityTier],
  );
  const modelCapMap = useMemo(
    () => indexCapabilities(capabilities?.dataset.upscale_models),
    [capabilities],
  );
  const filteredModels = useMemo(
    () => filterOptionsByCapability(UPSCALE_MODELS, modelCapMap, hideUnsupported),
    [hideUnsupported, modelCapMap],
  );

  const desiredModel = (manualModel ?? activeProfile?.model ?? "realesrgan_x2") as UpscaleModelId;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as UpscaleModelId;

  const handleTierChange = useCallback((nextTier: QualitySpeedTier) => {
    setQualityTier(nextTier);
    setManualModel(null);
    setManualScale(null);
    setActivePresetId(null);
  }, []);

  const selectBatchPreset = useCallback(
    (id: UpscaleTaskPresetId) => {
      if (activePresetId === id) {
        setActivePresetId(null);
        return;
      }
      const preset = UPSCALE_TASK_PRESETS.find((p) => p.id === id);
      if (!preset) return;
      setActivePresetId(id);
      const nextModel = pickFirstVisibleModel(preset.preferredModels, filteredModels.visible);
      if (nextModel) setManualModel(nextModel);
      setManualScale(null);
    },
    [activePresetId, filteredModels.visible],
  );

  const adoptFromCompare = useCallback(
    (model: UpscaleModelId, scale: number, batchRecommendedScale: number) => {
      setManualModel(model);
      setActivePresetId(null);
      setManualScale(scale === batchRecommendedScale ? null : scale);
    },
    [],
  );

  return {
    qualityTier,
    activePresetId,
    setActivePresetId,
    manualModel,
    setManualModel,
    manualScale,
    setManualScale,
    minShortSide,
    setMinShortSide,
    capabilities,
    hideUnsupported,
    activeProfile,
    modelCapMap,
    filteredModels,
    effectiveModel,
    handleTierChange,
    selectBatchPreset,
    adoptFromCompare,
  };
}
