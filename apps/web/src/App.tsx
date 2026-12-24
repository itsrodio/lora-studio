import { cn } from "cn";
import { Activity, FolderKanban, RefreshCw, Settings, WifiOff } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ActiveJobsDock } from "@/components/ActiveJobsDock";
import type { DatasetTaskAction } from "@/components/active-jobs/task-dock-helpers";
import { AuthUnlockCard } from "@/components/AuthUnlockCard";
import { BrandMark } from "@/components/BrandMark";
import { CloseGuardDialog } from "@/components/CloseGuardDialog";
import { HardwareBar } from "@/components/HardwareBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectHeaderBreadcrumb } from "@/features/project/ProjectHeaderBreadcrumb";
import { ProjectStepper } from "@/features/project/ProjectStepper";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useRemoteServerStatus } from "@/hooks/useRemoteServerStatus";
import {
  api,
  type DatasetSummary,
  getApiAuthToken,
  getApiBaseUrl,
  type SystemInfoResponse,
} from "@/lib/api";
import { isHeadlessWebRuntime, useBackendLifecycle } from "@/lib/backend-lifecycle";
import { useTauriExternalLinks } from "@/lib/external-links";
import { getGpuVendorTheme } from "@/lib/gpu-theme";
import { PROJECT_SUMMARY_CHANGED_EVENT, type ProjectSummaryChangedDetail } from "@/lib/jobs-events";
import { hadInitialLegacySystemRoute, projectRoute, useStudioRoute } from "@/lib/router";
import { useTheme } from "@/lib/theme";
import { useAppUpdater } from "@/lib/updater";
import { toggleRightInspector } from "@/lib/workspace-layout";

const DatasetStudio = lazy(() =>
  import("@/features/dataset/DatasetStudio").then((m) => ({ default: m.DatasetStudio })),
);
const TrainingStudio = lazy(() =>
  import("@/features/training/TrainingStudio").then((m) => ({ default: m.TrainingStudio })),
);
const ProjectExportView = lazy(() =>
  import("@/features/project/ProjectExportView").then((m) => ({ default: m.ProjectExportView })),
);
const SettingsModal = lazy(() =>
  import("@/features/settings/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const SystemDiagnosticsDrawer = lazy(() =>
  import("@/features/dashboard/SystemDiagnosticsDrawer").then((m) => ({
    default: m.SystemDiagnosticsDrawer,
  })),
);

function WorkspaceFallback() {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
      <Spinner className="size-4 text-primary" />
      <span>Loading workspace...</span>
    </div>
  );
}

