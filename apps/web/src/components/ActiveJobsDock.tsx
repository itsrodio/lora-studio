import { ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TaskIcon } from "@/components/TaskIcon";
import { taskKindLabel } from "@/lib/task-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type ActiveTaskInfo, api } from "@/lib/api";
import { ACTIVE_JOBS_CHANGED_EVENT } from "@/lib/jobs-events";
import type { StudioRoute } from "@/lib/router";

interface ActiveJobsDockProps {
  connected: boolean;
  onNavigateRoute: (route: StudioRoute) => void;
}

function taskKey(task: ActiveTaskInfo): string {
  return `${task.kind}:${task.id}`;
}

function taskDestinationLabel(kind: ActiveTaskInfo["kind"]): string {
  switch (kind) {
    case "autotag":
    case "autocrop":
    case "upscale":
      return "Go to Dataset";
    case "training":
    case "engine_install":
      return "Go to Training";
    case "runtime_install":
      return "Go to System";
  }
}

function progressBarClass(kind: ActiveTaskInfo["kind"], indeterminate: boolean): string {
  const pulse = indeterminate ? " animate-pulse" : "";
  switch (kind) {
    case "training":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-orange-500${pulse}`;
    case "autotag":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-sky-500${pulse}`;
    case "autocrop":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-emerald-500${pulse}`;
    case "upscale":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-violet-500${pulse}`;
    case "runtime_install":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-amber-500${pulse}`;
    case "engine_install":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-orange-500${pulse}`;
  }
}

