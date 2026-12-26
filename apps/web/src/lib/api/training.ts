import { notifyActiveJobsChanged } from "@/lib/jobs-events";
import { downloadBlobResponse, request } from "./client";
import type {
  CatalogCustomImportRequest,
  CatalogCustomImportResponse,
  CatalogStatusResponse,
  CatalogSyncResponse,
  HardwareReportResponse,
  TrainingComparisonStartRequest,
  TrainingComparisonState,
  TrainingConfig,
  TrainingEngineInstallRequest,
  TrainingEngineInstallStatus,
  TrainingEngineStatusResponse,
  TrainingJob,
  TrainingPreflightResponse,
  TrainingPresetsResponse,
  YamlPreviewResponse,
} from "./types";

export const trainingApi = {
  getTrainingPresets: () => request<TrainingPresetsResponse>("/api/training/presets"),
  getTrainingCatalogStatus: () => request<CatalogStatusResponse>("/api/training/catalog"),
  syncTrainingCatalog: () =>
    request<CatalogSyncResponse>("/api/training/catalog/sync", { method: "POST" }),
  importCustomCatalogPack: (body: CatalogCustomImportRequest) =>
    request<CatalogCustomImportResponse>("/api/training/catalog/custom", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteCustomCatalogPack: (filename: string) =>
    request<CatalogStatusResponse>(`/api/training/catalog/custom/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    }),
  preflightTrainingJob: (body: TrainingConfig) =>
    request<TrainingPreflightResponse>("/api/training/preflight", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getTrainingEngineStatus: (customPath?: string) => {
    const qs = customPath?.trim() ? `?custom_path=${encodeURIComponent(customPath.trim())}` : "";
    return request<TrainingEngineStatusResponse>(`/api/training/engine/status${qs}`);
  },
  installTrainingEngine: async (body?: TrainingEngineInstallRequest) => {
    const res = await request<TrainingEngineInstallStatus>("/api/training/engine/install", {
      method: "POST",
      body: JSON.stringify(body ?? { update: false }),
    });
    notifyActiveJobsChanged();
    return res;
  },
  stopTrainingEngineInstall: async () => {
    const res = await request<TrainingEngineInstallStatus>("/api/training/engine/stop", {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },
  previewTrainingYaml: (body: TrainingConfig) =>
    request<YamlPreviewResponse>("/api/training/preview-yaml", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listTrainingJobs: () => request<TrainingJob[]>("/api/training/jobs"),
  startTrainingJob: async (body: TrainingConfig) => {
    const res = await request<TrainingJob>("/api/training/jobs", {
      method: "POST",
      body: JSON.stringify(body),
    });
    notifyActiveJobsChanged();
    return res;
  },
  getTrainingJob: (jobId: string) => request<TrainingJob>(`/api/training/jobs/${jobId}`),
  stopTrainingJob: async (jobId: string) => {
    const res = await request<TrainingJob>(`/api/training/jobs/${jobId}/stop`, { method: "POST" });
    notifyActiveJobsChanged();
    return res;
  },
  resumeTrainingJob: async (jobId: string) => {
    const res = await request<TrainingJob>(`/api/training/jobs/${jobId}/resume`, {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },
  deleteTrainingJob: (jobId: string) =>
    request<void>(`/api/training/jobs/${jobId}`, { method: "DELETE" }),
  getTrainingHardwareReport: (jobId: string) =>
    request<HardwareReportResponse>(
      `/api/training/jobs/${encodeURIComponent(jobId)}/hardware-report`,
    ),
  exportTrainingCheckpointsZip: (jobId: string, filenames: string[]) =>
    downloadBlobResponse(
      `/api/training/jobs/${jobId}/checkpoints/export-zip`,
      { filenames },
      `${jobId}_checkpoints.zip`,
    ),
  getTrainingComparison: (jobId: string) =>
    request<TrainingComparisonState>(`/api/training/jobs/${jobId}/compare`),
  startTrainingComparison: async (jobId: string, body: TrainingComparisonStartRequest) => {
    const res = await request<TrainingComparisonState>(`/api/training/jobs/${jobId}/compare`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    notifyActiveJobsChanged();
    return res;
  },
  stopTrainingComparison: async (jobId: string) => {
    const res = await request<TrainingComparisonState>(`/api/training/jobs/${jobId}/compare/stop`, {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },
};
