import { ArrowLeft, FileCode2, Flame, PanelLeft, Play, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  RemoteServerProbeResponse,
  TrainingConfig,
  TrainingJob,
  TrainingPresetsResponse,
} from "@/lib/api";
import { formatGb } from "@/lib/format";

interface TrainingWorkspaceToolbarProps {
  isSidebarOpen: boolean;
  isDesktopSidebarOpen: boolean;
  onToggleSidebar: () => void;
  isMonitorMode: boolean;
  selectedJob: TrainingJob | null;
  presetsData: TrainingPresetsResponse | null;
  config?: TrainingConfig;
  remoteProbe?: RemoteServerProbeResponse | null;
  starting: boolean;
  canStart: boolean;
  onNewRun: () => void;
  onPreviewYaml: () => void;
}

export function TrainingWorkspaceToolbar({
  isSidebarOpen,
  isDesktopSidebarOpen,
  onToggleSidebar,
  isMonitorMode,
  selectedJob,
  presetsData,
  config,
  remoteProbe,
  starting,
  canStart,
  onNewRun,
  onPreviewYaml,
}: TrainingWorkspaceToolbarProps) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={isSidebarOpen ? "secondary" : "ghost"}
                aria-label="Toggle training runs sidebar"
                onClick={onToggleSidebar}
              />
            }
          >
            <PanelLeft className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{isDesktopSidebarOpen ? "Hide sidebar" : "Show sidebar"}</span>
            <Kbd>Ctrl+B</Kbd>
          </TooltipContent>
        </Tooltip>

        {isMonitorMode && (
          <>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Back to training configuration"
                    onClick={onNewRun}
                  />
                }
              >
                <ArrowLeft className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>Back to New Run</TooltipContent>
            </Tooltip>
            <Separator orientation="vertical" className="h-4" />
          </>
        )}

        <Flame className="size-4 shrink-0 text-amber-500" />
        <h1 className="truncate text-sm font-semibold tracking-tight">
          {isMonitorMode && selectedJob ? selectedJob.name : "New Photo LoRA Run"}
        </h1>
        {isMonitorMode && selectedJob ? (
          <Badge
            variant={selectedJob.status === "failed" ? "destructive" : "secondary"}
            className={
              selectedJob.status === "running"
                ? "bg-sky-500/15 text-[10px] uppercase text-sky-600 dark:text-sky-400"
                : selectedJob.status === "completed"
                  ? "bg-emerald-500/15 text-[10px] uppercase text-emerald-600 dark:text-emerald-400"
                  : "text-[10px] uppercase"
            }
          >
            {selectedJob.status}
          </Badge>
        ) : config?.engine === "remote" ? (
          remoteProbe?.gpus?.[0] && (
            <Badge
              variant="outline"
              className="hidden border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 sm:inline-flex dark:text-emerald-300"
            >
              Remote: {remoteProbe.gpus[0].name} · {formatGb(remoteProbe.gpus[0].vram_total_mb, 1)}
            </Badge>
          )
        ) : (
          presetsData?.detected_gpu && (
            <Badge variant="outline" className="hidden text-[11px] sm:inline-flex">
              {presetsData.detected_gpu} · {formatGb(presetsData.detected_vram_mb, 1)}
            </Badge>
          )
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {isMonitorMode ? (
          <Button type="button" size="sm" variant="outline" onClick={onNewRun}>
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">Configure New Run</span>
            <span className="sm:hidden">New</span>
          </Button>
        ) : (
          <>
            <Button type="button" size="sm" variant="outline" onClick={onPreviewYaml}>
              <FileCode2 className="size-3.5" />
              <span className="hidden sm:inline">Preview YAML</span>
              <span className="sm:hidden">YAML</span>
            </Button>
            <Button
              type="submit"
              form="training-config-form"
              size="sm"
              disabled={starting || !canStart}
            >
              {starting ? <Spinner className="size-3.5" /> : <Play className="size-3.5" />}
              {starting ? "Launching..." : "Start Training"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
