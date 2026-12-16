import { useEffect } from "react";
import { api, type DatasetItem, resolveApiUrl } from "@/lib/api";
import { ACTIVE_JOBS_CHANGED_EVENT, notifyActiveJobsChanged } from "@/lib/jobs-events";

interface UseDatasetLiveStreamsParams {
  activeDatasetId: string | null;
  isActiveTab: boolean;
  applyLiveItemUpdate: (datasetId: string, updated: DatasetItem) => void;
  bumpImageRevision: (itemId: string) => void;
  loadDatasets: () => Promise<void>;
  loadDatasetContents: (datasetId: string) => Promise<void>;
}

/**
 * Keep background auto-tag, auto-crop, and upscale SSE streams synchronized with the active dataset.
 */
export function useDatasetLiveStreams({
  activeDatasetId,
  isActiveTab,
  applyLiveItemUpdate,
  bumpImageRevision,
  loadDatasets,
  loadDatasetContents,
}: UseDatasetLiveStreamsParams) {
  useEffect(() => {
    if (!activeDatasetId || !isActiveTab) return;
    let active = true;
    const streams: Record<"autotag" | "autocrop" | "upscale", EventSource | null> = {
      autotag: null,
      autocrop: null,
      upscale: null,
    };

    const attachKind = (kind: "autotag" | "autocrop" | "upscale", st: { status?: string }) => {
      if (!active || st.status !== "running" || streams[kind]) return;
      const es = new EventSource(resolveApiUrl(`/api/datasets/${activeDatasetId}/${kind}/stream`));
      streams[kind] = es;
      es.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as {
            type: string;
            status?: { status?: string };
            item?: DatasetItem | null;
          };
          if (parsed.type === "item" && parsed.item) {
            applyLiveItemUpdate(activeDatasetId, parsed.item);
            if (kind === "upscale") {
              bumpImageRevision(parsed.item.id);
            }
          }
          if (
            parsed.type === "done" ||
            parsed.type === "error" ||
            parsed.status?.status === "completed" ||
            parsed.status?.status === "cancelled" ||
            parsed.status?.status === "failed"
          ) {
            es.close();
            streams[kind] = null;
            notifyActiveJobsChanged();
            void loadDatasets();
            void loadDatasetContents(activeDatasetId);
          }
        } catch {
          // ignore keepalive
        }
      };
      es.onerror = () => {
        es.close();
        streams[kind] = null;
      };
    };

    const pollRunning = () => {
      if (!streams.autotag) {
        void api
          .getAutotagStatus(activeDatasetId)
          .then((st) => attachKind("autotag", st))
          .catch(() => {});
      }
      if (!streams.autocrop) {
        void api
          .getAutoCropStatus(activeDatasetId)
          .then((st) => attachKind("autocrop", st))
          .catch(() => {});
      }
      if (!streams.upscale) {
        void api
          .getUpscaleStatus(activeDatasetId)
          .then((st) => attachKind("upscale", st))
          .catch(() => {});
      }
    };

    pollRunning();
    const timer = window.setInterval(pollRunning, 3000);
    window.addEventListener(ACTIVE_JOBS_CHANGED_EVENT, pollRunning);

    return () => {
      active = false;
      streams.autotag?.close();
      streams.autocrop?.close();
      streams.upscale?.close();
      window.clearInterval(timer);
      window.removeEventListener(ACTIVE_JOBS_CHANGED_EVENT, pollRunning);
    };
  }, [
    activeDatasetId,
    applyLiveItemUpdate,
    bumpImageRevision,
    isActiveTab,
    loadDatasetContents,
    loadDatasets,
  ]);
}
