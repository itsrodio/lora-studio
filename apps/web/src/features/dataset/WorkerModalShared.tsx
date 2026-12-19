import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  KeyRound,
  RotateCcw,
  Square,
} from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DialogFooter } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import type { WorkerJobStatus } from "@/hooks/useDatasetWorkerJob";
import type { RuntimeInstallStatus } from "@/lib/api";

interface WorkerRuntimeInstallAlertProps {
  title: string;
  description: ReactNode;
  installStatus: RuntimeInstallStatus | null;
  isInstalling: boolean;
  onInstall: () => void;
  installButtonLabel?: string;
  installingButtonLabel?: string;
}

export function WorkerRuntimeInstallAlert({
  title,
  description,
  installStatus,
  isInstalling,
  onInstall,
  installButtonLabel = "Install / Update ML Runtime",
  installingButtonLabel = "Installing ML Runtime...",
}: WorkerRuntimeInstallAlertProps) {
  return (
    <Alert className="border-amber-500/40 bg-amber-500/10">
      <AlertTriangle className="text-amber-500" />
      <AlertTitle className="text-xs text-amber-700 dark:text-amber-300">{title}</AlertTitle>
      <AlertDescription className="space-y-2.5 text-xs">
        <div>{description}</div>
        {installStatus && installStatus.status !== "idle" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="truncate pr-2 text-foreground">{installStatus.message}</span>
              <span className="tabular-nums text-muted-foreground">{installStatus.progress}%</span>
            </div>
            <Progress
              value={installStatus.progress}
              className="[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-amber-400"
            />
          </div>
        )}
        <div>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={isInstalling}
            onClick={onInstall}
          >
            {isInstalling ? (
              <>
                <Spinner className="size-3.5" />
                {installingButtonLabel}
              </>
            ) : (
              <>
                <Download className="size-3.5" />
                {installButtonLabel}
              </>
            )}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

interface WorkerJobProgressCardProps {
  jobStatus: WorkerJobStatus;
  runningIndicatorClass?: string;
  onOpenSettings?: () => void;
}

export function WorkerJobProgressCard({
  jobStatus,
  runningIndicatorClass = "[&_[data-slot=progress-indicator]]:bg-primary",
  onOpenSettings,
}: WorkerJobProgressCardProps) {
  const isCompleted = jobStatus.status === "completed";
  const isCancelled = jobStatus.status === "cancelled";
  const isFailed = jobStatus.status === "failed";
  const pct = jobStatus.total > 0 ? Math.round((jobStatus.processed / jobStatus.total) * 100) : 0;
  const stagePctMatch =
    jobStatus.status === "running" && jobStatus.processed === 0 && jobStatus.message
      ? /(\d{1,3})%/.exec(jobStatus.message)
      : null;
  const stagePct = stagePctMatch ? Math.max(0, Math.min(100, Number(stagePctMatch[1]))) : null;
  const barPct = isCompleted ? 100 : (stagePct ?? pct);

  return (
    <Card
      size="sm"
      className={
        isCompleted
          ? "border-emerald-500/40 bg-emerald-500/10"
          : isCancelled
            ? "border-amber-500/35 bg-amber-500/5"
            : isFailed
              ? "border-destructive/40 bg-destructive/5"
              : "bg-background/60"
      }
    >
      <CardContent className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <Badge
            variant={isFailed ? "destructive" : "secondary"}
            className={`gap-1 capitalize ${
              isCompleted
                ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                : isCancelled
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : ""
            }`}
          >
            {isCompleted && <CheckCircle2 className="size-3" />}
            {isCancelled && <Ban className="size-3" />}
            {stagePct !== null ? "Loading model" : jobStatus.status}
          </Badge>
          <span className="tabular-nums text-muted-foreground">
            {jobStatus.processed} / {jobStatus.total} ({barPct}%)
          </span>
        </div>
        <Progress
          value={barPct}
          className={`[&_[data-slot=progress-track]]:h-2 ${
            isFailed
              ? "[&_[data-slot=progress-indicator]]:bg-destructive"
              : isCompleted
                ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                : isCancelled
                  ? "[&_[data-slot=progress-indicator]]:bg-amber-500/75"
                  : runningIndicatorClass
          }`}
        />
        {jobStatus.message && (
          <p
            className={`text-xs break-words ${
              isFailed
                ? "text-destructive"
                : isCompleted
                  ? "font-medium text-emerald-700 dark:text-emerald-300"
                  : isCancelled
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-muted-foreground"
            }`}
          >
            {jobStatus.message}
          </p>
        )}
        {jobStatus.error && jobStatus.error !== jobStatus.message && (
          <p className="text-xs break-words text-destructive">{jobStatus.error}</p>
        )}
        {jobStatus.status === "failed" &&
          onOpenSettings &&
          /hf_token|hugging face|rate limit|429|401|403/i.test(
            `${jobStatus.message ?? ""} ${jobStatus.error ?? ""}`,
          ) && (
            <div className="pt-1">
              <Button type="button" size="xs" variant="outline" onClick={onOpenSettings}>
                <KeyRound className="size-3.5" />
                Open Settings (HF_TOKEN)
              </Button>
            </div>
          )}
      </CardContent>
    </Card>
  );
}

interface WorkerModalFooterProps {
  isRunning: boolean;
  isCompleted: boolean;
  startDisabled: boolean;
  startIcon: ReactNode;
  startLabel: string;
  stopLabel: string;
  onClose: () => void;
  onStart: () => void;
  onStop: () => void;
}

export function WorkerModalFooter({
  isRunning,
  isCompleted,
  startDisabled,
  startIcon,
  startLabel,
  stopLabel,
  onClose,
  onStart,
  onStop,
}: WorkerModalFooterProps) {
  return (
    <DialogFooter>
      {isRunning ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Run in Background
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={onStop}>
            <Square className="size-3.5" />
            {stopLabel}
          </Button>
        </>
      ) : isCompleted ? (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onStart}
            disabled={startDisabled}
          >
            <RotateCcw className="size-3.5" />
            Run Again
          </Button>
          <Button type="button" size="sm" onClick={onClose}>
            <CheckCircle2 className="size-3.5" />
            Done
          </Button>
        </>
      ) : (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button type="button" size="sm" onClick={onStart} disabled={startDisabled}>
            {startIcon}
            {startLabel}
          </Button>
        </>
      )}
    </DialogFooter>
  );
}
