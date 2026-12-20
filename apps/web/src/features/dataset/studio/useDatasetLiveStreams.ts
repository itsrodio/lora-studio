import { useEffect } from "react";
import { api, type DatasetItem, type ProjectModality, resolveApiUrl } from "@/lib/api";
import { ACTIVE_JOBS_CHANGED_EVENT, notifyActiveJobsChanged } from "@/lib/jobs-events";

type StreamKind =
  | "autotag"
  | "autocrop"
  | "upscale"
  | "video-split"
  | "video-fps"
  | "video-caption";

interface UseDatasetLiveStreamsParams {
  activeDatasetId: string | null;
  modality?: ProjectModality;
  isActiveTab: boolean;
  applyLiveItemUpdate: (datasetId: string, updated: DatasetItem) => void;
  bumpImageRevision: (itemId: string) => void;
  loadDatasets: () => Promise<void>;
  loadDatasetContents: (datasetId: string) => Promise<void>;
}

/**
 * Keep background dataset worker SSE streams synchronized with the active project.
 */
export function useDatasetLiveStreams({
  activeDatasetId,
  modality = "image",
  isActiveTab,
  applyLiveItemUpdate,
  bumpImageRevision,
  loadDatasets,
  loadDatasetContents,
}: UseDatasetLiveStreamsParams) {
  useEffect(() => {
    if (!activeDatasetId || !isActiveTab) return;
    let active = true;
    const streams: Partial<Record<StreamKind, EventSource | null>> = {};

    const attachKind = (kind: StreamKind, st: { status?: string }) => {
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
            if (kind === "upscale" || kind === "video-fps") {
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
      if (modality === "video") {
        if (!streams["video-split"]) {
          void api
            .getVideoSplitStatus(activeDatasetId)
            .then((st) => attachKind("video-split", st))
            .catch(() => {});
        }
        if (!streams["video-fps"]) {
          void api
            .getVideoFpsStatus(activeDatasetId)
            .then((st) => attachKind("video-fps", st))
            .catch(() => {});
        }
        if (!streams["video-caption"]) {
          void api
            .getVideoCaptionStatus(activeDatasetId)
            .then((st) => attachKind("video-caption", st))
            .catch(() => {});
        }
        return;
      }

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
      for (const es of Object.values(streams)) {
        es?.close();
      }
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
    modality,
  ]);
}
