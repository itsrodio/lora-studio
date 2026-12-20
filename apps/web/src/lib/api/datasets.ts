import { buildUploadFormData, downloadBlobResponse, request, type UploadFileEntry } from "./client";
import type {
  AnalyzeDatasetResult,
  BatchCleanRequest,
  BatchReplaceRequest,
  BatchResult,
  BatchStatusRequest,
  BatchTriggerWordRequest,
  BatchUndoStatus,
  BlacklistPresetResponse,
  BucketDistributionResponse,
  CollectionImportResult,
  DatasetAnalyticsResponse,
  DatasetCreate,
  DatasetExportFolderRequest,
  DatasetExportRequest,
  DatasetExportResult,
  DatasetItem,
  DatasetItemUpdate,
  DatasetSummary,
  DatasetUpdate,
  DuplicatesResponse,
  ImageTransformRequest,
  ImportResult,
  TagFrequency,
  TagFrequencyMode,
} from "./types";

export const datasetsApi = {
  listDatasets: () => request<DatasetSummary[]>("/api/datasets"),
  getDataset: (datasetId: string) => request<DatasetSummary>(`/api/datasets/${datasetId}`),
  getBlacklistPreset: () => request<BlacklistPresetResponse>("/api/datasets/blacklist-preset"),
  createDataset: (body: DatasetCreate) =>
    request<DatasetSummary>("/api/datasets", { method: "POST", body: JSON.stringify(body) }),
  importCollection: (files: UploadFileEntry, name?: string) =>
    request<CollectionImportResult>("/api/datasets/import-collection", {
      method: "POST",
      body: buildUploadFormData(files, name),
    }),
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
  uploadImages: (datasetId: string, files: UploadFileEntry) =>
    request<ImportResult>(`/api/datasets/${datasetId}/upload`, {
      method: "POST",
      body: buildUploadFormData(files),
    }),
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
  exportDatasetZip: (datasetId: string, body: DatasetExportRequest, fallbackFilename?: string) =>
    downloadBlobResponse(
      `/api/datasets/${datasetId}/export/zip`,
      body,
      fallbackFilename ?? `${datasetId}_export.zip`,
    ),
  exportDatasetFolder: (datasetId: string, body: DatasetExportFolderRequest) =>
    request<DatasetExportResult>(`/api/datasets/${datasetId}/export/folder`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
