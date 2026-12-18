import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type DatasetSummary,
  type IndexedModelInfo,
  type RemoteServerConfigResponse,
  type TrainingConfig,
  type TrainingEngineHealth,
  type TrainingJob,
  type TrainingPreflightResponse,
  type TrainingPresetsResponse,
  type VramPreset,
} from "@/lib/api";
import type { StudioRoute } from "@/lib/router";
import {
  readStoredEnum,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredString,
} from "@/lib/ui-state";
import { buildDefaultPromptsText, createInitialTrainingConfig } from "./trainingConfigHelpers";
import { useTrainingJobActions } from "./useTrainingJobActions";

interface UseTrainingStudioStateParams {
  initialDatasetId?: string | null;
  routeJobId: string | null;
  isActiveTab: boolean;
  settingsVersion?: number;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  appliedSmartDefaultRef: RefObject<boolean>;
  onCloseMobileSidebar: () => void;
}

const TRAINABLE_COMPONENTS = new Set(["checkpoint", "transformer", "unet"]);

function filterTrainableIndexedModels(models: IndexedModelInfo[]): IndexedModelInfo[] {
  return models.filter(
    (m) => m.format === "diffusers" || TRAINABLE_COMPONENTS.has(m.component ?? ""),
  );
}

export function useTrainingStudioState({
  initialDatasetId,
  routeJobId,
  isActiveTab,
  settingsVersion = 0,
  onNavigateRoute,
  appliedSmartDefaultRef,
  onCloseMobileSidebar,
}: UseTrainingStudioStateParams) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [presetsData, setPresetsData] = useState<TrainingPresetsResponse | null>(null);
  const [indexedModels, setIndexedModels] = useState<IndexedModelInfo[]>([]);
  const [remoteConfig, setRemoteConfig] = useState<RemoteServerConfigResponse | null>(null);
  const [jobs, setJobs] = useState<TrainingJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(
    () => routeJobId ?? readStoredString(UI_STORAGE_KEYS.trainingJobId),
  );
  const [mode, setMode] = useState<"configure" | "monitor">(() => {
    if (routeJobId) return "monitor";
    const savedMode = readStoredEnum(
      UI_STORAGE_KEYS.trainingMode,
      ["configure", "monitor"] as const,
      "configure",
    );
    const savedJobId = readStoredString(UI_STORAGE_KEYS.trainingJobId);
    return savedMode === "monitor" && savedJobId ? "monitor" : "configure";
  });

  const [config, setConfig] = useState<TrainingConfig>(() =>
    createInitialTrainingConfig(initialDatasetId),
  );
  const [customPromptsText, setCustomPromptsText] = useState<string | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<TrainingPreflightResponse | null>(null);
  const [engineRefreshNonce, setEngineRefreshNonce] = useState(0);

  const selectedJobIdRef = useRef(selectedJobId);
  const activePresetIdRef = useRef(activePresetId);
  const datasetsRef = useRef(datasets);
  const wasActiveTabRef = useRef(isActiveTab);

  useEffect(() => {
    selectedJobIdRef.current = selectedJobId;
    activePresetIdRef.current = activePresetId;
    datasetsRef.current = datasets;
  });

  // Synchronize external routeJobId changes without calling setState in useEffect
  const [prevRouteJobId, setPrevRouteJobId] = useState(routeJobId);
  if (routeJobId !== prevRouteJobId) {
    setPrevRouteJobId(routeJobId);
    if (routeJobId) {
      setSelectedJobId(routeJobId);
      setMode("monitor");
    } else {
      setSelectedJobId(null);
      setMode("configure");
    }
  }

  // Synchronize incoming initialDatasetId from DatasetStudio "Train LoRA" CTA
  const [prevInitialDatasetId, setPrevInitialDatasetId] = useState<string | null | undefined>(
    initialDatasetId,
  );
  if (initialDatasetId && initialDatasetId !== prevInitialDatasetId) {
    setPrevInitialDatasetId(initialDatasetId);
    const ds = datasets.find((d) => d.id === initialDatasetId);
    setConfig((prev) => ({
      ...prev,
      dataset_id: initialDatasetId,
      trigger_word: ds?.trigger_word ?? prev.trigger_word,
    }));
    setMode("configure");
    setSelectedJobId(null);
  }

  const handleEngineHealthChanged = useCallback(
    (health: TrainingEngineHealth, options?: { fromInstall?: boolean }) => {
      setPresetsData((prev) =>
        prev
          ? {
              ...prev,
              ai_toolkit_installed: Boolean(health.installed),
              ai_toolkit_path: health.engine_path ?? null,
              engine_health: health,
            }
          : prev,
      );
      if (options?.fromInstall && health.ready) {
        setConfig((prev) => (prev.dry_run ? { ...prev, dry_run: false } : prev));
      }
      setEngineRefreshNonce((n) => n + 1);
    },
    [],
  );

  const handleJobUpdated = useCallback((fresh: TrainingJob) => {
    setJobs((prev) => prev.map((j) => (j.id === fresh.id ? fresh : j)));
  }, []);

  const applyPreset = useCallback((preset: VramPreset) => {
    setActivePresetId(preset.id);
    setConfig((prev) => ({ ...prev, ...preset.overrides }));
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [dsList, presetRes, jobList, storageRes, remoteRes] = await Promise.all([
        api.listDatasets(),
        api.getTrainingPresets(),
        api.listTrainingJobs(),
        api.getModelStorage().catch(() => null),
        api.getRemoteServerConfig().catch(() => null),
      ]);
      setDatasets(dsList);
      setPresetsData(presetRes);
      setJobs(jobList);
      setRemoteConfig(remoteRes);
      if (storageRes) {
        setIndexedModels(filterTrainableIndexedModels(storageRes.models ?? []));
      }

      if (selectedJobIdRef.current && !jobList.some((j) => j.id === selectedJobIdRef.current)) {
        setSelectedJobId(null);
        setMode("configure");
      }

      const recommended = presetRes.presets.find((p) => p.recommended) ?? presetRes.presets[0];
      if (recommended && !activePresetIdRef.current) {
        setActivePresetId(recommended.id);
        setConfig((prev) => ({
          ...prev,
          ...recommended.overrides,
          dry_run: !presetRes.engine_health?.ready,
        }));
      }

      setConfig((prev) => {
        const chosenId = initialDatasetId || prev.dataset_id || dsList[0]?.id || "";
        const chosenDs = dsList.find((d) => d.id === chosenId);
        return {
          ...prev,
          dataset_id: chosenId,
          trigger_word: prev.trigger_word || chosenDs?.trigger_word || "",
        };
      });
    } catch {
      // handled globally
    }
  }, [initialDatasetId]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.trainingMode, mode);
  }, [mode]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.trainingJobId, selectedJobId);
  }, [selectedJobId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadAll, settingsVersion]);

  // Refresh dataset list, synced trigger word, and preflight whenever user switches back to Training
  useEffect(() => {
    const wasActive = wasActiveTabRef.current;
    wasActiveTabRef.current = isActiveTab;
    if (!isActiveTab || wasActive) return;

    let cancelled = false;
    void api
      .listDatasets()
      .then((dsList) => {
        if (cancelled) return;
        const prevById = new Map(datasetsRef.current.map((d) => [d.id, d]));
        setDatasets(dsList);
        setConfig((prev) => {
          const currentId = prev.dataset_id || dsList[0]?.id || "";
          const freshDs = dsList.find((d) => d.id === currentId);
          if (!freshDs) return prev;
          const prevDs = prevById.get(currentId);
          const currentTrigger = prev.trigger_word ?? "";
          const prevTrigger = prevDs?.trigger_word ?? "";
          const shouldSyncTrigger = currentTrigger === "" || currentTrigger === prevTrigger;
          return {
            ...prev,
            dataset_id: currentId,
            trigger_word: shouldSyncTrigger ? freshDs.trigger_word : prev.trigger_word,
          };
        });
        setEngineRefreshNonce((n) => n + 1);
      })
      .catch(() => {
        if (!cancelled) {
          setEngineRefreshNonce((n) => n + 1);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isActiveTab]);

  const openConfigureMode = useCallback(() => {
    setMode("configure");
    setSelectedJobId(null);
    onCloseMobileSidebar();
    onNavigateRoute({ tab: "training", jobId: null });
  }, [onCloseMobileSidebar, onNavigateRoute]);

  const openMonitorJob = useCallback(
    (jobId: string) => {
      setSelectedJobId(jobId);
      setMode("monitor");
      onCloseMobileSidebar();
      onNavigateRoute({ tab: "training", jobId });
    },
    [onCloseMobileSidebar, onNavigateRoute],
  );

  const selectedModelMeta = presetsData?.models.find((m) => m.id === config.base_model);
  const effectivePromptsText =
    customPromptsText ??
    buildDefaultPromptsText(
      config.trigger_word ?? "",
      selectedModelMeta?.toolkit?.default_sample_prompts,
    );

  const actions = useTrainingJobActions({
    config,
    setConfig,
    effectivePromptsText,
    setCustomPromptsText,
    presetsData,
    selectedJobId,
    setJobs,
    setActivePresetId,
    setError,
    appliedSmartDefaultRef,
    applyPreset,
    openConfigureMode,
    openMonitorJob,
    onNavigateRoute,
  });

  return {
    datasets,
    presetsData,
    indexedModels,
    remoteConfig,
    jobs,
    selectedJobId,
    mode,
    config,
    setConfig,
    customPromptsText,
    setCustomPromptsText,
    effectivePromptsText,
    activePresetId,
    setActivePresetId,
    error,
    preflight,
    setPreflight,
    engineRefreshNonce,
    handleEngineHealthChanged,
    handleJobUpdated,
    applyPreset,
    openConfigureMode,
    openMonitorJob,
    ...actions,
  };
}