export default function App() {
  useTauriExternalLinks();
  const { status: backendStatus, retry, unlock } = useBackendLifecycle();
  const { route, navigate } = useStudioRoute();
  const activeProjectId = route.view === "project" ? route.projectId : null;
  const activeStep = route.view === "project" ? route.step : null;
  const isDatasetViewport =
    route.view === "projects" || activeStep === "data" || activeStep === "prepare";
  const isTrainingViewport = activeStep === "train";
  const isExportViewport = activeStep === "export";

  const [activeProject, setActiveProject] = useState<DatasetSummary | null>(null);
  const [projects, setProjects] = useState<DatasetSummary[]>([]);
  const [systemInfo, setSystemInfo] = useState<SystemInfoResponse | null>(null);
  const { theme, setTheme, resolvedTheme, systemTheme } = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsScope, setSettingsScope] = useState<SettingsScope>("general");
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [systemDrawerOpen, setSystemDrawerOpen] = useState<boolean>(() =>
    hadInitialLegacySystemRoute(),
  );
  const [datasetTaskAction, setDatasetTaskAction] = useState<DatasetTaskAction | null>(null);
  const [datasetVisited, setDatasetVisited] = useState(() => isDatasetViewport);
  const [trainingVisited, setTrainingVisited] = useState(() => isTrainingViewport);

  if (isDatasetViewport && !datasetVisited) {
    setDatasetVisited(true);
  }
  if (isTrainingViewport && !trainingVisited) {
    setTrainingVisited(true);
  }

  const refreshActiveProject = useCallback(async (projectId: string) => {
    try {
      const ds = await api.getDataset(projectId);
      setActiveProject(ds);
    } catch {
      // handled via studio route validation
    }
  }, []);

  useEffect(() => {
    if (backendStatus.state !== "ready") {
      return;
    }
    let cancelled = false;
    void api
      .listDatasets()
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch(() => {
        // ignore transient error
      });
    return () => {
      cancelled = true;
    };
  }, [backendStatus.state, activeProjectId]);

  useEffect(() => {
    if (backendStatus.state !== "ready" || !activeProjectId) {
      return;
    }
    if (isDatasetViewport && activeProject?.id === activeProjectId) {
      return;
    }
    let cancelled = false;
    void api
      .getDataset(activeProjectId)
      .then((ds) => {
        if (!cancelled) setActiveProject(ds);
      })
      .catch(() => {
        // ignore transient error
      });
    return () => {
      cancelled = true;
    };
  }, [
    backendStatus.state,
    activeProjectId,
    isDatasetViewport,
    isTrainingViewport,
    isExportViewport,
    activeProject?.id,
  ]);

  useEffect(() => {
    if (backendStatus.state !== "ready") {
      return;
    }
    const handleProjectSummaryChanged = (event: Event) => {
      const detail = (event as CustomEvent<ProjectSummaryChangedDetail>).detail;
      const changedProjectId = detail?.projectId;
      void api
        .listDatasets()
        .then((list) => setProjects(list))
        .catch(() => {
          // ignore transient error
        });
      if (activeProjectId && (!changedProjectId || changedProjectId === activeProjectId)) {
        void refreshActiveProject(activeProjectId);
      }
    };
    window.addEventListener(PROJECT_SUMMARY_CHANGED_EVENT, handleProjectSummaryChanged);
    return () => {
      window.removeEventListener(PROJECT_SUMMARY_CHANGED_EVENT, handleProjectSummaryChanged);
    };
  }, [backendStatus.state, activeProjectId, refreshActiveProject]);

  useEffect(() => {
    if (route.view === "projects") {
      document.title = "Projects — LoRA Studio";
    } else if (activeStep === "train") {
      document.title = activeProject
        ? `${activeProject.name} · Train — LoRA Studio`
        : "Training Studio — LoRA Studio";
    } else if (activeStep === "export") {
      document.title = activeProject
        ? `${activeProject.name} · Export — LoRA Studio`
        : "Test & Export — LoRA Studio";
    }
  }, [route.view, activeStep, activeProject]);

  const clearDatasetTaskAction = useCallback(() => {
    setDatasetTaskAction(null);
  }, []);

  const openSettings = useCallback((scope: SettingsScope = "general") => {
    setSettingsScope(scope);
    setSettingsOpen(true);
  }, []);

  const updater = useAppUpdater({
    backendReady: backendStatus.state === "ready",
    onOpenUpdatesSettings: () => openSettings("updates"),
  });
  const headlessWeb = isHeadlessWebRuntime();
  const remoteStatus = useRemoteServerStatus(
    backendStatus.state === "ready" && !headlessWeb,
    settingsVersion,
  );

  const hasUpdateAvailable =
    updater.status === "available" || updater.status === "ready-to-restart";

  const fetchSystemInfo = useCallback(async () => {
    try {
      const info = await api.getSystemInfo();
      setSystemInfo(info);
    } catch {
      // handled via lifecycle status
    }
  }, []);

  // Suppress native browser context menu on non-editable surfaces (custom shadcn ContextMenus handle right-click)
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          Boolean(target.closest("input, textarea, [contenteditable='true']")));
      if (!isEditable) {
        e.preventDefault();
      }
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Global desktop shortcuts: Ctrl/Cmd+B toggles inspector panel, Ctrl/Cmd+, opens Studio Settings
  useEffect(() => {
    const canToggleInspector =
      route.view === "project" &&
      ((route.step === "data" && !route.itemId) || route.step === "prepare");
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        if (e.key.toLowerCase() === "b" && canToggleInspector) {
          e.preventDefault();
          toggleRightInspector();
        } else if (e.key === ",") {
          e.preventDefault();
          openSettings("general");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openSettings, route]);

  // Connect to live WebSocket telemetry when backend is ready, with HTTP polling fallback
  useEffect(() => {
    if (backendStatus.state !== "ready") return;

    let ws: WebSocket | null = null;
    let pollTimer: number | null = null;
    let closed = false;

    const loadSystemInfo = async () => {
      try {
        const info = await api.getSystemInfo();
        if (!closed) setSystemInfo(info);
      } catch {
        // handled via lifecycle status
      }
    };

    void loadSystemInfo();

    const startPolling = () => {
      if (pollTimer !== null || closed) return;
      pollTimer = window.setInterval(() => {
        void loadSystemInfo();
      }, 3000);
    };

    try {
      const base = getApiBaseUrl() || window.location.origin;
      const wsBase = `${base.replace(/^http/, "ws")}/api/system/ws`;
      const apiToken = getApiAuthToken();
      const wsUrl = apiToken ? `${wsBase}?token=${encodeURIComponent(apiToken)}` : wsBase;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        try {
          if (!closed) {
            setSystemInfo(JSON.parse(event.data) as SystemInfoResponse);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onerror = () => startPolling();
      ws.onclose = () => startPolling();
    } catch {
      startPolling();
    }

    return () => {
      closed = true;
      ws?.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [backendStatus.state]);

  const handleTrainDataset = useCallback(
    (datasetId: string) => {
      navigate(projectRoute(datasetId, "train"));
    },
    [navigate],
  );

  const primaryGpu = systemInfo?.gpus?.[0] ?? null;
  const gpuTheme = getGpuVendorTheme(primaryGpu?.vendor);
  const tierLabel = systemInfo
    ? systemInfo.recommended_vram_tier.replace("_", " ").toUpperCase()
    : null;
  const currentProjectSummary =
    activeProject && activeProject.id === activeProjectId ? activeProject : null;

  return (
    <TooltipProvider>
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        {/* Global Top Studio Header */}
        <header
          className={cn(
            "h-12 shrink-0 items-center gap-2 border-b border-border bg-card/80 px-3 backdrop-blur sm:gap-3 sm:px-4",
            route.view === "project"
              ? "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
              : "flex justify-between",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 items-center gap-2",
              route.view === "project" ? "justify-self-start sm:gap-2.5" : "sm:gap-3",
            )}
          >
            <button
              type="button"
              onClick={() => navigate({ view: "projects" })}
              className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrandMark className="size-7 shrink-0" />
              <span
                className={cn(
                  "hidden text-sm font-semibold tracking-tight",
                  route.view === "project" ? "lg:inline" : "sm:inline",
                )}
              >
                LoRA Studio
              </span>
            </button>

            <span className="h-4 w-px shrink-0 bg-border" aria-hidden="true" />

            {route.view === "projects" ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <FolderKanban className="size-3.5 text-primary" aria-hidden="true" />
                <span>Projects</span>
              </span>
            ) : (
              <ProjectHeaderBreadcrumb
                activeProjectId={route.projectId}
                activeProject={currentProjectSummary}
                projects={projects}
                onBackToProjects={() => navigate({ view: "projects" })}
                onSelectProject={(id) => navigate(projectRoute(id, route.step))}
              />
            )}
          </div>

          {route.view === "project" && (
            <div className="justify-self-center">
              <ProjectStepper
                activeStep={route.step}
                project={currentProjectSummary}
                onSelectStep={(step) => navigate(projectRoute(route.projectId, step))}
              />
            </div>
          )}

          <div
            className={cn(
              "flex shrink-0 items-center gap-1.5",
              route.view === "project" && "justify-self-end",
            )}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <Badge
                    variant="outline"
                    className="mr-0.5 hidden text-[10px] tracking-wide sm:inline-flex"
                  />
                }
              >
                {backendStatus.mode.toUpperCase()}
              </TooltipTrigger>
              <TooltipContent>Running in {backendStatus.mode} backend mode</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant={systemDrawerOpen ? "secondary" : "ghost"}
                    size="icon-sm"
                    className="relative"
                    aria-label="Open System & Diagnostics"
                    aria-expanded={systemDrawerOpen}
                    onClick={() => setSystemDrawerOpen((v) => !v)}
                  />
                }
              >
                <Activity className="size-4" />
                <span
                  className={cn(
                    "absolute top-1.5 right-1.5 size-1.5 rounded-full ring-2 ring-card",
                    backendStatus.state === "ready" && primaryGpu
                      ? gpuTheme.dotClass
                      : "bg-amber-500",
                  )}
                  aria-hidden="true"
                />
              </TooltipTrigger>
              <TooltipContent>
                {tierLabel ? `System & Diagnostics · Tier: ${tierLabel}` : "System & Diagnostics"}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="relative"
                    aria-label="Open Studio Settings"
                    onClick={() => openSettings(hasUpdateAvailable ? "updates" : "general")}
                  />
                }
              >
                <Settings className="size-4" />
                {hasUpdateAvailable && (
                  <span
                    className="absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-card"
                    aria-hidden="true"
                  />
                )}
              </TooltipTrigger>
              <TooltipContent>
                {hasUpdateAvailable && updater.availableUpdate
                  ? `Studio Settings · Update v${updater.availableUpdate.version} available`
                  : "Studio Settings (Ctrl/⌘ + ,)"}
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {backendStatus.state === "auth_required" ? (
            <AuthUnlockCard message={backendStatus.message} onUnlock={unlock} />
          ) : backendStatus.state !== "ready" ? (
            <div className="flex h-full items-center justify-center p-6">
              <Card className="w-full max-w-md text-center shadow-lg">
                <CardHeader className="items-center">
                  <div className="mb-2 flex justify-center">
                    {backendStatus.state === "error" ? (
                      <WifiOff className="size-10 text-amber-500" />
                    ) : (
                      <Spinner className="size-10 text-primary" />
                    )}
                  </div>
                  <CardTitle>
                    {backendStatus.state === "bootstrapping"
                      ? "Bootstrapping Local Python Engine"
                      : backendStatus.state === "error"
                        ? "Backend Engine Disconnected"
                        : "Starting LoRA Studio Backend"}
                  </CardTitle>
                  <CardDescription>{backendStatus.message}</CardDescription>
                </CardHeader>

                {backendStatus.progress !== null && backendStatus.state !== "error" && (
                  <CardContent className="space-y-1.5">
                    <Progress value={backendStatus.progress} className="gap-1.5" />
                    <div className="text-xs tabular-nums text-muted-foreground">
                      {backendStatus.progress}%
                    </div>
                  </CardContent>
                )}

                {backendStatus.state === "error" && (
                  <CardFooter className="justify-center">
                    <Button type="button" size="sm" onClick={() => void retry()}>
                      <RefreshCw className="size-3.5" />
                      Retry Connection
                    </Button>
                  </CardFooter>
                )}
              </Card>
            </div>
          ) : (
            <div className="h-full overflow-hidden">
              {datasetVisited && (
                <div className={isDatasetViewport ? "h-full overflow-hidden" : "hidden"}>
                  <Suspense fallback={<WorkspaceFallback />}>
                    <DatasetStudio
                      routeDatasetId={activeProjectId}
                      routeItemId={
                        activeStep === "data" && route.view === "project" ? route.itemId : null
                      }
                      routeStep={activeStep === "prepare" ? "prepare" : "data"}
                      isActiveTab={isDatasetViewport}
                      pendingTaskAction={datasetTaskAction}
                      onConsumeTaskAction={clearDatasetTaskAction}
                      onNavigateRoute={navigate}
                      onTrainDataset={handleTrainDataset}
                      onOpenSettings={(scope) => openSettings(scope ?? "huggingface")}
                      onActiveProjectChange={setActiveProject}
                      onProjectsChange={setProjects}
                    />
                  </Suspense>
                </div>
              )}
              {trainingVisited && activeProjectId && (
                <div className={isTrainingViewport ? "h-full overflow-hidden" : "hidden"}>
                  <Suspense fallback={<WorkspaceFallback />}>
                    <TrainingStudio
                      projectId={activeProjectId}
                      routeJobId={
                        activeStep === "train" && route.view === "project" ? route.jobId : null
                      }
                      isActiveTab={isTrainingViewport}
                      remoteStatus={remoteStatus}
                      onNavigateRoute={navigate}
                      onOpenSettings={openSettings}
                      settingsVersion={settingsVersion}
                    />
                  </Suspense>
                </div>
              )}
              {isExportViewport && activeProjectId && (
                <div className="h-full overflow-hidden">
                  <Suspense fallback={<WorkspaceFallback />}>
                    <ProjectExportView
                      projectId={activeProjectId}
                      project={currentProjectSummary}
                      onOpenTrainStep={(jobId) =>
                        navigate(projectRoute(activeProjectId, "train", { jobId }))
                      }
                      onProjectRefresh={() => void refreshActiveProject(activeProjectId)}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          )}
        </main>

        {/* Persistent Live Hardware Status Bar */}
        <HardwareBar
          systemInfo={systemInfo}
          connected={backendStatus.state === "ready"}
          remoteStatus={remoteStatus}
          systemDrawerOpen={systemDrawerOpen}
          onOpenSystemDrawer={() => setSystemDrawerOpen((v) => !v)}
          onOpenRemoteSettings={() => openSettings("remote")}
        />
      </div>
      <Suspense fallback={null}>
        <SystemDiagnosticsDrawer
          open={systemDrawerOpen}
          onOpenChange={setSystemDrawerOpen}
          systemInfo={systemInfo}
          remoteStatus={remoteStatus}
          onRefresh={() => {
            void fetchSystemInfo();
            void remoteStatus.refresh();
          }}
          onOpenRemoteSettings={() => openSettings("remote")}
        />
      </Suspense>
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            initialScope={settingsScope}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsVersion((v) => v + 1);
            }}
            theme={theme}
            systemTheme={systemTheme}
            onThemeChange={setTheme}
            updater={updater}
            backendStatus={backendStatus}
            systemInfo={systemInfo}
            onRestartBackend={retry}
          />
        </Suspense>
      )}
      <ActiveJobsDock
        connected={backendStatus.state === "ready"}
        onNavigateRoute={navigate}
        onOpenDatasetTaskAction={(action) => setDatasetTaskAction({ ...action, nonce: Date.now() })}
        onOpenSystemDrawer={() => setSystemDrawerOpen(true)}
      />
      <CloseGuardDialog backendStatus={backendStatus} />
      <Toaster theme={resolvedTheme} position="top-right" offset={{ top: 56, right: 16 }} />
    </TooltipProvider>
  );
}
