import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { type ActiveTaskInfo, api } from "@/lib/api";
import { ACTIVE_JOBS_CHANGED_EVENT, notifyProjectSummaryChanged } from "@/lib/jobs-events";
import type { StudioRoute } from "@/lib/router";
import { taskKindLabel } from "@/lib/task-utils";
import {
  type DatasetTaskAction,
  parseUpscalePreviewTask,
  resolveEndedTaskOutcome,
  stopTaskByKind,
  taskKey,
  taskToDatasetAction,
  taskToStudioRoute,
} from "./task-dock-helpers";

export function useActiveJobs(
  connected: boolean,
  onNavigateRoute: (route: StudioRoute) => void,
  onOpenDatasetTaskAction?: (action: Omit<DatasetTaskAction, "nonce">) => void,
  onOpenSystemDrawer?: () => void,
) {
  const [tasks, setTasks] = useState<ActiveTaskInfo[]>([]);
  const [stoppingKeys, setStoppingKeys] = useState<Set<string>>(() => new Set());

  const prevTasksRef = useRef<Map<string, ActiveTaskInfo>>(new Map());
  const hasLoadedInitialRef = useRef(false);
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
      const targetRoute = taskToStudioRoute(task);
      if (targetRoute) {
        onNavigateRoute(targetRoute);
      } else {
        onOpenSystemDrawer?.();
      }
      const action = taskToDatasetAction(task);
      if (action) {
        onOpenDatasetTaskAction?.(action);
      }
    },
    [onNavigateRoute, onOpenDatasetTaskAction, onOpenSystemDrawer],
  );

  const notifyTaskEnded = useCallback(
    async (task: ActiveTaskInfo) => {
      const { status, errorDetail } = await resolveEndedTaskOutcome(task);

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
      } else if (parseUpscalePreviewTask(task)) {
        toast.success(`Upscale previews ready: ${task.label}`, {
          action: {
            label: "Open Previews",
            onClick: () => navigateToTask(task),
          },
        });
      } else if (task.kind === "comparison") {
        toast.success(`Checkpoint previews ready: ${task.label}`, {
          action: {
            label: "Open Comparison",
            onClick: () => navigateToTask(task),
          },
        });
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
      let tasksChanged = false;
      for (const [key, prev] of prevTasksRef.current.entries()) {
        if (!nextMap.has(key)) {
          tasksChanged = true;
          if (manuallyStoppedRef.current.has(key)) {
            manuallyStoppedRef.current.delete(key);
          } else {
            void notifyTaskEnded(prev);
          }
        }
      }
      if (hasLoadedInitialRef.current && !tasksChanged) {
        for (const key of nextMap.keys()) {
          if (!prevTasksRef.current.has(key)) {
            tasksChanged = true;
            break;
          }
        }
      }

      hasLoadedInitialRef.current = true;
      prevTasksRef.current = nextMap;
      setTasks(nextList);
      if (tasksChanged) {
        notifyProjectSummaryChanged();
      }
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

  const handleStopTask = useCallback(
    async (task: ActiveTaskInfo) => {
      const key = taskKey(task);
      manuallyStoppedRef.current.add(key);
      setStoppingKeys((prev) => new Set(prev).add(key));
      try {
        const message = await stopTaskByKind(task);
        toast.info(message);
        notifyProjectSummaryChanged();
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
    },
    [fetchTasks],
  );

  return {
    tasks,
    stoppingKeys,
    navigateToTask,
    handleStopTask,
  };
}
