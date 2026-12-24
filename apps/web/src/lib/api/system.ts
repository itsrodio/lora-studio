import { notifyActiveJobsChanged } from "@/lib/jobs-events";
import { downloadBlobResponse, request } from "./client";
import type {
  ActiveTasksResponse,
  AppSettingsResponse,
  AppSettingsUpdate,
  AuthSessionResponse,
  DiagnosticReportRequest,
  DiagnosticReportResponse,
  HardwareCapabilitiesResponse,
  HeadlessRestartResponse,
  HeadlessUpdateStatus,
  HealthResponse,
  HfTokenRevealResponse,
  HfTokenValidationRequest,
  HfTokenValidationResponse,
  HostAccessRotateResponse,
  HostAccessStatusResponse,
  HostAccessTokenRevealResponse,
  ModelDiscoveryResponse,
  ModelPathCreateRequest,
  ModelPathToggleRequest,
  ModelStorageResponse,
  ModelStorageUpdateRequest,
  ReleaseInfoResponse,
  RemoteServerConfigResponse,
  RemoteServerConfigUpdate,
  RemoteServerProbeRequest,
  RemoteServerProbeResponse,
  RemoteServerUpdateRequest,
  RemoteServerUpdateResponse,
  RemoteTokenRevealResponse,
  RuntimeInstallStatus,
  SystemInfoResponse,
} from "./types";

export const systemApi = {
  getHealth: () => request<HealthResponse>("/api/health"),
  getAuthSession: () => request<AuthSessionResponse>("/api/auth/session"),
  createAuthSession: (token?: string) =>
    request<AuthSessionResponse>("/api/auth/session", {
      method: "POST",
      body: JSON.stringify(token ? { token } : {}),
    }),
  deleteAuthSession: () => request<AuthSessionResponse>("/api/auth/session", { method: "DELETE" }),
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
  getUpdateReleaseInfo: (tag: string, mode: "desktop" | "headless" | "web" = "desktop") =>
    request<ReleaseInfoResponse>(
      `/api/system/update/release-info?tag=${encodeURIComponent(tag)}&mode=${encodeURIComponent(mode)}`,
    ),
  getRemoteServerConfig: () => request<RemoteServerConfigResponse>("/api/system/remote"),
  updateRemoteServerConfig: (body: RemoteServerConfigUpdate) =>
    request<RemoteServerConfigResponse>("/api/system/remote", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  probeRemoteServer: (body?: RemoteServerProbeRequest) =>
    request<RemoteServerProbeResponse>("/api/system/remote/probe", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  updateRemoteServer: (body?: RemoteServerUpdateRequest) =>
    request<RemoteServerUpdateResponse>("/api/system/remote/update", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  revealRemoteServerToken: () => request<RemoteTokenRevealResponse>("/api/system/remote/token"),
  getHostAccessStatus: () => request<HostAccessStatusResponse>("/api/system/remote/host"),
  revealHostAccessToken: () =>
    request<HostAccessTokenRevealResponse>("/api/system/remote/host/reveal"),
  rotateHostAccessToken: () =>
    request<HostAccessRotateResponse>("/api/system/remote/host/token", { method: "POST" }),
  revokeHostAccessToken: () =>
    request<HostAccessStatusResponse>("/api/system/remote/host/token", { method: "DELETE" }),
};
