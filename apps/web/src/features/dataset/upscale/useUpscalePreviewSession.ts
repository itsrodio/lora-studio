import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type DatasetItem,
  type OptionCapability,
  resolveApiUrl,
  type RuntimeInstallStatus,
  type UpscalePreviewSessionStatus,
} from "@/lib/api";
import { notifyActiveJobsChanged, notifyProjectSummaryChanged } from "@/lib/jobs-events";
import {
  evaluateItemUpscaleHealth,
  pickPresetCompareModels,
  UPSCALE_TASK_PRESETS,
  type UpscaleModelOption,
  type UpscaleTaskPresetId,
} from "./upscaleOptions";
import type { UpscaleModelId } from "./useUpscaleSharedSettings";

export type { UpscaleModelId };

interface UseUpscalePreviewSessionParams {
  open: boolean;
  datasetId: string;
  item: DatasetItem;
  defaultThreshold: number;
  minShortSide: number;
  modelCapMap: Map<string, OptionCapability>;
  visibleModels: readonly UpscaleModelOption[];
  activePresetId: UpscaleTaskPresetId | null;
  onActivePresetChange: (presetId: UpscaleTaskPresetId | null) => void;
  effectiveModel: UpscaleModelId;
  manualScale: number | null;
  onManualScaleChange: (scale: number | null) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
  onClose: () => void;
}

const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);

/**
 * Manage multi-upscaler preview generation, presets, auto-scale, SSE progress,
 * fallback polling, item switching, and commit/discard.
 */
