import { ArrowUpRight, CheckCircle2, Square } from "lucide-react";
import { TaskIcon } from "@/components/TaskIcon";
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
import type { ActiveTaskInfo } from "@/lib/api";
import { taskKindLabel } from "@/lib/task-utils";
import { formatInspectCounter, progressBarClass, taskDestinationLabel } from "./task-dock-helpers";

interface TaskInspectDialogProps {
  open: boolean;
  task: ActiveTaskInfo | null;
  isFinished: boolean;
  isStopping: boolean;
  onClose: () => void;
  onNavigate: (task: ActiveTaskInfo) => void;
  onStop: (task: ActiveTaskInfo) => void;
}

export function TaskInspectDialog({
  open,
  task,
  isFinished,
  isStopping,
  onClose,
  onNavigate,
  onStop,
}: TaskInspectDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {task && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <TaskIcon kind={task.kind} className="size-4" />
              <span>{taskKindLabel(task.kind)}</span>
              {task.subtitle && (
                <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                  {task.subtitle}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="truncate">{task.label}</DialogDescription>
          </DialogHeader>

          <div
            className={`space-y-2.5 rounded-lg border p-3 ${
              isFinished ? "border-emerald-500/40 bg-emerald-500/10" : "border-border bg-muted/25"
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <Badge
                variant="secondary"
                className={`gap-1 ${
                  isFinished
                    ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                    : ""
                }`}
              >
                {isFinished ? (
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
                {formatInspectCounter(task, isFinished)}
              </span>
            </div>

            <Progress
              value={
                isFinished
                  ? 100
                  : task.progress !== null && task.progress !== undefined
                    ? Math.max(2, task.progress)
                    : 18
              }
              className={
                isFinished
                  ? "[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-emerald-500"
                  : progressBarClass(
                      task.kind,
                      task.progress === null || task.progress === undefined,
                    )
              }
            />

            <p
              className={`text-xs ${
                isFinished
                  ? "font-medium text-emerald-700 dark:text-emerald-300"
                  : "text-muted-foreground"
              }`}
            >
              {isFinished
                ? `${taskKindLabel(task.kind)} finished. VRAM released.`
                : task.detail || "Running in isolated background worker..."}
            </p>
          </div>

          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onClose();
                onNavigate(task);
              }}
            >
              <ArrowUpRight className="size-3.5" />
              {taskDestinationLabel(task.kind)}
            </Button>

            <div className="flex items-center gap-2">
              {isFinished ? (
                <Button type="button" size="sm" onClick={onClose}>
                  <CheckCircle2 className="size-3.5" />
                  Done
                </Button>
              ) : (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={onClose}>
                    Hide
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={isStopping}
                    onClick={() => {
                      onStop(task);
                      onClose();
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
}
