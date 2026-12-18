import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type AutotagJobStatus,
  type DatasetItem,
  type RuntimeInstallStatus,
  resolveApiUrl,
  type SystemInfoResponse,
} from "@/lib/api";

export type WorkerJobStatus = AutotagJobStatus;

interface UseDatasetWorkerJobOptions {
  open: boolean;
  datasetId: string;
  streamPath: string;
  getStatus: (datasetId: string) => Promise<WorkerJobStatus>;
  stopJob: (datasetId: string) => Promise<WorkerJobStatus>;
  isRuntimeReady: (sys: SystemInfoResponse) => boolean;
  onRuntimeDetected?: (ready: boolean) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
  pollStatusOnStreamError?: boolean;
}

export function useDatasetWorkerJob({
  open,
  datasetId,
  streamPath,
  getStatus,
  stopJob,
  isRuntimeReady,
  onRuntimeDetected,
  onItemUpdated,
  onCompleted,
  pollStatusOnStreamError = false,
}: UseDatasetWorkerJobOptions) {
  const [jobStatus, setJobStatus] = useState<WorkerJobStatus | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfoResponse | null>(null);
  const [runtimeReady, setRuntimeReady] = useState<boolean | null>(null);
  const [installStatus, setInstallStatus] = useState<RuntimeInstallStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const installSseRef = useRef<EventSource | null>(null);
  const openRef = useRef(open);
  const getStatusRef = useRef(getStatus);
  const stopJobRef = useRef(stopJob);
  const isRuntimeReadyRef = useRef(isRuntimeReady);
  const onRuntimeDetectedRef = useRef(onRuntimeDetected);
  const onItemUpdatedRef = useRef(onItemUpdated);
  const onCompletedRef = useRef(onCompleted);

  useEffect(() => {
    openRef.current = open;
    getStatusRef.current = getStatus;
    stopJobRef.current = stopJob;
    isRuntimeReadyRef.current = isRuntimeReady;
    onRuntimeDetectedRef.current = onRuntimeDetected;
    onItemUpdatedRef.current = onItemUpdated;
    onCompletedRef.current = onCompleted;
  });

  const closeStreams = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    installSseRef.current?.close();
    installSseRef.current = null;
  }, []);

  const connectStream = useCallback(() => {
    sseRef.current?.close();
    const es = new EventSource(resolveApiUrl(streamPath));
    sseRef.current = es;

    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: WorkerJobStatus;
          item?: DatasetItem | null;
        };
        if (parsed.status) setJobStatus(parsed.status);
        if (parsed.type === "item" && parsed.item) {
          onItemUpdatedRef.current(parsed.item);
        }
        if (
          parsed.type === "done" ||
          parsed.type === "error" ||
          parsed.status?.status === "completed" ||
          parsed.status?.status === "cancelled" ||
          parsed.status?.status === "failed"
        ) {
          es.close();
          sseRef.current = null;
          onCompletedRef.current();
        }
      } catch {
        // ignore keepalive frames
      }
    };

    es.onerror = () => {
      es.close();
      sseRef.current = null;
      if (pollStatusOnStreamError && openRef.current) {
        void getStatusRef
          .current(datasetId)
          .then((latest) => {
            if (!openRef.current) return;
            setJobStatus(latest);
            if (latest.status !== "running") {
              onCompletedRef.current();
            }
          })
          .catch(() => {});
      }
    };
  }, [datasetId, streamPath, pollStatusOnStreamError]);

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
        if (parsed.status) {
          setInstallStatus(parsed.status);
          if (parsed.status.status === "ready") {
            setRuntimeReady(true);
            void api
              .getSystemInfo()
              .then((freshSys) => {
                if (openRef.current) setSystemInfo(freshSys);
              })
              .catch(() => {});
            es.close();
            installSseRef.current = null;
          } else if (parsed.status.status === "failed") {
            es.close();
            installSseRef.current = null;
          }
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

  useEffect(() => {
    if (!open) {
      closeStreams();
      return;
    }

    let active = true;
    void Promise.all([
      api.getSystemInfo(),
      api.getMlRuntimeStatus(),
      getStatusRef.current(datasetId),
    ])
      .then(([sys, rt, st]) => {
        if (!active) return;
        setSystemInfo(sys);
        const ready = isRuntimeReadyRef.current(sys);
        setRuntimeReady(ready);
        onRuntimeDetectedRef.current?.(ready);
        if (rt.status !== "idle") {
          setInstallStatus(rt);
          if (rt.status === "installing") {
            connectInstallStream();
          }
        }
        setJobStatus(st.status !== "idle" ? st : null);
        if (st.status === "running") {
          connectStream();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      closeStreams();
    };
  }, [open, datasetId, connectStream, connectInstallStream, closeStreams]);

  const handleInstallRuntime = useCallback(
    async (fallbackErr = "Failed to start ML runtime install") => {
      setError(null);
      try {
        const status = await api.installVlmRuntime();
        if (!openRef.current) return;
        setInstallStatus(status);
        connectInstallStream();
      } catch (err) {
        if (!openRef.current) return;
        setError(err instanceof Error ? err.message : fallbackErr);
      }
    },
    [connectInstallStream],
  );

  const handleStop = useCallback(async () => {
    try {
      const status = await stopJobRef.current(datasetId);
      setJobStatus(status);
      sseRef.current?.close();
      sseRef.current = null;
      onCompletedRef.current();
    } catch {
      // ignore
    }
  }, [datasetId]);

  return {
    jobStatus,
    setJobStatus,
    systemInfo,
    runtimeReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  };
}
