import { ArrowUpRight, Square } from "lucide-react";
import { TaskIcon } from "@/components/TaskIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ActiveTaskInfo } from "@/lib/api";
import {
  formatTaskCounter,
  progressBarClass,
  taskDestinationLabel,
  taskStopTooltip,
} from "./task-dock-helpers";

interface ActiveJobRowProps {
  task: ActiveTaskInfo;
  isStopping: boolean;
  onInspect: (task: ActiveTaskInfo) => void;
  onNavigate: (task: ActiveTaskInfo) => void;
  onStop: (task: ActiveTaskInfo) => void;
}

export function ActiveJobRow({
  task,
  isStopping,
  onInspect,
  onNavigate,
  onStop,
}: ActiveJobRowProps) {
  const indeterminate = task.progress === null || task.progress === undefined;
  const progressValue = indeterminate ? 15 : Math.max(2, task.progress ?? 0);
  const counterText = formatTaskCounter(task);

  return (
    <div className="space-y-1.5 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onInspect(task)}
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
                  onClick={() => onNavigate(task)}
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
                  onClick={() => onStop(task)}
                  className="size-5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                />
              }
            >
              {isStopping ? <Spinner className="size-3" /> : <Square className="size-3" />}
            </TooltipTrigger>
            <TooltipContent>{taskStopTooltip(task.kind)}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {task.detail && (
        <p className="truncate text-[11px] leading-tight text-muted-foreground" title={task.detail}>
          {task.detail}
        </p>
      )}

      <Progress value={progressValue} className={progressBarClass(task.kind, indeterminate)} />
    </div>
  );
}
