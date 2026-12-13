import type { components } from "shared-types";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type SystemInfoResponse = components["schemas"]["SystemInfoResponse"];
export type ActiveTaskInfo = components["schemas"]["ActiveTaskInfo"];
export type ActiveTasksResponse = components["schemas"]["ActiveTasksResponse"];
export type AppSettingsResponse = components["schemas"]["AppSettingsResponse"];
export type AppSettingsUpdate = components["schemas"]["AppSettingsUpdate"];
export type HfTokenRevealResponse = components["schemas"]["HfTokenRevealResponse"];
export type HfTokenValidationRequest = components["schemas"]["HfTokenValidationRequest"];
export type HfTokenValidationResponse = components["schemas"]["HfTokenValidationResponse"];
export type RuntimeInstallStatus = components["schemas"]["RuntimeInstallStatus"];
export type GpuInfo = components["schemas"]["GpuInfo"];
export type DatasetSummary = components["schemas"]["DatasetSummary"];
export type DatasetCreate = components["schemas"]["DatasetCreate"];
export type DatasetUpdate = components["schemas"]["DatasetUpdate"];
export type DatasetItem = components["schemas"]["DatasetItem"];
export type DatasetItemUpdate = components["schemas"]["DatasetItemUpdate"];
export type ImageTransformRequest = components["schemas"]["ImageTransformRequest"];
export type ImageTransformOperation = ImageTransformRequest["operation"];
export type CropBox = components["schemas"]["CropBox"];
export type ImportResult = components["schemas"]["ImportResult"];
export type BatchTriggerWordRequest = components["schemas"]["BatchTriggerWordRequest"];
export type BatchReplaceRequest = components["schemas"]["BatchReplaceRequest"];
export type BatchResult = components["schemas"]["BatchResult"];
export type TagFrequency = components["schemas"]["TagFrequency"];
export type BucketDistributionResponse = components["schemas"]["BucketDistributionResponse"];
export type AutotagStartRequest = components["schemas"]["AutotagStartRequest"];
export type AutotagJobStatus = components["schemas"]["AutotagJobStatus"];
export type TrainingConfig = components["schemas"]["TrainingConfig"];
export type TrainingPresetsResponse = components["schemas"]["TrainingPresetsResponse"];
export type VramPreset = components["schemas"]["VramPreset"];
export type BaseModelOption = components["schemas"]["BaseModelOption"];
export type YamlPreviewResponse = components["schemas"]["YamlPreviewResponse"];
export type TrainingJob = components["schemas"]["TrainingJob"];
export type TrainingMetricPoint = components["schemas"]["TrainingMetricPoint"];
export type SampleImage = components["schemas"]["SampleImage"];

let apiBaseUrl =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8000" : "");

