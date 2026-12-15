import type { components } from "shared-types";
import { notifyActiveJobsChanged } from "@/lib/jobs-events";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type SystemInfoResponse = components["schemas"]["SystemInfoResponse"];
export type ActiveTaskInfo = components["schemas"]["ActiveTaskInfo"];
export type ActiveTasksResponse = components["schemas"]["ActiveTasksResponse"];
export type AppSettingsResponse = components["schemas"]["AppSettingsResponse"];
export type AppSettingsUpdate = components["schemas"]["AppSettingsUpdate"];
export type OptionCapability = components["schemas"]["OptionCapability"];
export type AutotagProfilePreset = components["schemas"]["AutotagProfilePreset"];
export type AutocropProfilePreset = components["schemas"]["AutocropProfilePreset"];
export type UpscaleProfilePreset = components["schemas"]["UpscaleProfilePreset"];
export type TrainingProfilePreset = components["schemas"]["TrainingProfilePreset"];
export type QualitySpeedTier = AutotagProfilePreset["tier"];
export type HardwareProfile = components["schemas"]["HardwareProfile"];
export type DatasetCapabilities = components["schemas"]["DatasetCapabilities"];
export type TrainingCapabilities = components["schemas"]["TrainingCapabilities"];
export type HardwareCapabilitiesResponse = components["schemas"]["HardwareCapabilitiesResponse"];
export type DiagnosticReportRequest = components["schemas"]["DiagnosticReportRequest"];
export type DiagnosticReportResponse = components["schemas"]["DiagnosticReportResponse"];
export type HfTokenRevealResponse = components["schemas"]["HfTokenRevealResponse"];
export type HfTokenValidationRequest = components["schemas"]["HfTokenValidationRequest"];
export type HfTokenValidationResponse = components["schemas"]["HfTokenValidationResponse"];
export type ModelSearchPath = components["schemas"]["ModelSearchPath"];
export type IndexedModelInfo = components["schemas"]["IndexedModelInfo"];
export type ModelStorageResponse = components["schemas"]["ModelStorageResponse"];
export type ModelStorageUpdateRequest = components["schemas"]["ModelStorageUpdateRequest"];
export type ModelPathCreateRequest = components["schemas"]["ModelPathCreateRequest"];
export type ModelPathToggleRequest = components["schemas"]["ModelPathToggleRequest"];
export type ModelDiscoveryResponse = components["schemas"]["ModelDiscoveryResponse"];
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
export type CollectionImportResult = components["schemas"]["CollectionImportResult"];
export type BatchTriggerWordRequest = components["schemas"]["BatchTriggerWordRequest"];
export type BatchReplaceRequest = components["schemas"]["BatchReplaceRequest"];
export type BatchCleanRequest = components["schemas"]["BatchCleanRequest"];
export type BatchStatusRequest = components["schemas"]["BatchStatusRequest"];
export type BatchPreviewSample = components["schemas"]["BatchPreviewSample"];
export type BatchResult = components["schemas"]["BatchResult"];
export type BatchUndoStatus = components["schemas"]["BatchUndoStatus"];
export type BlacklistPresetResponse = components["schemas"]["BlacklistPresetResponse"];
export type TagFrequency = components["schemas"]["TagFrequency"];
export type TagFrequencyMode = "tags" | "words" | "bigrams";
export type BucketDistributionResponse = components["schemas"]["BucketDistributionResponse"];
export type DuplicatesResponse = components["schemas"]["DuplicatesResponse"];
export type DuplicateGroup = components["schemas"]["DuplicateGroup"];
export type DuplicateItemInfo = components["schemas"]["DuplicateItemInfo"];
export type AnalyzeDatasetResult = components["schemas"]["AnalyzeDatasetResult"];
export type DatasetAnalyticsResponse = components["schemas"]["DatasetAnalyticsResponse"];
export type HealthWarning = components["schemas"]["HealthWarning"];
export type DatasetExportRequest = components["schemas"]["DatasetExportRequest"];
export type DatasetExportFolderRequest = components["schemas"]["DatasetExportFolderRequest"];
export type DatasetExportResult = components["schemas"]["DatasetExportResult"];
export type AutotagStartRequest = components["schemas"]["AutotagStartRequest"];
export type AutotagJobStatus = components["schemas"]["AutotagJobStatus"];
export type AutoCropStartRequest = components["schemas"]["AutoCropStartRequest"];
export type AutoCropJobStatus = components["schemas"]["AutoCropJobStatus"];
export type UpscaleStartRequest = components["schemas"]["UpscaleStartRequest"];
export type UpscaleJobStatus = components["schemas"]["UpscaleJobStatus"];
export type TrainingConfig = components["schemas"]["TrainingConfig"];
export type BaseModelCacheStatus = components["schemas"]["BaseModelCacheStatus"];
export type TrainingPreflightCheck = components["schemas"]["TrainingPreflightCheck"];
export type TrainingPreflightResponse = components["schemas"]["TrainingPreflightResponse"];
export type DiagnosisAction = components["schemas"]["DiagnosisAction"];
export type TrainingDiagnosis = components["schemas"]["TrainingDiagnosis"];
export type TrainingEngineHealth = components["schemas"]["TrainingEngineHealth"];
export type TrainingEngineInstallRequest = components["schemas"]["TrainingEngineInstallRequest"];
export type TrainingEngineInstallStatus = components["schemas"]["TrainingEngineInstallStatus"];
export type TrainingEngineStatusResponse = components["schemas"]["TrainingEngineStatusResponse"];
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

