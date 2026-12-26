import { Cpu, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import type { TrainingJob } from "@/lib/api";

interface TrainingHardwareReportBannerProps {
  job: TrainingJob;
  reporting: boolean;
  onReport: () => void;
  onDismiss: () => void;
}

export function TrainingHardwareReportBanner({
  job,
  reporting,
  onReport,
  onDismiss,
}: TrainingHardwareReportBannerProps) {
  const isCompleted = job.status === "completed";

  return (
    <Card
      size="sm"
      className={
        isCompleted ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-muted/25"
      }
    >
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <Cpu
            className={
              isCompleted
                ? "mt-0.5 size-4 shrink-0 text-emerald-500"
                : "mt-0.5 size-4 shrink-0 text-muted-foreground"
            }
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-medium text-foreground">
              {isCompleted
                ? "Share this run to the Hardware Compatibility Matrix"
                : "Share this hardware result to the Compatibility Matrix"}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Opens a pre-filled, anonymized report on{" "}
              <span className="font-mono">lora-studio-registry</span> ({job.base_model} ·{" "}
              {job.current_step}/{job.total_steps} steps). Nothing is sent automatically.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" disabled={reporting} onClick={onReport}>
            {reporting ? (
              <Spinner className="size-3.5" aria-hidden="true" />
            ) : (
              <Cpu className="size-3.5" aria-hidden="true" />
            )}
            Share HW Report
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Dismiss hardware report banner"
            onClick={onDismiss}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
