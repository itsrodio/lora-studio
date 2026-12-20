import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { projectRoute, type StudioRoute } from "@/lib/router";
import {
  readStoredEnum,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredString,
} from "@/lib/ui-state";
import {
  applyBaseModelSelection,
  buildDefaultPromptsText,
  createInitialTrainingConfig,
  resolveCustomModelArch,
} from "./trainingConfigHelpers";
import { useTrainingJobActions } from "./useTrainingJobActions";

interface UseTrainingStudioStateParams {
  projectId: string;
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
  projectId,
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
    createInitialTrainingConfig(projectId),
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

  // Synchronize incoming projectId changes
  const [prevProjectId, setPrevProjectId] = useState<string>(projectId);
  if (projectId !== prevProjectId) {
    setPrevProjectId(projectId);
    const ds = datasets.find((d) => d.id === projectId);
    const targetModality = ds?.modality ?? "image";
    const curModel = presetsData?.models.find((m) => m.id === config.base_model);
    const needsModelSwitch =
      Boolean(curModel) &&
      curModel?.modality !== "both" &&
      (curModel?.modality ?? "image") !== targetModality;
    const fallbackModel = needsModelSwitch
      ? targetModality === "video"
        ? (presetsData?.models.find((m) => m.id === "wan21-1.3b") ??
          presetsData?.models.find((m) => m.modality === "video"))
        : (presetsData?.models.find((m) => m.id === "sdxl") ??
          presetsData?.models.find((m) => (m.modality ?? "image") === "image"))
      : undefined;
    setConfig((prev) => {
      const next = fallbackModel
        ? applyBaseModelSelection(prev, fallbackModel, fallbackModel.id, targetModality)
        : prev.base_model === "custom"
          ? {
              ...prev,
              custom_model_arch: resolveCustomModelArch(prev.custom_model_arch, targetModality),
            }
          : prev;
      return {
        ...next,
        dataset_id: projectId,
        trigger_word: ds?.trigger_word ?? "",
      };
    });
    if (!routeJobId) {
      setMode("configure");
      setSelectedJobId(null);
    }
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

      const projectJobList = jobList.filter((j) => j.dataset_id === projectId);
      if (
        selectedJobIdRef.current &&
        !projectJobList.some((j) => j.id === selectedJobIdRef.current)
      ) {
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
        const chosenDs = dsList.find((d) => d.id === projectId);
        const targetModality = chosenDs?.modality ?? "image";
        const curModel = presetRes.models.find((m) => m.id === prev.base_model);
        const needsModelSwitch =
          Boolean(curModel) &&
          curModel?.modality !== "both" &&
          (curModel?.modality ?? "image") !== targetModality;
        const nextBase = needsModelSwitch
          ? targetModality === "video"
            ? (presetRes.models.find((m) => m.id === "wan21-1.3b") ??
              presetRes.models.find((m) => m.modality === "video"))
            : (presetRes.models.find((m) => m.id === "sdxl") ??
              presetRes.models.find((m) => (m.modality ?? "image") === "image"))
          : undefined;
        const updated = nextBase
          ? applyBaseModelSelection(prev, nextBase, nextBase.id, targetModality)
          : prev.base_model === "custom"
            ? {
                ...prev,
                custom_model_arch: resolveCustomModelArch(prev.custom_model_arch, targetModality),
              }
            : prev;
        const defaultName =
          targetModality === "video" && prev.name === "my-photo-lora-v1"
            ? "my-video-lora-v1"
            : targetModality === "image" && prev.name === "my-video-lora-v1"
              ? "my-photo-lora-v1"
              : prev.name;
        return {
          ...updated,
          name: defaultName,
          dataset_id: projectId,
          trigger_word: prev.trigger_word || chosenDs?.trigger_word || "",
        };
      });
    } catch {
      // handled globally
    }
  }, [projectId]);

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
    onNavigateRoute(projectRoute(projectId, "train"));
  }, [onCloseMobileSidebar, onNavigateRoute, projectId]);

  const openMonitorJob = useCallback(
    (jobId: string) => {
      setSelectedJobId(jobId);
      setMode("monitor");
      onCloseMobileSidebar();
      onNavigateRoute(projectRoute(projectId, "train", { jobId }));
    },
    [onCloseMobileSidebar, onNavigateRoute, projectId],
  );

  const projectJobs = useMemo(
    () => jobs.filter((j) => j.dataset_id === projectId),
    [jobs, projectId],
  );

  const selectedModelMeta = presetsData?.models.find((m) => m.id === config.base_model);
  const effectivePromptsText =
    customPromptsText ??
    buildDefaultPromptsText(
      config.trigger_word ?? "",
      selectedModelMeta?.toolkit?.default_sample_prompts,
    );

  const actions = useTrainingJobActions({
    projectId,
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
    jobs: projectJobs,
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
