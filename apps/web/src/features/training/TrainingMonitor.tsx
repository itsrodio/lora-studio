import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import {
  type TrainingQuickFix,
  TrainingTroubleshootingCard,
} from "@/features/training/TrainingTroubleshootingCard";
import { YamlCodeBlock } from "@/features/training/YamlCodeBlock";
import { api, type TrainingJob } from "@/lib/api";
import { openExternalUrl } from "@/lib/external-links";
import { TrainingCheckpointsCard } from "./monitor/TrainingCheckpointsCard";
import { TrainingComparisonCard } from "./monitor/TrainingComparisonCard";
import { TrainingConsoleCard } from "./monitor/TrainingConsoleCard";
import { TrainingHardwareReportBanner } from "./monitor/TrainingHardwareReportBanner";
import { TrainingMonitorHeaderCard } from "./monitor/TrainingMonitorHeaderCard";
import {
  deriveMonitorViewState,
  dismissHwReportJob,
  readDismissedHwReportJobs,
} from "./monitor/trainingMonitorHelpers";
import { TrainingSampleGalleryCard } from "./monitor/TrainingSampleGalleryCard";
import { TrainingTelemetryCard } from "./monitor/TrainingTelemetryCard";
import { useTrainingJobStream } from "./monitor/useTrainingJobStream";

interface TrainingMonitorProps {
  job: TrainingJob;
  onJobUpdated: (job: TrainingJob) => void;
  onEditConfig?: (job: TrainingJob) => void;
  onApplyQuickFix?: (job: TrainingJob, fix: TrainingQuickFix) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  onRequestDelete?: (job: TrainingJob) => void;
}

export function TrainingMonitor({
  job,
  onJobUpdated,
  onEditConfig,
  onApplyQuickFix,
  onOpenSettings,
  onRequestDelete,
}: TrainingMonitorProps) {
  const { liveJob, logs, resuming, handleStop, handleResume } = useTrainingJobStream(
    job,
    onJobUpdated,
  );
  const [yamlOpen, setYamlOpen] = useState(false);
  const [reportingHardware, setReportingHardware] = useState(false);
  const [dismissedHwReportIds, setDismissedHwReportIds] = useState<Set<string>>(() =>
    readDismissedHwReportJobs(),
  );

  const viewState = deriveMonitorViewState(liveJob);
  const canReportHardware =
    (liveJob.status === "completed" || liveJob.status === "failed") && !liveJob.config.dry_run;
  const showHwReportBanner =
    canReportHardware &&
    liveJob.diagnosis?.code !== "interrupted" &&
    !dismissedHwReportIds.has(liveJob.id);

  const handleDismissHwReportBanner = () => {
    dismissHwReportJob(liveJob.id);
    setDismissedHwReportIds((prev) => {
      const next = new Set(prev);
      next.add(liveJob.id);
      return next;
    });
  };

  const handleReportHardware = async () => {
    setReportingHardware(true);
    try {
      const report = await api.getTrainingHardwareReport(liveJob.id);
      await openExternalUrl(report.github_issue_url);
      toast.success("Opened pre-filled Hardware Report on GitHub", {
        description: report.is_remote
          ? "Remote run — fill in the remote host GPU, VRAM, and OS before submitting."
          : "Nothing is sent automatically — review the pre-filled fields and submit on GitHub.",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to prepare hardware report");
    } finally {
      setReportingHardware(false);
    }
  };

  return (
    <div className="space-y-5">
      <TrainingMonitorHeaderCard
        job={liveJob}
        statusBadgeLabel={viewState.statusBadgeLabel}
        isRunning={viewState.isRunning}
        canResume={viewState.canResume}
        resuming={resuming}
        canReportHardware={canReportHardware}
        reportingHardware={reportingHardware}
        onResume={() => void handleResume()}
        onStop={() => void handleStop()}
        onOpenYaml={() => setYamlOpen(true)}
        onReportHardware={() => void handleReportHardware()}
        onEditConfig={onEditConfig}
        onRequestDelete={onRequestDelete}
      />

      {showHwReportBanner && (
        <TrainingHardwareReportBanner
          job={liveJob}
          reporting={reportingHardware}
          onReport={() => void handleReportHardware()}
          onDismiss={handleDismissHwReportBanner}
        />
      )}

      {liveJob.diagnosis ? (
        <TrainingTroubleshootingCard
          job={liveJob}
          diagnosis={liveJob.diagnosis}
          logs={logs}
          onRetry={viewState.canResume ? () => void handleResume() : undefined}
          onOpenSettings={onOpenSettings}
          onApplyQuickFix={onApplyQuickFix}
        />
      ) : (
        liveJob.error_message && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{liveJob.error_message}</AlertDescription>
          </Alert>
        )
      )}

      <TrainingTelemetryCard job={liveJob} viewState={viewState} />

      <TrainingComparisonCard job={liveJob} />

      <TrainingCheckpointsCard
        jobId={liveJob.id}
        jobName={liveJob.name}
        checkpoints={liveJob.checkpoints ?? []}
      />

      {((liveJob.samples?.length ?? 0) > 0 ||
        liveJob.config.preview_mode === "during" ||
        viewState.isRunning) && (
        <TrainingSampleGalleryCard
          samples={liveJob.samples ?? []}
          sampleEvery={liveJob.config.sample_every ?? 250}
          previewMode={liveJob.config.preview_mode}
        />
      )}

      <TrainingConsoleCard
        jobId={liveJob.id}
        jobName={liveJob.name}
        status={liveJob.status}
        hasLog={Boolean(liveJob.has_log)}
        logs={logs}
      />

      {/* YAML Modal */}
      <Dialog open={yamlOpen} onOpenChange={setYamlOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Generated Training Config</DialogTitle>
            <DialogDescription>Saved to {liveJob.work_dir}</DialogDescription>
          </DialogHeader>
          <YamlCodeBlock value={liveJob.yaml_config} className="max-h-[65vh]" />
        </DialogContent>
      </Dialog>
    </div>
  );
}
