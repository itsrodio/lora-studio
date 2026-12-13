import {
  Activity,
  Flame,
  FolderKanban,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CloseGuardDialog } from "@/components/CloseGuardDialog";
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
import { HardwareBar } from "@/components/ui/hardware-bar";
import { Progress } from "@/components/ui/progress";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SystemDashboard } from "@/features/dashboard/SystemDashboard";
import { DatasetStudio } from "@/features/dataset/DatasetStudio";
import { SettingsModal } from "@/features/settings/SettingsModal";
import { TrainingStudio } from "@/features/training/TrainingStudio";
import { api, getApiBaseUrl, type SystemInfoResponse } from "@/lib/api";
import { useBackendLifecycle } from "@/lib/backend-lifecycle";
import { defaultRouteForTab, useStudioRoute } from "@/lib/router";
import {
  readStoredBoolean,
  type StudioTab,
  UI_STORAGE_KEYS,
  writeStoredBoolean,
} from "@/lib/ui-state";

export default function App() {
  const { status: backendStatus, retry } = useBackendLifecycle();
  const { route, navigate } = useStudioRoute();
  const tab = route.tab;
  const [trainingDatasetId, setTrainingDatasetId] = useState<string | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfoResponse | null>(null);
  const [darkMode, setDarkMode] = useState(() => readStoredBoolean(UI_STORAGE_KEYS.darkMode, true));
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    writeStoredBoolean(UI_STORAGE_KEYS.darkMode, darkMode);
  }, [darkMode]);

  const fetchSystemInfo = useCallback(async () => {
    try {
      const info = await api.getSystemInfo();
      setSystemInfo(info);
    } catch {
      // handled via lifecycle status
    }
  }, []);

  // Connect to live WebSocket telemetry when backend is ready, with HTTP polling fallback
  useEffect(() => {
    if (backendStatus.state !== "ready") return;
    void fetchSystemInfo();

    let ws: WebSocket | null = null;
    let pollTimer: number | null = null;
    let closed = false;

    const startPolling = () => {
      if (pollTimer !== null || closed) return;
      pollTimer = window.setInterval(() => {
        void fetchSystemInfo();
      }, 3000);
    };

    try {
      const base = getApiBaseUrl() || window.location.origin;
      const wsUrl = `${base.replace(/^http/, "ws")}/api/system/ws`;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        try {
          setSystemInfo(JSON.parse(event.data) as SystemInfoResponse);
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
  }, [backendStatus.state, fetchSystemInfo]);

  const handleTrainDataset = (datasetId: string) => {
    setTrainingDatasetId(datasetId);
    navigate({ tab: "training", jobId: null });
  };

  return (
    <TooltipProvider>
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        {/* Top Studio Header */}
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur sm:px-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            <button
              type="button"
              onClick={() => navigate({ tab: "system" })}
              className="flex shrink-0 cursor-pointer items-center gap-2.5 text-left"
            >
              <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
                LS
              </div>
              <div className="leading-none">
                <div className="text-sm font-semibold tracking-tight">LoRA Studio</div>
                <div className="hidden text-[10px] text-muted-foreground sm:block">
                  v0.1.0 · Photo LoRA MVP
                </div>
              </div>
            </button>

            <Tabs
              value={tab}
              onValueChange={(value) => navigate(defaultRouteForTab(value as StudioTab))}
              aria-label="Primary studio navigation"
            >
              <TabsList>
                <TabsTrigger value="system" className="text-xs">
                  <Activity className="size-3.5" />
                  <span className="hidden xs:inline sm:inline">System</span>
                </TabsTrigger>
                <TabsTrigger value="datasets" className="text-xs">
                  <FolderKanban className="size-3.5" />
                  <span>Datasets</span>
                </TabsTrigger>
                <TabsTrigger value="training" className="text-xs">
                  <Flame className="size-3.5" />
                  <span>Training</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="outline" className="hidden text-[11px] sm:inline-flex">
              {backendStatus.mode.toUpperCase()}
            </Badge>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Open Studio Settings"
                    disabled={backendStatus.state !== "ready"}
                    onClick={() => setSettingsOpen(true)}
                  />
                }
              >
                <Settings className="size-4" />
              </TooltipTrigger>
              <TooltipContent>Settings (HF Token &amp; Cache)</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Toggle color theme"
                    onClick={() => setDarkMode((d) => !d)}
                  />
                }
              >
                {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </TooltipTrigger>
              <TooltipContent>
                {darkMode ? "Switch to light mode" : "Switch to dark mode"}
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {backendStatus.state !== "ready" ? (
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
              <div className={tab === "system" ? "h-full overflow-y-auto" : "hidden"}>
                <SystemDashboard
                  systemInfo={systemInfo}
                  onRefresh={() => void fetchSystemInfo()}
                  onNavigate={(next) => navigate(defaultRouteForTab(next))}
                />
              </div>
              <div className={tab === "datasets" ? "h-full overflow-hidden" : "hidden"}>
                <DatasetStudio
                  routeDatasetId={route.tab === "datasets" ? route.datasetId : null}
                  routeItemId={route.tab === "datasets" ? route.itemId : null}
                  routeViewMode={route.tab === "datasets" ? route.view : "gallery"}
                  isActiveTab={tab === "datasets"}
                  onNavigateRoute={navigate}
                  onTrainDataset={handleTrainDataset}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              </div>
              <div className={tab === "training" ? "h-full overflow-y-auto" : "hidden"}>
                <TrainingStudio initialDatasetId={trainingDatasetId} />
              </div>
            </div>
          )}
        </main>

        {/* Persistent Live Hardware Status Bar */}
        <HardwareBar systemInfo={systemInfo} connected={backendStatus.state === "ready"} />
      </div>
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <CloseGuardDialog backendStatus={backendStatus} />
      <Toaster theme={darkMode ? "dark" : "light"} position="bottom-right" />
    </TooltipProvider>
  );
}
