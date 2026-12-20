import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { TrainingConfig } from "@/lib/api";

interface TrainingAdvancedSectionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: TrainingConfig;
  effectiveOptimizer: NonNullable<TrainingConfig["optimizer"]>;
  effectiveDtype: NonNullable<TrainingConfig["dtype"]>;
  effectivePreviewMode: NonNullable<TrainingConfig["preview_mode"]>;
  children: ReactNode;
}

export function TrainingAdvancedSection({
  open,
  onOpenChange,
  config,
  effectiveOptimizer,
  effectiveDtype,
  effectivePreviewMode,
  children,
}: TrainingAdvancedSectionProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger
        render={
          <button
            type="button"
            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground motion-safe:transition-transform",
              open && "rotate-90",
            )}
            aria-hidden="true"
          />
          <span>Advanced Hyperparameters &amp; Samples</span>
        </span>

        {!open && (
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
              Rank {config.lora_rank ?? 16}/{config.lora_alpha ?? 16}
            </Badge>
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
              {config.steps ?? 1000} steps
            </Badge>
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
              LR {config.learning_rate ?? 0.0001}
            </Badge>
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {effectiveOptimizer} · {effectiveDtype}
            </Badge>
            {config.checkpoint_count && (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                {config.checkpoint_count} ckpts
              </Badge>
            )}
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {effectivePreviewMode === "during"
                ? "Live previews"
                : effectivePreviewMode === "off"
                  ? "No previews"
                  : "Post-train"}
            </Badge>
            {config.dry_run && (
              <Badge
                variant="outline"
                className="h-5 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
              >
                Dry-Run
              </Badge>
            )}
          </span>
        )}
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-4 space-y-5">{children}</CollapsibleContent>
    </Collapsible>
  );
}