async function parseErrorDetail(response: Response): Promise<string> {
  const fallback = `HTTP ${response.status}`;
  try {
    const data = (await response.json()) as {
      detail?: string | Array<{ msg?: string; loc?: Array<string | number> }>;
    };
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail;
    }
    if (Array.isArray(data.detail) && data.detail.length > 0) {
      const messages = data.detail
        .map((entry) => {
          const msg = typeof entry?.msg === "string" ? entry.msg : "";
          const field = Array.isArray(entry?.loc) ? entry.loc[entry.loc.length - 1] : undefined;
          return field && msg ? `${String(field)}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (messages.length > 0) {
        return messages.join("; ");
      }
    }
  } catch {
    // keep status fallback
  }
  return fallback;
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
    throw new ApiError(response.status, await parseErrorDetail(response));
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
  getHardwareCapabilities: () => request<HardwareCapabilitiesResponse>("/api/system/capabilities"),
  generateDiagnosticReport: (body?: DiagnosticReportRequest) =>
    request<DiagnosticReportResponse>("/api/system/diagnostics/report", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  downloadDiagnosticBundle: async (
    body?: DiagnosticReportRequest,
  ): Promise<{ filename: string; size: number }> => {
    const response = await fetch(resolveApiUrl("/api/system/diagnostics/bundle"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!response.ok) {
      throw new ApiError(response.status, await parseErrorDetail(response));
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename\*?=(?:UTF-8''|")?([^";\n]+)/i.exec(disposition);
    let filename = "lora-studio-diagnostics.zip";
    if (match?.[1]) {
      const rawName = match[1].replace(/"/g, "").trim();
      try {
        filename = decodeURIComponent(rawName);
      } catch {
        filename = rawName;
      }
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return { filename, size: blob.size };
  },
  getActiveTasks: () => request<ActiveTasksResponse>("/api/system/active-tasks"),
  stopActiveTasks: async () => {
    const res = await request<ActiveTasksResponse>("/api/system/stop-active-tasks", {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },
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
  getModelStorage: () => request<ModelStorageResponse>("/api/system/models/storage"),
  updateModelStorage: (body: ModelStorageUpdateRequest) =>
    request<ModelStorageResponse>("/api/system/models/storage", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  addModelPath: (body: ModelPathCreateRequest) =>
    request<ModelStorageResponse>("/api/system/models/paths", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  toggleModelPath: (pathId: string, body: ModelPathToggleRequest) =>
    request<ModelStorageResponse>(`/api/system/models/paths/${encodeURIComponent(pathId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  removeModelPath: (pathId: string) =>
    request<ModelStorageResponse>(`/api/system/models/paths/${encodeURIComponent(pathId)}`, {
      method: "DELETE",
    }),
  discoverModelPaths: () =>
    request<ModelDiscoveryResponse>("/api/system/models/discover", { method: "POST" }),
  scanModelPaths: () =>
    request<ModelStorageResponse>("/api/system/models/scan", { method: "POST" }),
  getMlRuntimeStatus: () => request<RuntimeInstallStatus>("/api/system/runtime/status"),
  installVlmRuntime: async () => {
    const res = await request<RuntimeInstallStatus>("/api/system/runtime/install-vlm", {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },
  stopVlmRuntimeInstall: async () => {
    const res = await request<RuntimeInstallStatus>("/api/system/runtime/stop", {
      method: "POST",
    });
    notifyActiveJobsChanged();
    return res;
  },

  // Datasets
  listDatasets: () => request<DatasetSummary[]>("/api/datasets"),
  getBlacklistPreset: () => request<BlacklistPresetResponse>("/api/datasets/blacklist-preset"),
  createDataset: (body: DatasetCreate) =>
    request<DatasetSummary>("/api/datasets", { method: "POST", body: JSON.stringify(body) }),
  importCollection: (
    files: FileList | File[] | Array<{ file: File; relativePath?: string }>,
    name?: string,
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
    if (name && name.trim()) {
      formData.append("name", name.trim());
    }
    return request<CollectionImportResult>("/api/datasets/import-collection", {
      method: "POST",
      body: formData,
    });
  },
  importCollectionPaths: (paths: string[], name?: string) =>
    request<CollectionImportResult>("/api/datasets/import-collection-paths", {
      method: "POST",
      body: JSON.stringify({ paths, name: name?.trim() || undefined }),
    }),
  updateDataset: (datasetId: string, body: DatasetUpdate) =>
    request<DatasetSummary>(`/api/datasets/${datasetId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteDataset: (datasetId: string) =>
    request<void>(`/api/datasets/${datasetId}`, { method: "DELETE" }),

  listItems: (
    datasetId: string,
    params?: {
      search?: string;
      tag?: string;
      status?: string;
      quality_filter?: string;
      sort_by?: string;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.tag) qs.set("tag", params.tag);
    if (params?.status) qs.set("status", params.status);
    if (params?.quality_filter && params.quality_filter !== "all") {
      qs.set("quality_filter", params.quality_filter);
    }
    if (params?.sort_by && params.sort_by !== "default") {
      qs.set("sort_by", params.sort_by);
    }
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
  batchSetItemStatus: (datasetId: string, body: BatchStatusRequest) =>
    request<BatchResult>(`/api/datasets/${datasetId}/items/status`, {
      method: "POST",
      body: JSON.stringify(body),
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
  batchCleanCaptions: (datasetId: string, body: BatchCleanRequest) =>
    request<BatchResult>(`/api/datasets/${datasetId}/batch/clean`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getBatchUndoStatus: (datasetId: string) =>
    request<BatchUndoStatus>(`/api/datasets/${datasetId}/batch/undo-status`),
  undoBatchCaptions: (datasetId: string) =>
    request<BatchResult>(`/api/datasets/${datasetId}/batch/undo`, { method: "POST" }),
  getDatasetTags: (datasetId: string, mode: TagFrequencyMode = "tags") =>
    request<TagFrequency[]>(`/api/datasets/${datasetId}/tags?mode=${encodeURIComponent(mode)}`),
  getDatasetBuckets: (datasetId: string) =>
    request<BucketDistributionResponse>(`/api/datasets/${datasetId}/buckets`),
  analyzeDatasetQuality: (datasetId: string, force = false) =>
    request<AnalyzeDatasetResult>(`/api/datasets/${datasetId}/analyze?force=${force}`, {
      method: "POST",
    }),
  getDatasetDuplicates: (datasetId: string, threshold = 8) =>
    request<DuplicatesResponse>(`/api/datasets/${datasetId}/duplicates?threshold=${threshold}`),
  getDatasetAnalytics: (datasetId: string) =>
    request<DatasetAnalyticsResponse>(`/api/datasets/${datasetId}/analytics`),
  exportDatasetZip: async (
    datasetId: string,
    body: DatasetExportRequest,
    fallbackFilename?: string,
  ): Promise<{ filename: string; size: number }> => {
    const response = await fetch(resolveApiUrl(`/api/datasets/${datasetId}/export/zip`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new ApiError(response.status, await parseErrorDetail(response));
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename\*?=(?:UTF-8''|")?([^";\n]+)/i.exec(disposition);
    let filename = fallbackFilename ?? `${datasetId}_export.zip`;
    if (match?.[1]) {
      const rawName = match[1].replace(/"/g, "").trim();
      try {
        filename = decodeURIComponent(rawName);
      } catch {
        filename = rawName;
      }
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return { filename, size: blob.size };
  },
  exportDatasetFolder: (datasetId: string, body: DatasetExportFolderRequest) =>
    request<DatasetExportResult>(`/api/datasets/${datasetId}/export/folder`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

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

  // Training
  getTrainingPresets: () => request<TrainingPresetsResponse>("/api/training/presets"),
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
};
