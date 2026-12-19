import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { TaskIcon } from "@/components/TaskIcon";
import { ActiveJobRow } from "@/components/active-jobs/ActiveJobRow";
import { type DatasetTaskAction, taskKey } from "@/components/active-jobs/task-dock-helpers";
import { TaskInspectDialog } from "@/components/active-jobs/TaskInspectDialog";
import { useActiveJobs } from "@/components/active-jobs/useActiveJobs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ActiveTaskInfo } from "@/lib/api";
import type { StudioRoute } from "@/lib/router";
import { taskKindLabel } from "@/lib/task-utils";

interface ActiveJobsDockProps {
  connected: boolean;
  onNavigateRoute: (route: StudioRoute) => void;
  onOpenDatasetTaskAction?: (action: Omit<DatasetTaskAction, "nonce">) => void;
  onOpenSystemDrawer?: () => void;
}

export function ActiveJobsDock({
  connected,
  onNavigateRoute,
  onOpenDatasetTaskAction,
  onOpenSystemDrawer,
}: ActiveJobsDockProps) {
  const { tasks, stoppingKeys, navigateToTask, handleStopTask } = useActiveJobs(
    connected,
    onNavigateRoute,
    onOpenDatasetTaskAction,
    onOpenSystemDrawer,
  );
  const [collapsed, setCollapsed] = useState(false);
  const [inspectedTaskKey, setInspectedTaskKey] = useState<string | null>(null);
  const [inspectedSnapshot, setInspectedSnapshot] = useState<ActiveTaskInfo | null>(null);

  const handleInspectTask = (task: ActiveTaskInfo) => {
    setInspectedTaskKey(taskKey(task));
    setInspectedSnapshot(task);
  };

  const closeInspectDialog = () => {
    setInspectedTaskKey(null);
    setInspectedSnapshot(null);
  };

  const liveInspectedTask = inspectedTaskKey
    ? (tasks.find((t) => taskKey(t) === inspectedTaskKey) ?? null)
    : null;
  const dialogTask = liveInspectedTask ?? inspectedSnapshot;
  const isInspectedFinished = Boolean(inspectedTaskKey && !liveInspectedTask && dialogTask);

  const inspectDialog = (
    <TaskInspectDialog
      open={Boolean(inspectedTaskKey && dialogTask)}
      task={dialogTask}
      isFinished={isInspectedFinished}
      isStopping={dialogTask ? stoppingKeys.has(taskKey(dialogTask)) : false}
      onClose={closeInspectDialog}
      onNavigate={navigateToTask}
      onStop={(task) => void handleStopTask(task)}
    />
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

        <div className="max-h-72 divide-y divide-border/70 overflow-y-auto">
          {tasks.map((task) => {
            const key = taskKey(task);
            return (
              <ActiveJobRow
                key={key}
                task={task}
                isStopping={stoppingKeys.has(key)}
                onInspect={handleInspectTask}
                onNavigate={navigateToTask}
                onStop={(target) => void handleStopTask(target)}
              />
            );
          })}
        </div>
      </aside>
      {inspectDialog}
    </>
  );
}
