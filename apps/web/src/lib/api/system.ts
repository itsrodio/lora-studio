import { notifyActiveJobsChanged } from "@/lib/jobs-events";
import { downloadBlobResponse, request } from "./client";
import type {
  ActiveTasksResponse,
  AppSettingsResponse,
  AppSettingsUpdate,
  DiagnosticReportRequest,
  DiagnosticReportResponse,
  HardwareCapabilitiesResponse,
  HeadlessRestartResponse,
  HeadlessUpdateStatus,
  HealthResponse,
  HfTokenRevealResponse,
  HfTokenValidationRequest,
  HfTokenValidationResponse,
  ModelDiscoveryResponse,
  ModelPathCreateRequest,
  ModelPathToggleRequest,
  ModelStorageResponse,
  ModelStorageUpdateRequest,
  RuntimeInstallStatus,
  SystemInfoResponse,
} from "./types";

export const systemApi = {
  getHealth: () => request<HealthResponse>("/api/health"),
  getSystemInfo: () => request<SystemInfoResponse>("/api/system/info"),
  getHardwareCapabilities: () => request<HardwareCapabilitiesResponse>("/api/system/capabilities"),
  generateDiagnosticReport: (body?: DiagnosticReportRequest) =>
    request<DiagnosticReportResponse>("/api/system/diagnostics/report", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  downloadDiagnosticBundle: (body?: DiagnosticReportRequest) =>
    downloadBlobResponse(
      "/api/system/diagnostics/bundle",
      body ?? {},
      "lora-studio-diagnostics.zip",
    ),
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
  getHeadlessUpdateStatus: () => request<HeadlessUpdateStatus>("/api/system/update/status"),
  checkHeadlessUpdate: () =>
    request<HeadlessUpdateStatus>("/api/system/update/check", { method: "POST" }),
  installHeadlessUpdate: () =>
    request<HeadlessUpdateStatus>("/api/system/update/install", { method: "POST" }),
  restartForHeadlessUpdate: () =>
    request<HeadlessRestartResponse>("/api/system/update/restart", { method: "POST" }),
};