export function setApiBaseUrl(url: string): void {
  apiBaseUrl = url.replace(/\/+$/, "");
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function resolveApiUrl(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `${apiBaseUrl}${path}`;
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(resolveApiUrl(path), {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const data = (await response.json()) as { detail?: string };
      if (data.detail) {
        detail = data.detail;
      }
    } catch {
      // keep status fallback
    }
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const api = {
  // System
  getHealth: () => request<HealthResponse>("/api/health"),
  getSystemInfo: () => request<SystemInfoResponse>("/api/system/info"),
  getActiveTasks: () => request<ActiveTasksResponse>("/api/system/active-tasks"),
  stopActiveTasks: () =>
    request<ActiveTasksResponse>("/api/system/stop-active-tasks", { method: "POST" }),
  getAppSettings: () => request<AppSettingsResponse>("/api/system/settings"),
  revealHfToken: () => request<HfTokenRevealResponse>("/api/system/settings/hf-token"),
  validateHfToken: (body: HfTokenValidationRequest) =>
    request<HfTokenValidationResponse>("/api/system/settings/validate-hf-token", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateAppSettings: (body: AppSettingsUpdate) =>
    request<AppSettingsResponse>("/api/system/settings", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  getMlRuntimeStatus: () => request<RuntimeInstallStatus>("/api/system/runtime/status"),
  installVlmRuntime: () =>
    request<RuntimeInstallStatus>("/api/system/runtime/install-vlm", { method: "POST" }),

  // Datasets
  listDatasets: () => request<DatasetSummary[]>("/api/datasets"),
  createDataset: (body: DatasetCreate) =>
    request<DatasetSummary>("/api/datasets", { method: "POST", body: JSON.stringify(body) }),
  updateDataset: (datasetId: string, body: DatasetUpdate) =>
    request<DatasetSummary>(`/api/datasets/${datasetId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteDataset: (datasetId: string) =>
    request<void>(`/api/datasets/${datasetId}`, { method: "DELETE" }),

  listItems: (datasetId: string, params?: { search?: string; tag?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.tag) qs.set("tag", params.tag);
    if (params?.status) qs.set("status", params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<DatasetItem[]>(`/api/datasets/${datasetId}/items${suffix}`);
  },
  importFolder: (datasetId: string, folderPath: string, recursive: boolean) =>
    request<ImportResult>(`/api/datasets/${datasetId}/import-folder`, {
      method: "POST",
      body: JSON.stringify({ folder_path: folderPath, recursive }),
    }),
  importPaths: (datasetId: string, paths: string[], recursive = true) =>
    request<ImportResult>(`/api/datasets/${datasetId}/import-paths`, {
      method: "POST",
      body: JSON.stringify({ paths, recursive }),
    }),
  uploadImages: (
    datasetId: string,
    files: FileList | File[] | Array<{ file: File; relativePath?: string }>,
  ) => {
    const formData = new FormData();
    const list = files instanceof FileList ? Array.from(files) : files;
    for (const entry of list) {
      if (entry instanceof File) {
        formData.append("files", entry, entry.webkitRelativePath || entry.name);
      } else {
        formData.append("files", entry.file, entry.relativePath || entry.file.name);
      }
    }
    return request<ImportResult>(`/api/datasets/${datasetId}/upload`, {
      method: "POST",
      body: formData,
    });
  },
  getItem: (datasetId: string, itemId: string) =>
    request<DatasetItem>(`/api/datasets/${datasetId}/items/${itemId}`),
  updateItem: (datasetId: string, itemId: string, body: DatasetItemUpdate) =>
    request<DatasetItem>(`/api/datasets/${datasetId}/items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  transformItem: (datasetId: string, itemId: string, body: ImageTransformRequest) =>
    request<DatasetItem>(`/api/datasets/${datasetId}/items/${itemId}/transform`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteItems: (datasetId: string, itemIds: string[]) =>
    request<BatchResult>(`/api/datasets/${datasetId}/items/delete`, {
      method: "POST",
      body: JSON.stringify({ item_ids: itemIds }),
    }),
  batchTriggerWord: (datasetId: string, body: BatchTriggerWordRequest) =>
    request<BatchResult>(`/api/datasets/${datasetId}/batch/trigger-word`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  batchFindReplace: (datasetId: string, body: BatchReplaceRequest) =>
    request<BatchResult>(`/api/datasets/${datasetId}/batch/replace`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getDatasetTags: (datasetId: string) => request<TagFrequency[]>(`/api/datasets/${datasetId}/tags`),
  getDatasetBuckets: (datasetId: string) =>
    request<BucketDistributionResponse>(`/api/datasets/${datasetId}/buckets`),

  // Auto-tagging
  startAutotag: (datasetId: string, body: AutotagStartRequest) =>
    request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/start`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getAutotagStatus: (datasetId: string) =>
    request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/status`),
  stopAutotag: (datasetId: string) =>
    request<AutotagJobStatus>(`/api/datasets/${datasetId}/autotag/stop`, { method: "POST" }),

  // Training
  getTrainingPresets: () => request<TrainingPresetsResponse>("/api/training/presets"),
  previewTrainingYaml: (body: TrainingConfig) =>
    request<YamlPreviewResponse>("/api/training/preview-yaml", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listTrainingJobs: () => request<TrainingJob[]>("/api/training/jobs"),
  startTrainingJob: (body: TrainingConfig) =>
    request<TrainingJob>("/api/training/jobs", { method: "POST", body: JSON.stringify(body) }),
  getTrainingJob: (jobId: string) => request<TrainingJob>(`/api/training/jobs/${jobId}`),
  stopTrainingJob: (jobId: string) =>
    request<TrainingJob>(`/api/training/jobs/${jobId}/stop`, { method: "POST" }),
  deleteTrainingJob: (jobId: string) =>
    request<void>(`/api/training/jobs/${jobId}`, { method: "DELETE" }),
};
