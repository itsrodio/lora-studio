import { Activity, Bug, Flame, FolderKanban, RefreshCw } from "lucide-react";
import { useState } from "react";
import { DiagnosticReportDialog } from "@/components/DiagnosticReportDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { SystemInfoResponse } from "@/lib/api";
import { HardwareOverviewGrid } from "./HardwareOverviewGrid";
import { RemoteGpuOverviewCard } from "./RemoteGpuOverviewCard";
import { RuntimeReadinessCard } from "./RuntimeReadinessCard";
import { useRuntimeInstallStreams } from "./useRuntimeInstallStreams";
import type { RemoteServerStatusState } from "@/hooks/useRemoteServerStatus";

interface SystemDashboardProps {
  systemInfo: SystemInfoResponse | null;
  remoteStatus?: RemoteServerStatusState;
  onRefresh: () => void;
  onNavigate: (tab: "datasets" | "training") => void;
  onOpenRemoteSettings?: () => void;
}

export function SystemDashboard({
  systemInfo,
  remoteStatus,
  onRefresh,
  onNavigate,
  onOpenRemoteSettings,
}: SystemDashboardProps) {
  const [diagnosticDialogOpen, setDiagnosticDialogOpen] = useState(false);
  const {
    installStatus,
    engineInstallStatus,
    handleInstallVlm,
    handleInstallTrainingEngine,
    handleStopTrainingEngineInstall,
    dismissVlmStatus,
    dismissEngineStatus,
  } = useRuntimeInstallStreams(onRefresh);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Unified Studio Workspace Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Activity className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold tracking-tight">System &amp; Hardware</h1>
          {systemInfo && (
            <Badge
              variant="outline"
              className="hidden border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-600 sm:inline-flex dark:text-emerald-400"
            >
              Tier: {systemInfo.recommended_vram_tier.replace("_", " ").toUpperCase()}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDiagnosticDialogOpen(true)}
          >
            <Bug className="size-3.5" />
            <span className="hidden sm:inline">Report Issue</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onNavigate("datasets")}
          >
            <FolderKanban className="size-3.5" />
            <span className="hidden sm:inline">Datasets</span>
          </Button>
          <Button type="button" size="sm" onClick={() => onNavigate("training")}>
            <Flame className="size-3.5" />
            <span className="hidden sm:inline">Train LoRA</span>
          </Button>
        </div>
      </div>

      {/* Scrollable Dashboard Content */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
          <HardwareOverviewGrid systemInfo={systemInfo} />

          {remoteStatus && onOpenRemoteSettings && (
            <RemoteGpuOverviewCard
              remoteStatus={remoteStatus}
              onOpenRemoteSettings={onOpenRemoteSettings}
            />
          )}

          {systemInfo && (
            <RuntimeReadinessCard
              systemInfo={systemInfo}
              installStatus={installStatus}
              engineInstallStatus={engineInstallStatus}
              onInstallVlm={() => void handleInstallVlm()}
              onInstallEngine={() => void handleInstallTrainingEngine()}
              onStopEngineInstall={() => void handleStopTrainingEngineInstall()}
              onDismissVlmStatus={dismissVlmStatus}
              onDismissEngineStatus={dismissEngineStatus}
            />
          )}
        </div>
      </ScrollArea>
      <DiagnosticReportDialog open={diagnosticDialogOpen} onOpenChange={setDiagnosticDialogOpen} />
    </div>
  );
}
