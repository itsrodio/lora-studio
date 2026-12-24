import { ArrowLeft, Check, ChevronDown, FileCode2, Flame, Play, Plus } from "lucide-react";
import { ModalityBadge } from "@/components/ModalityBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { getModalityTheme } from "@/lib/modality-theme";
import { statusDotClass } from "./trainingConfigHelpers";

interface TrainingWorkspaceToolbarProps {
  modality: "image" | "video";
  isMonitorMode: boolean;
  jobs: TrainingJob[];
  selectedJob: TrainingJob | null;
  presetsData: TrainingPresetsResponse | null;
  config?: TrainingConfig;
  remoteProbe?: RemoteServerProbeResponse | null;
  starting: boolean;
  canStart: boolean;
  onNewRun: () => void;
  onSelectJob: (jobId: string) => void;
  onPreviewYaml: () => void;
}

export function TrainingWorkspaceToolbar({
  modality,
  isMonitorMode,
  jobs,
  selectedJob,
  presetsData,
  config,
  remoteProbe,
  starting,
  canStart,
  onNewRun,
  onSelectJob,
  onPreviewYaml,
}: TrainingWorkspaceToolbarProps) {
  const modalityTheme = getModalityTheme(modality);
  const newRunLabel = `New ${modalityTheme.label} Run`;

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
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

        <h1 className="flex min-w-0 items-center">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="inline-flex min-w-0 max-w-60 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:max-w-xs"
                  aria-label="Switch training run"
                />
              }
            >
              <Flame className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
              <span className="truncate text-sm font-semibold tracking-tight">
                {isMonitorMode && selectedJob ? selectedJob.name : newRunLabel}
              </span>
              {!isMonitorMode && jobs.length > 0 && (
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                  {jobs.length}
                </Badge>
              )}
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={6} className="w-72">
              <DropdownMenuItem
                onClick={onNewRun}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="flex items-center gap-2">
                  <Plus className="size-3.5 text-primary" />
                  <span className={!isMonitorMode ? "font-semibold" : ""}>{newRunLabel}</span>
                </span>
                {!isMonitorMode && <Check className="size-3.5 text-primary" />}
              </DropdownMenuItem>
              {jobs.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px]">
                      Training Runs ({jobs.length})
                    </DropdownMenuLabel>
                    {jobs.map((job) => {
                      const active = isMonitorMode && selectedJob?.id === job.id;
                      const isDownloading =
                        job.status === "running" &&
                        job.current_step === 0 &&
                        job.phase === "downloading";
                      return (
                        <DropdownMenuItem
                          key={job.id}
                          onClick={() => onSelectJob(job.id)}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              className={`inline-block size-1.5 shrink-0 rounded-full ${statusDotClass(job.status)}`}
                            />
                            <span className={`truncate ${active ? "font-semibold" : ""}`}>
                              {job.name}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11px] tabular-nums text-muted-foreground">
                              {isDownloading
                                ? job.phase_progress !== null && job.phase_progress !== undefined
                                  ? `Downloading · ${job.phase_progress}%`
                                  : "Downloading"
                                : `${job.current_step}/${job.total_steps}`}
                            </span>
                            {active && <Check className="size-3.5 text-primary" />}
                          </span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </h1>
        <ModalityBadge modality={modality} className="hidden sm:inline-flex" />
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
          <div className="flex items-center gap-1.5 lg:hidden">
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
          </div>
        )}
      </div>
    </div>
  );
}