export function ActiveJobsDock({ connected, onNavigateRoute }: ActiveJobsDockProps) {
  const [tasks, setTasks] = useState<ActiveTaskInfo[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [stoppingKeys, setStoppingKeys] = useState<Set<string>>(() => new Set());
  const [inspectedTaskKey, setInspectedTaskKey] = useState<string | null>(null);
  const [inspectedSnapshot, setInspectedSnapshot] = useState<ActiveTaskInfo | null>(null);

  const prevTasksRef = useRef<Map<string, ActiveTaskInfo>>(new Map());
  const manuallyStoppedRef = useRef<Set<string>>(new Set());
  const fetchSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const navigateToTask = useCallback(
    (task: ActiveTaskInfo) => {
      if (task.kind === "autotag" || task.kind === "autocrop" || task.kind === "upscale") {
        onNavigateRoute({
          tab: "datasets",
          datasetId: task.id,
          itemId: null,
          view: "gallery",
        });
      } else if (task.kind === "training") {
        onNavigateRoute({
          tab: "training",
          jobId: task.id,
        });
      } else if (task.kind === "engine_install") {
        onNavigateRoute({
          tab: "training",
          jobId: null,
        });
      } else {
        onNavigateRoute({ tab: "system" });
      }
    },
    [onNavigateRoute],
  );

  const notifyTaskEnded = useCallback(
    async (task: ActiveTaskInfo) => {
      let status: "completed" | "failed" | "stopped" = "completed";
      let errorDetail: string | null = null;

      try {
        if (task.kind === "training") {
          const job = await api.getTrainingJob(task.id);
          if (job.status === "failed") {
            status = "failed";
            errorDetail = job.error_message ?? null;
          } else if (job.status === "stopped") {
            status = "stopped";
          }
        } else if (task.kind === "engine_install") {
          const res = await api.getTrainingEngineStatus();
          if (res.install.status === "failed") {
            status = res.install.error === "Cancelled" ? "stopped" : "failed";
            errorDetail = res.install.error ?? res.install.message ?? null;
          }
        } else if (task.kind === "runtime_install") {
          const st = await api.getMlRuntimeStatus();
          if (st.status === "failed") {
            status = st.error === "Cancelled" ? "stopped" : "failed";
            errorDetail = st.error ?? st.message ?? null;
          }
        } else if (task.kind === "autotag") {
          const st = await api.getAutotagStatus(task.id);
          if (st.status === "failed") {
            status = "failed";
            errorDetail = st.message ?? null;
          } else if (st.status === "cancelled") {
            status = "stopped";
          }
        } else if (task.kind === "autocrop") {
          const st = await api.getAutoCropStatus(task.id);
          if (st.status === "failed") {
            status = "failed";
            errorDetail = st.message ?? null;
          } else if (st.status === "cancelled") {
            status = "stopped";
          }
        } else if (task.kind === "upscale") {
          const st = await api.getUpscaleStatus(task.id);
          if (st.status === "failed") {
            status = "failed";
            errorDetail = st.message ?? null;
          } else if (st.status === "cancelled") {
            status = "stopped";
          }
        }
      } catch {
        // Fall back to generic notification if status lookup fails
      }

      if (status === "failed") {
        toast.error(`${taskKindLabel(task.kind)} failed: ${task.label}`, {
          description: errorDetail ? errorDetail.slice(0, 180) : undefined,
          action: {
            label: "Inspect",
            onClick: () => navigateToTask(task),
          },
        });
      } else if (status === "stopped") {
        toast.info(`${taskKindLabel(task.kind)} stopped: ${task.label}`);
      } else {
        toast.success(`${taskKindLabel(task.kind)} finished: ${task.label}`);
      }
    },
    [navigateToTask],
  );

  const fetchTasks = useCallback(async () => {
    if (!connected) return;
    const seq = ++fetchSeqRef.current;
    try {
      const res = await api.getActiveTasks();
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      const nextList = res.tasks ?? [];
      const nextMap = new Map(nextList.map((t) => [taskKey(t), t]));

      // Notify with actual outcome when a background job ends
      for (const [key, prev] of prevTasksRef.current.entries()) {
        if (!nextMap.has(key)) {
          if (manuallyStoppedRef.current.has(key)) {
            manuallyStoppedRef.current.delete(key);
          } else {
            void notifyTaskEnded(prev);
          }
        }
      }

      prevTasksRef.current = nextMap;
      setTasks(nextList);
    } catch {
      // ignore transient polling errors
    }
  }, [connected, notifyTaskEnded]);

  const hasTasks = tasks.length > 0;

  useEffect(() => {
    if (!connected) return;

    let cancelled = false;
    const triggerFetch = () => {
      if (!cancelled) void fetchTasks();
    };

    const initialTimer = window.setTimeout(triggerFetch, 0);
    const intervalMs = hasTasks ? 1500 : 3500;
    const pollTimer = window.setInterval(triggerFetch, intervalMs);

    window.addEventListener(ACTIVE_JOBS_CHANGED_EVENT, triggerFetch);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(pollTimer);
      window.removeEventListener(ACTIVE_JOBS_CHANGED_EVENT, triggerFetch);
    };
  }, [connected, fetchTasks, hasTasks]);

  const handleInspectTask = (task: ActiveTaskInfo) => {
    setInspectedTaskKey(taskKey(task));
    setInspectedSnapshot(task);
  };

  const handleStopTask = async (task: ActiveTaskInfo) => {
    const key = taskKey(task);
    manuallyStoppedRef.current.add(key);
    setStoppingKeys((prev) => new Set(prev).add(key));
    try {
      if (task.kind === "autotag") {
        await api.stopAutotag(task.id);
        toast.info(`Auto-tagging stopped for "${task.label}" & VRAM released`);
      } else if (task.kind === "autocrop") {
        await api.stopAutoCrop(task.id);
        toast.info(`Smart Auto-Crop stopped for "${task.label}"`);
      } else if (task.kind === "upscale") {
        await api.stopUpscale(task.id);
        toast.info(`Upscaling stopped for "${task.label}" & VRAM released`);
      } else if (task.kind === "training") {
        await api.stopTrainingJob(task.id);
        toast.info(`Training stopped: "${task.label}"`);
      } else if (task.kind === "engine_install") {
        await api.stopTrainingEngineInstall();
        toast.info("Training engine installation cancelled");
      } else {
        await api.stopVlmRuntimeInstall();
        toast.info("ML runtime installation cancelled");
      }
      await fetchTasks();
    } catch (err) {
      manuallyStoppedRef.current.delete(key);
      toast.error(err instanceof Error ? err.message : "Failed to stop job");
    } finally {
      setStoppingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const liveInspectedTask = inspectedTaskKey
    ? (tasks.find((t) => taskKey(t) === inspectedTaskKey) ?? null)
    : null;
  const dialogTask = liveInspectedTask ?? inspectedSnapshot;
  const isInspectedFinished = Boolean(inspectedTaskKey && !liveInspectedTask && dialogTask);

  const inspectDialog = (
    <Dialog
      open={Boolean(inspectedTaskKey && dialogTask)}
      onOpenChange={(next) => {
        if (!next) {
          setInspectedTaskKey(null);
          setInspectedSnapshot(null);
        }
      }}
    >
      {dialogTask && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <TaskIcon kind={dialogTask.kind} className="size-4" />
              <span>{taskKindLabel(dialogTask.kind)}</span>
              {dialogTask.subtitle && (
                <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                  {dialogTask.subtitle}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="truncate">{dialogTask.label}</DialogDescription>
          </DialogHeader>

          <div
            className={`space-y-2.5 rounded-lg border p-3 ${
              isInspectedFinished
                ? "border-emerald-500/40 bg-emerald-500/10"
                : "border-border bg-muted/25"
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <Badge
                variant="secondary"
                className={`gap-1 ${
                  isInspectedFinished
                    ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                    : ""
                }`}
              >
                {isInspectedFinished ? (
                  <>
                    <CheckCircle2 className="size-3" />
                    Completed
                  </>
                ) : (
                  <>
                    <Spinner className="size-3" />
                    Running
                  </>
                )}
              </Badge>
              <span className="tabular-nums text-muted-foreground">
                {isInspectedFinished
                  ? "100%"
                  : dialogTask.current !== null &&
                      dialogTask.current !== undefined &&
                      dialogTask.total !== null &&
                      dialogTask.total !== undefined &&
                      dialogTask.total > 0
                    ? `${dialogTask.current} / ${dialogTask.total}${
                        dialogTask.progress !== null && dialogTask.progress !== undefined
                          ? ` (${dialogTask.progress}%)`
                          : ""
                      }`
                    : dialogTask.progress !== null && dialogTask.progress !== undefined
                      ? `${dialogTask.progress}%`
                      : "Working..."}
              </span>
            </div>

            <Progress
              value={
                isInspectedFinished
                  ? 100
                  : dialogTask.progress !== null && dialogTask.progress !== undefined
                    ? Math.max(2, dialogTask.progress)
                    : 18
              }
              className={
                isInspectedFinished
                  ? "[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-emerald-500"
                  : progressBarClass(
                      dialogTask.kind,
                      dialogTask.progress === null || dialogTask.progress === undefined,
                    )
              }
            />

            <p
              className={`text-xs ${
                isInspectedFinished
                  ? "font-medium text-emerald-700 dark:text-emerald-300"
                  : "text-muted-foreground"
              }`}
            >
              {isInspectedFinished
                ? `${taskKindLabel(dialogTask.kind)} finished. VRAM released.`
                : dialogTask.detail || "Running in isolated background worker..."}
            </p>
          </div>

          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const target = dialogTask;
                setInspectedTaskKey(null);
                setInspectedSnapshot(null);
                navigateToTask(target);
              }}
            >
              <ArrowUpRight className="size-3.5" />
              {taskDestinationLabel(dialogTask.kind)}
            </Button>

            <div className="flex items-center gap-2">
              {isInspectedFinished ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setInspectedTaskKey(null);
                    setInspectedSnapshot(null);
                  }}
                >
                  <CheckCircle2 className="size-3.5" />
                  Done
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setInspectedTaskKey(null);
                      setInspectedSnapshot(null);
                    }}
                  >
                    Hide
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={stoppingKeys.has(taskKey(dialogTask))}
                    onClick={() => {
                      void handleStopTask(dialogTask);
                      setInspectedTaskKey(null);
                      setInspectedSnapshot(null);
                    }}
                  >
                    <Square className="size-3.5" />
                    Stop
                  </Button>
                </>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );

  if (!connected || (tasks.length === 0 && !inspectedTaskKey)) {
    return null;
  }

  if (tasks.length === 0) {
    return inspectDialog;
  }

  // Collapsed compact corner pill
  if (collapsed) {
    const primary = tasks[0];
    const distinctKinds = Array.from(new Set(tasks.map((t) => t.kind)));
    return (
      <>
        <div className="fixed right-3 bottom-10 z-40">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex cursor-pointer items-center gap-2 rounded-full border border-border/90 bg-card/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur-md transition hover:border-primary/50 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
          >
            <Spinner className="size-3.5 text-primary" />
            <span className="flex items-center gap-1">
              {distinctKinds.map((kind) => (
                <TaskIcon key={kind} kind={kind} className="size-3.5" />
              ))}
            </span>
            {tasks.length === 1 ? (
              <span className="max-w-44 truncate font-medium">
                {taskKindLabel(primary.kind)}
                {primary.progress !== null && primary.progress !== undefined
                  ? ` · ${primary.progress}%`
                  : ""}
              </span>
            ) : (
              <span className="font-medium tabular-nums">{tasks.length} active jobs</span>
            )}
            <ChevronUp className="size-3.5 text-muted-foreground" />
          </button>
        </div>
        {inspectDialog}
      </>
    );
  }

  // Expanded floating job stack
  return (
    <>
      <aside
        aria-label="Active background jobs"
        className="fixed right-3 bottom-10 z-40 w-84 overflow-hidden rounded-xl border border-border/90 bg-card/95 shadow-2xl backdrop-blur-md sm:w-96"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-muted/35 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Spinner className="size-3.5 text-primary" />
            <span className="truncate text-xs font-semibold">
              {tasks.length === 1 ? "Active Job" : "Active Jobs"}
            </span>
            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
              {tasks.length}
            </Badge>
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Minimize active jobs panel"
                  onClick={() => setCollapsed(true)}
                  className="size-6 text-muted-foreground hover:text-foreground"
                />
              }
            >
              <ChevronDown className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>Minimize to corner pill</TooltipContent>
          </Tooltip>
        </div>

        {/* Parallel Jobs List */}
        <div className="max-h-72 divide-y divide-border/70 overflow-y-auto">
          {tasks.map((task) => {
            const key = taskKey(task);
            const isStopping = stoppingKeys.has(key);
            const indeterminate = task.progress === null || task.progress === undefined;
            const progressValue = indeterminate ? 15 : Math.max(2, task.progress ?? 0);
            const counterText =
              task.current !== null &&
              task.current !== undefined &&
              task.total !== null &&
              task.total !== undefined &&
              task.total > 0
                ? `${task.current}/${task.total}`
                : task.progress !== null && task.progress !== undefined
                  ? `${task.progress}%`
                  : null;

            return (
              <div key={key} className="space-y-1.5 px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleInspectTask(task)}
                    className="group flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none focus-visible:underline"
                    title="View job status without leaving this page"
                  >
                    <TaskIcon kind={task.kind} />
                    <span className="truncate text-xs font-medium group-hover:text-primary">
                      {task.label}
                    </span>
                    {task.subtitle && (
                      <Badge
                        variant="outline"
                        className="h-4 shrink-0 px-1 text-[10px] font-normal text-muted-foreground"
                      >
                        {task.subtitle}
                      </Badge>
                    )}
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {counterText && (
                      <span className="mr-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                        {counterText}
                      </span>
                    )}
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`${taskDestinationLabel(task.kind)} (${task.label})`}
                            onClick={() => navigateToTask(task)}
                            className="size-5 text-muted-foreground hover:text-foreground"
                          />
                        }
                      >
                        <ArrowUpRight className="size-3" />
                      </TooltipTrigger>
                      <TooltipContent>{taskDestinationLabel(task.kind)}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            disabled={isStopping}
                            aria-label={`Stop ${task.label}`}
                            onClick={() => void handleStopTask(task)}
                            className="size-5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                          />
                        }
                      >
                        {isStopping ? (
                          <Spinner className="size-3" />
                        ) : (
                          <Square className="size-3" />
                        )}
                      </TooltipTrigger>
                      <TooltipContent>
                        {task.kind === "autotag" ||
                        task.kind === "autocrop" ||
                        task.kind === "upscale"
                          ? "Stop & release VRAM"
                          : task.kind === "training"
                            ? "Stop training job"
                            : "Cancel installation"}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                {task.detail && (
                  <p
                    className="truncate text-[11px] leading-tight text-muted-foreground"
                    title={task.detail}
                  >
                    {task.detail}
                  </p>
                )}

                <Progress
                  value={progressValue}
                  className={progressBarClass(task.kind, indeterminate)}
                />
              </div>
            );
          })}
        </div>
      </aside>
      {inspectDialog}
    </>
  );
}
