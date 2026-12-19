import { cn } from "cn";
import { CheckCircle2, ChevronRight, Flame, Images, PackageCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { DatasetSummary } from "@/lib/api";

export type ProjectStep = "data" | "prepare" | "train" | "export";

interface ProjectStepperProps {
  activeStep: ProjectStep;
  project: DatasetSummary | null;
  onSelectStep: (step: ProjectStep) => void;
}

interface StepDef {
  id: ProjectStep;
  order: number;
  label: string;
  icon: typeof Images;
}

const STEPS: readonly StepDef[] = [
  { id: "data", order: 1, label: "Data", icon: Images },
  { id: "prepare", order: 2, label: "Prepare", icon: Sparkles },
  { id: "train", order: 3, label: "Train", icon: Flame },
  { id: "export", order: 4, label: "Test / Export", icon: PackageCheck },
];

export function ProjectStepper({ activeStep, project, onSelectStep }: ProjectStepperProps) {
  const itemCount = project?.item_count ?? 0;
  const activeItems = Math.max(0, itemCount - (project?.excluded_count ?? 0));
  const taggedCount = project?.tagged_count ?? 0;
  const artifactCount = project?.artifact_count ?? 0;
  const activeRunCount = project?.active_run_count ?? 0;

  const isDone: Record<ProjectStep, boolean> = {
    data: itemCount > 0,
    prepare: activeItems > 0 && taggedCount >= activeItems,
    train: artifactCount > 0,
    export: artifactCount > 0,
  };

  return (
    <nav
      aria-label="Project workflow steps"
      className="inline-flex min-w-0 items-center gap-0.5 rounded-lg border border-border/80 bg-muted/40 p-0.5"
    >
      {STEPS.map((step, idx) => {
        const Icon = step.icon;
        const active = activeStep === step.id;
        const done = isDone[step.id];
        const isTrainingActive = step.id === "train" && activeRunCount > 0;

        return (
          <div key={step.id} className="inline-flex items-center gap-0.5">
            {idx > 0 && (
              <ChevronRight
                className="hidden size-3 shrink-0 text-muted-foreground/45 md:block"
                aria-hidden="true"
              />
            )}
            <button
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => onSelectStep(step.id)}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              {isTrainingActive ? (
                <span
                  className="size-2 shrink-0 animate-pulse rounded-full bg-sky-500"
                  aria-hidden="true"
                />
              ) : done && step.id !== "export" ? (
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
              ) : (
                <Icon
                  className={cn("size-3.5 shrink-0", active && "text-primary")}
                  aria-hidden="true"
                />
              )}
              <span className={active ? "inline" : "hidden sm:inline"}>
                {step.order}. {step.label}
              </span>
              {step.id === "export" && artifactCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 bg-emerald-500/15 px-1 text-[10px] tabular-nums text-emerald-700 dark:text-emerald-300"
                >
                  {artifactCount}
                </Badge>
              )}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
