import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import {
  api,
  type DatasetItem,
  resolveApiUrl,
  type RuntimeInstallStatus,
  type UpscalePreviewSessionStatus,
  type UpscaleStartRequest,
} from "@/lib/api";
import { UPSCALE_MODELS } from "./upscaleOptions";

export type UpscaleModelId = NonNullable<UpscaleStartRequest["model"]>;

interface UseUpscalePreviewSessionParams {
  open: boolean;
  datasetId: string;
  item: DatasetItem;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
  onClose: () => void;
}

/**
 * Manage multi-upscaler preview generation, SSE progress, runtime checks, and commit/discard.
 */
export function useUpscalePreviewSession({
  open,
  datasetId,
  item,
  onItemUpdated,
  onCompleted,
  onClose,
}: UseUpscalePreviewSessionParams) {
  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);
  const modelCapMap = useMemo(
    () => indexCapabilities(capabilities?.dataset.upscale_models),
    [capabilities],
  );

  const recommendedModel = useMemo(
    () => (pickRecommendedOption(UPSCALE_MODELS, modelCapMap) ?? "realesrgan_x2") as UpscaleModelId,
    [modelCapMap],
  );

  const [selectedModels, setSelectedModels] = useState<UpscaleModelId[]>([]);
  const [hasEditedSelection, setHasEditedSelection] = useState(false);
  const [scale, setScale] = useState<number>(2);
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
  const onItemUpdatedRef = useRef(onItemUpdated);
  const onCompletedRef = useRef(onCompleted);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    openRef.current = open;
    onItemUpdatedRef.current = onItemUpdated;
    onCompletedRef.current = onCompleted;
    onCloseRef.current = onClose;
  });

  const effectiveSelectedModels = useMemo(
    () => (hasEditedSelection ? selectedModels : [recommendedModel]),
    [hasEditedSelection, recommendedModel, selectedModels],
  );

  const closeStreams = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    installSseRef.current?.close();
    installSseRef.current = null;
  }, []);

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
          setSession(parsed.status);
          if (
            parsed.type === "done" ||
            parsed.type === "error" ||
            parsed.status.status === "completed" ||
            parsed.status.status === "failed" ||
            parsed.status.status === "cancelled"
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
      };
    },
    [datasetId, item.id],
  );

  useEffect(() => {
    if (!open) {
      closeStreams();
      return;
    }
    let active = true;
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
          setSession(existing);
          setScale(existing.scale);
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

  const completedCandidates = useMemo(
    () => (session?.candidates ?? []).filter((c) => c.status === "completed"),
    [session],
  );

  // Resolve valid Left / Right / Apply targets from completed candidates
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
      setHasEditedSelection(true);
      setSelectedModels((prev) => {
        const base = hasEditedSelection ? prev : [recommendedModel];
        if (base.includes(model)) {
          return base.filter((m) => m !== model);
        }
        if (base.length >= 4) return base;
        return [...base, model];
      });
    },
    [hasEditedSelection, recommendedModel],
  );

  const startPreview = useCallback(async () => {
    if (effectiveSelectedModels.length === 0) return;
    setError(null);
    try {
      const started = await api.startUpscalePreview(datasetId, item.id, {
        models: effectiveSelectedModels,
        scale,
      });
      activeSessionRef.current = {
        datasetId,
        itemId: item.id,
        sessionId: started.session_id,
      };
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
  }, [connectPreviewStream, datasetId, effectiveSelectedModels, item.id, scale]);

  const stopPreview = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active) return;
    try {
      const stopped = await api.stopUpscalePreview(
        active.datasetId,
        active.itemId,
        active.sessionId,
      );
      setSession(stopped);
      sseRef.current?.close();
      sseRef.current = null;
    } catch {
      // ignore
    }
  }, []);

  const closeModal = useCallback(() => {
    closeStreams();
    onCloseRef.current();
  }, [closeStreams]);

  const discardSession = useCallback(async (closeAfter = false) => {
    sseRef.current?.close();
    sseRef.current = null;
    const active = activeSessionRef.current;
    activeSessionRef.current = null;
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

  const applyCandidate = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active || !effectiveApplyModel || applying) return;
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
      sseRef.current?.close();
      sseRef.current = null;
      onItemUpdatedRef.current(updated);
      onCompletedRef.current();
      onCloseRef.current();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save upscaled image");
    } finally {
      setApplying(false);
    }
  }, [applying, effectiveApplyModel]);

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
    capabilities,
    hideUnsupported,
    modelCapMap,
    selectedModels: effectiveSelectedModels,
    toggleModel,
    scale,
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
