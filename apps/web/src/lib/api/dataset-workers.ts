import { notifyActiveJobsChanged } from "@/lib/jobs-events";
import { request } from "./client";
import type {
  AutoCropJobStatus,
  AutoCropStartRequest,
  AutotagJobStatus,
  AutotagStartRequest,
  DatasetItem,
  UpscaleJobStatus,
  UpscalePreviewApplyRequest,
  UpscalePreviewSessionStatus,
  UpscalePreviewStartRequest,
  UpscaleStartRequest,
} from "./types";

export const datasetWorkersApi = {
  // Auto-tagging
  startAutotag: async (datasetId: string, body: AutotagStartRequest) => {
    const res = await request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/start`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    notifyActiveJobsChanged();
    return res;
  },
  getAutotagStatus: (datasetId: string) =>
    request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/status`),
  stopAutotag: async (datasetId: string) => {
    const res = await request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/stop`, {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },

  // Smart Auto-Crop
  startAutoCrop: async (datasetId: string, body: AutoCropStartRequest) => {
    const res = await request<AutoCropJobStatus>(`/api/datasets/${datasetId}/autocrop/start`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    notifyActiveJobsChanged();
    return res;
  },
  getAutoCropStatus: (datasetId: string) =>
    request<AutoCropJobStatus>(`/api/datasets/${datasetId}/autocrop/status`),
  stopAutoCrop: async (datasetId: string) => {
    const res = await request<AutoCropJobStatus>(`/api/datasets/${datasetId}/autocrop/stop`, {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },

  // Upscaler
  startUpscale: async (datasetId: string, body: UpscaleStartRequest) => {
    const res = await request<UpscaleJobStatus>(`/api/datasets/${datasetId}/upscale/start`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    notifyActiveJobsChanged();
    return res;
  },
  getUpscaleStatus: (datasetId: string) =>
    request<UpscaleJobStatus>(`/api/datasets/${datasetId}/upscale/status`),
  stopUpscale: async (datasetId: string) => {
    const res = await request<UpscaleJobStatus>(`/api/datasets/${datasetId}/upscale/stop`, {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },

  // Single-photo multi-model upscale preview
  getActiveUpscalePreview: (datasetId: string, itemId: string) =>
    request<UpscalePreviewSessionStatus | null>(
      `/api/datasets/${datasetId}/items/${itemId}/upscale-preview/active`,
    ),
  startUpscalePreview: async (
    datasetId: string,
    itemId: string,
    body: UpscalePreviewStartRequest,
  ) => {
    const res = await request<UpscalePreviewSessionStatus>(
      `/api/datasets/${datasetId}/items/${itemId}/upscale-preview/start`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    notifyActiveJobsChanged();
    return res;
  },
  getUpscalePreviewStatus: (datasetId: string, itemId: string, sessionId: string) =>
    request<UpscalePreviewSessionStatus>(
      `/api/datasets/${datasetId}/items/${itemId}/upscale-preview/${sessionId}/status`,
    ),
  stopUpscalePreview: async (datasetId: string, itemId: string, sessionId: string) => {
    const res = await request<UpscalePreviewSessionStatus>(
      `/api/datasets/${datasetId}/items/${itemId}/upscale-preview/${sessionId}/stop`,
      {
        method: "POST",
      },
    );
    notifyActiveJobsChanged();
    return res;
  },
  applyUpscalePreview: async (
    datasetId: string,
    itemId: string,
    sessionId: string,
    body: UpscalePreviewApplyRequest,
  ) => {
    const res = await request<DatasetItem>(
      `/api/datasets/${datasetId}/items/${itemId}/upscale-preview/${sessionId}/apply`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    notifyActiveJobsChanged();
    return res;
  },
  discardUpscalePreview: async (datasetId: string, itemId: string, sessionId: string) => {
    await request<void>(`/api/datasets/${datasetId}/items/${itemId}/upscale-preview/${sessionId}`, {
      method: "DELETE",
    });
    notifyActiveJobsChanged();
  },
};
