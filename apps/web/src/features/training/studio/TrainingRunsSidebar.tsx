import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { TrainingJob } from "@/lib/api";
import { statusDotClass } from "./trainingConfigHelpers";

interface TrainingRunsSidebarProps {
  jobs: TrainingJob[];
  isMonitorMode: boolean;
  selectedJobId: string | null;
  onNewRun: () => void;
  onSelectJob: (jobId: string) => void;
  onDeleteJob: (job: TrainingJob) => void;
}

export function TrainingRunsSidebar({
  jobs,
  isMonitorMode,
  selectedJobId,
  onNewRun,
  onSelectJob,
  onDeleteJob,
}: TrainingRunsSidebarProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-card/40">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Training Runs
          </h2>
          <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
            {jobs.length}
          </Badge>
        </div>
        <Button type="button" size="xs" onClick={onNewRun}>
          <Plus className="size-3.5" />
          New Run
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {jobs.length === 0 ? (
            <Empty className="border border-dashed border-border/70 p-4">
              <EmptyHeader>
                <EmptyDescription className="text-xs">
                  No LoRA training runs yet. Configure your first photo LoRA on the right.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ItemGroup className="gap-1">
              {jobs.map((job) => {
                const active = isMonitorMode && selectedJobId === job.id;
                return (
                  <Item
                    key={job.id}
                    size="xs"
                    className={`group flex-nowrap items-start transition ${
                      active
                        ? "border-primary/40 bg-accent text-accent-foreground"
                        : "hover:bg-muted/60"
                    }`}
                  >
                    <ItemContent className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectJob(job.id)}
                        className="w-full cursor-pointer text-left outline-none focus-visible:underline"
                      >
                        <ItemTitle className="w-full truncate text-xs font-medium">
                          {job.name}
                        </ItemTitle>
                        <ItemDescription className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums">
                          <span
                            className={`inline-block size-1.5 shrink-0 rounded-full ${statusDotClass(job.status)}`}
                          />
                          {job.status === "running" &&
                          job.current_step === 0 &&
                          job.phase === "downloading" ? (
                            <>
                              <span>Downloading</span>
                              {job.phase_progress !== null && job.phase_progress !== undefined && (
                                <>
                                  <span>·</span>
                                  <span>{job.phase_progress}%</span>
                                </>
                              )}
                            </>
                          ) : (
                            <>
                              <span className="capitalize">{job.status}</span>
                              <span>·</span>
                              <span>
                                {job.current_step}/{job.total_steps}
                              </span>
                            </>
                          )}
                        </ItemDescription>
                      </button>
                    </ItemContent>
                    {job.status !== "running" && (
                      <ItemActions>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Delete run ${job.name}`}
                          onClick={() => onDeleteJob(job)}
                          className="text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </ItemActions>
                    )}
                  </Item>
                );
              })}
            </ItemGroup>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