export function useUpscalePreviewSession({
  open,
  datasetId,
  item,
  defaultThreshold,
  minShortSide,
  modelCapMap,
  visibleModels,
  activePresetId,
  onActivePresetChange,
  effectiveModel,
  manualScale,
  onManualScaleChange,
  onItemUpdated,
  onCompleted,
  onClose,
}: UseUpscalePreviewSessionParams) {
  const [selectedModels, setSelectedModels] = useState<UpscaleModelId[]>([]);
  const [hasEditedSelection, setHasEditedSelection] = useState(false);
  const [session, setSession] = useState<UpscalePreviewSessionStatus | null>(null);
  const [leftSourceId, setLeftSourceId] = useState<string>("original");
  const [rightSourceId, setRightSourceId] = useState<string>("original");
  const [selectedApplyModel, setSelectedApplyModel] = useState<UpscaleModelId | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [runtimeReady, setRuntimeReady] = useState<boolean | null>(null);
  const [installStatus, setInstallStatus] = useState<RuntimeInstallStatus | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const installSseRef = useRef<EventSource | null>(null);
  const openRef = useRef(open);
  const activeSessionRef = useRef<{ datasetId: string; itemId: string; sessionId: string } | null>(
    null,
  );
  const lastStatusRef = useRef<string | null>(null);
  const onItemUpdatedRef = useRef(onItemUpdated);
  const onCompletedRef = useRef(onCompleted);
  const onCloseRef = useRef(onClose);
  const onManualScaleChangeRef = useRef(onManualScaleChange);

  useEffect(() => {
    openRef.current = open;
    onItemUpdatedRef.current = onItemUpdated;
    onCompletedRef.current = onCompleted;
    onCloseRef.current = onClose;
    onManualScaleChangeRef.current = onManualScaleChange;
  });

  const baseHealthEval = useMemo(
    () => evaluateItemUpscaleHealth(item, manualScale ?? 2, minShortSide, defaultThreshold),
    [defaultThreshold, item, manualScale, minShortSide],
  );
  const recommendedScale = baseHealthEval.recommendedScale;
  const effectiveScale = manualScale ?? recommendedScale;
  const healthEval = useMemo(
    () => evaluateItemUpscaleHealth(item, effectiveScale, minShortSide, defaultThreshold),
    [defaultThreshold, effectiveScale, item, minShortSide],
  );

  const setScale = useCallback(
    (nextScale: number) => {
      onManualScaleChange(nextScale === recommendedScale ? null : nextScale);
    },
    [onManualScaleChange, recommendedScale],
  );

  const defaultModels = useMemo<UpscaleModelId[]>(() => {
    if (activePresetId) {
      const preset = UPSCALE_TASK_PRESETS.find((p) => p.id === activePresetId);
      if (preset) {
        return pickPresetCompareModels(preset, visibleModels, 3);
      }
    }
    if (visibleModels.some((opt) => opt.value === effectiveModel)) {
      return [effectiveModel];
    }
    if (visibleModels.length > 0) {
      return [visibleModels[0].value];
    }
    return [effectiveModel];
  }, [activePresetId, effectiveModel, visibleModels]);

  const effectiveSelectedModels = useMemo(
    () => (hasEditedSelection ? selectedModels : defaultModels),
    [defaultModels, hasEditedSelection, selectedModels],
  );

  const closeStreams = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    installSseRef.current?.close();
    installSseRef.current = null;
  }, []);

  const applySessionUpdate = useCallback((next: UpscalePreviewSessionStatus) => {
    const prevStatus = lastStatusRef.current;
    lastStatusRef.current = next.status;
    setSession(next);
    if (prevStatus === "running" && TERMINAL_STATUSES.has(next.status)) {
      notifyActiveJobsChanged();
    }
  }, []);

  const syncSessionStatus = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active || !openRef.current) return;
    try {
      const latest = await api.getUpscalePreviewStatus(
        active.datasetId,
        active.itemId,
        active.sessionId,
      );
      if (!openRef.current) return;
      if (activeSessionRef.current?.sessionId !== active.sessionId) return;
      applySessionUpdate(latest);
      if (TERMINAL_STATUSES.has(latest.status)) {
        sseRef.current?.close();
        sseRef.current = null;
      }
    } catch {
      // ignore transient network errors during fallback sync
    }
  }, [applySessionUpdate]);

  const connectInstallStream = useCallback(() => {
    if (!openRef.current) return;
    installSseRef.current?.close();
    const es = new EventSource(resolveApiUrl("/api/system/runtime/stream"));
    installSseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: RuntimeInstallStatus;
        };
        if (!parsed.status) return;
        setInstallStatus(parsed.status);
        if (parsed.status.status === "ready") {
          setRuntimeReady(true);
          es.close();
          installSseRef.current = null;
        } else if (parsed.status.status === "failed") {
          es.close();
          installSseRef.current = null;
        }
      } catch {
        // ignore keepalive frames
      }
    };
    es.onerror = () => {
      es.close();
      installSseRef.current = null;
    };
  }, []);

  const connectPreviewStream = useCallback(
    (sessionId: string) => {
      sseRef.current?.close();
      const url = resolveApiUrl(
        `/api/datasets/${datasetId}/items/${item.id}/upscale-preview/${sessionId}/stream`,
      );
      const es = new EventSource(url);
      sseRef.current = es;
      es.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as {
            type: string;
            status?: UpscalePreviewSessionStatus;
          };
          if (!parsed.status || !openRef.current) return;
          applySessionUpdate(parsed.status);
          if (
            parsed.type === "done" ||
            parsed.type === "error" ||
            TERMINAL_STATUSES.has(parsed.status.status)
          ) {
            es.close();
            sseRef.current = null;
          }
        } catch {
          // ignore keepalive frames
        }
      };
      es.onerror = () => {
        es.close();
        sseRef.current = null;
        void syncSessionStatus();
      };
    },
    [applySessionUpdate, datasetId, item.id, syncSessionStatus],
  );

  // Reset local preview state during render when switching items while modal is open.
  const itemSyncKey = `${open ? "1" : "0"}:${datasetId}:${item.id}`;
  const [prevItemSyncKey, setPrevItemSyncKey] = useState(itemSyncKey);
  if (itemSyncKey !== prevItemSyncKey) {
    setPrevItemSyncKey(itemSyncKey);
    if (open) {
      setSession(null);
      setLeftSourceId("original");
      setRightSourceId("original");
      setSelectedApplyModel(null);
      setHasEditedSelection(false);
      setError(null);
    }
  }

  // Load active session and runtime readiness whenever modal opens or item switches.
  useEffect(() => {
    if (!open) {
      closeStreams();
      return;
    }
    let active = true;
    sseRef.current?.close();
    sseRef.current = null;
    activeSessionRef.current = null;
    lastStatusRef.current = null;

    void Promise.all([
      api.getSystemInfo(),
      api.getMlRuntimeStatus(),
      api.getActiveUpscalePreview(datasetId, item.id),
    ])
      .then(([sys, rt, existing]) => {
        if (!active) return;
        setRuntimeReady(
          Boolean(sys.environment.torch_installed && sys.environment.spandrel_installed),
        );
        if (rt.status !== "idle") {
          setInstallStatus(rt);
          if (rt.status === "installing") {
            connectInstallStream();
          }
        }
        if (existing) {
          activeSessionRef.current = {
            datasetId,
            itemId: item.id,
            sessionId: existing.session_id,
          };
          lastStatusRef.current = existing.status;
          setSession(existing);
          onManualScaleChangeRef.current(existing.scale);
          setSelectedModels((existing.candidates ?? []).map((c) => c.model as UpscaleModelId));
          setHasEditedSelection(true);
          if (existing.status === "running") {
            connectPreviewStream(existing.session_id);
          }
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      closeStreams();
    };
  }, [open, datasetId, item.id, closeStreams, connectInstallStream, connectPreviewStream]);

  // Safety heartbeat polling + focus/visibility resync while a preview run is in progress.
  useEffect(() => {
    if (!open || session?.status !== "running") return;
    const handleResync = () => {
      if (document.visibilityState === "hidden") return;
      void syncSessionStatus();
    };
    const timer = window.setInterval(handleResync, 2000);
    window.addEventListener("focus", handleResync);
    document.addEventListener("visibilitychange", handleResync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", handleResync);
      document.removeEventListener("visibilitychange", handleResync);
    };
  }, [open, session?.status, syncSessionStatus]);

  const completedCandidates = useMemo(
    () => (session?.candidates ?? []).filter((c) => c.status === "completed"),
    [session],
  );

  const completedSet = useMemo(
    () => new Set(completedCandidates.map((c) => c.model)),
    [completedCandidates],
  );
  const effectiveRightSourceId =
    rightSourceId === "original" || completedSet.has(rightSourceId as UpscaleModelId)
      ? rightSourceId === "original" &&
        completedCandidates.length > 0 &&
        leftSourceId === "original"
        ? completedCandidates[0].model
        : rightSourceId
      : (completedCandidates[0]?.model ?? "original");

  const effectiveLeftSourceId =
    leftSourceId === "original" || completedSet.has(leftSourceId as UpscaleModelId)
      ? leftSourceId
      : "original";

  const effectiveApplyModel: UpscaleModelId | null = useMemo(() => {
    if (selectedApplyModel && completedSet.has(selectedApplyModel)) {
      return selectedApplyModel;
    }
    if (
      effectiveRightSourceId !== "original" &&
      completedSet.has(effectiveRightSourceId as UpscaleModelId)
    ) {
      return effectiveRightSourceId as UpscaleModelId;
    }
    if (
      effectiveLeftSourceId !== "original" &&
      completedSet.has(effectiveLeftSourceId as UpscaleModelId)
    ) {
      return effectiveLeftSourceId as UpscaleModelId;
    }
    return completedCandidates[0]?.model ?? null;
  }, [
    completedCandidates,
    completedSet,
    effectiveLeftSourceId,
    effectiveRightSourceId,
    selectedApplyModel,
  ]);

  const toggleModel = useCallback(
    (model: UpscaleModelId) => {
      onActivePresetChange(null);
      setHasEditedSelection(true);
      setSelectedModels((prev) => {
        const base = hasEditedSelection ? prev : defaultModels;
        if (base.includes(model)) {
          return base.filter((m) => m !== model);
        }
        if (base.length >= 4) return base;
        return [...base, model];
      });
    },
    [defaultModels, hasEditedSelection, onActivePresetChange],
  );

  const applyPreset = useCallback(
    (presetId: UpscaleTaskPresetId) => {
      if (activePresetId === presetId) {
        onActivePresetChange(null);
        return;
      }
      const preset = UPSCALE_TASK_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      onActivePresetChange(presetId);
      onManualScaleChange(null);
      setSelectedModels(pickPresetCompareModels(preset, visibleModels, 3));
      setHasEditedSelection(true);
    },
    [activePresetId, onActivePresetChange, onManualScaleChange, visibleModels],
  );

  const resetSelectionToDefaults = useCallback(() => {
    setHasEditedSelection(false);
    setSelectedModels([]);
  }, []);

  const startPreview = useCallback(async () => {
    if (effectiveSelectedModels.length === 0) return;
    setError(null);
    try {
      const started = await api.startUpscalePreview(datasetId, item.id, {
        models: effectiveSelectedModels,
        scale: effectiveScale,
      });
      activeSessionRef.current = {
        datasetId,
        itemId: item.id,
        sessionId: started.session_id,
      };
      lastStatusRef.current = started.status;
      if (!openRef.current) {
        return;
      }
      setSession(started);
      setLeftSourceId("original");
      setRightSourceId("original");
      setSelectedApplyModel(null);
      connectPreviewStream(started.session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start upscale preview");
    }
  }, [connectPreviewStream, datasetId, effectiveScale, effectiveSelectedModels, item.id]);

  const stopPreview = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active) return;
    try {
      const stopped = await api.stopUpscalePreview(
        active.datasetId,
        active.itemId,
        active.sessionId,
      );
      applySessionUpdate(stopped);
      sseRef.current?.close();
      sseRef.current = null;
      notifyActiveJobsChanged();
    } catch {
      // ignore
    }
  }, [applySessionUpdate]);

  const closeModal = useCallback(() => {
    closeStreams();
    onCloseRef.current();
  }, [closeStreams]);

  const discardSession = useCallback(async (closeAfter = false) => {
    sseRef.current?.close();
    sseRef.current = null;
    const active = activeSessionRef.current;
    activeSessionRef.current = null;
    lastStatusRef.current = null;
    setSession(null);
    setLeftSourceId("original");
    setRightSourceId("original");
    setSelectedApplyModel(null);
    if (active) {
      await api
        .discardUpscalePreview(active.datasetId, active.itemId, active.sessionId)
        .catch(() => {});
    }
    if (closeAfter) {
      onCloseRef.current();
    }
  }, []);

  const applyCandidate = useCallback(
    async (opts?: { closeAfter?: boolean }): Promise<DatasetItem | null> => {
      const closeAfter = opts?.closeAfter ?? true;
      const active = activeSessionRef.current;
      if (!active || !effectiveApplyModel || applying) return null;
      setApplying(true);
      setError(null);
      try {
        const updated = await api.applyUpscalePreview(
          active.datasetId,
          active.itemId,
          active.sessionId,
          { model: effectiveApplyModel },
        );
        activeSessionRef.current = null;
        lastStatusRef.current = null;
        sseRef.current?.close();
        sseRef.current = null;
        setSession(null);
        setLeftSourceId("original");
        setRightSourceId("original");
        setSelectedApplyModel(null);
        onItemUpdatedRef.current(updated);
        onCompletedRef.current();
        notifyProjectSummaryChanged(datasetId);
        if (closeAfter) {
          onCloseRef.current();
        }
        return updated;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save upscaled image");
        return null;
      } finally {
        setApplying(false);
      }
    },
    [applying, datasetId, effectiveApplyModel],
  );

  const handleInstallRuntime = useCallback(async () => {
    setError(null);
    try {
      const status = await api.installVlmRuntime();
      if (!openRef.current) return;
      setInstallStatus(status);
      connectInstallStream();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to install ML runtime");
    }
  }, [connectInstallStream]);

  const swapSides = useCallback(() => {
    setLeftSourceId(effectiveRightSourceId);
    setRightSourceId(effectiveLeftSourceId);
  }, [effectiveLeftSourceId, effectiveRightSourceId]);

  return {
    modelCapMap,
    selectedModels: effectiveSelectedModels,
    toggleModel,
    applyPreset,
    resetSelectionToDefaults,
    scale: effectiveScale,
    recommendedScale,
    isAutoScale: manualScale === null,
    healthEval,
    setScale,
    session,
    completedCandidates,
    leftSourceId: effectiveLeftSourceId,
    setLeftSourceId,
    rightSourceId: effectiveRightSourceId,
    setRightSourceId,
    swapSides,
    applyModel: effectiveApplyModel,
    setSelectedApplyModel,
    applying,
    error,
    runtimeReady,
    installStatus,
    handleInstallRuntime,
    startPreview,
    stopPreview,
    applyCandidate,
    discardSession,
    closeModal,
  };
}
