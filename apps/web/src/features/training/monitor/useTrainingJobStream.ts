import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, resolveApiUrl, type TrainingJob } from "@/lib/api";
import { notifyActiveJobsChanged, notifyProjectSummaryChanged } from "@/lib/jobs-events";
import { applyStreamMetric, type TrainingStreamMessage } from "./trainingMonitorHelpers";

export function useTrainingJobStream(
  initialJob: TrainingJob,
  onJobUpdated: (job: TrainingJob) => void,
) {
  const [liveJob, setLiveJob] = useState<TrainingJob>(initialJob);
  const [logs, setLogs] = useState<string[]>([]);
  const [resuming, setResuming] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const onJobUpdatedRef = useRef(onJobUpdated);

  useEffect(() => {
    onJobUpdatedRef.current = onJobUpdated;
  });

  useEffect(() => {
    let cancelled = false;
    const es = new EventSource(resolveApiUrl(`/api/training/jobs/${initialJob.id}/stream`));

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as TrainingStreamMessage;

        if (msg.type === "snapshot" && msg.job) {
          setLiveJob(msg.job);
          if (msg.logs) setLogs(msg.logs);
          onJobUpdatedRef.current(msg.job);
          if (
            msg.job.status !== initialJob.status ||
            msg.job.has_artifact !== initialJob.has_artifact
          ) {
            notifyProjectSummaryChanged(msg.job.dataset_id);
          }
        } else if (msg.type === "log" && msg.line) {
          const line = msg.line;
          const replaceLast = Boolean(msg.replace_last);
          setLogs((prev) => {
            if (replaceLast && prev.length > 0) {
              return [...prev.slice(0, -1), line];
            }
            return [...prev.slice(-300), line];
          });
        } else if (msg.type === "phase" && msg.phase) {
          setLiveJob((prev) => ({
            ...prev,
            phase: msg.phase,
            phase_message: msg.phase_message ?? null,
            phase_progress: msg.phase_progress ?? null,
          }));
        } else if (msg.type === "metric" && msg.metric) {
          setLiveJob((prev) => applyStreamMetric(prev, msg));
        } else if (msg.type === "sample" && msg.sample) {
          const sample = msg.sample;
          setLiveJob((prev) => {
            const existing = prev.samples ?? [];
            if (existing.some((s) => s.filename === sample.filename)) return prev;
            return { ...prev, samples: [...existing, sample] };
          });
        } else if (msg.type === "status" && msg.status) {
          void api
            .getTrainingJob(initialJob.id)
            .then((fresh) => {
              if (cancelled) return;
              setLiveJob(fresh);
              onJobUpdatedRef.current(fresh);
              notifyActiveJobsChanged();
              notifyProjectSummaryChanged(fresh.dataset_id);
            })
            .catch(() => {
              notifyActiveJobsChanged();
              notifyProjectSummaryChanged(initialJob.dataset_id);
            });
          if (msg.status === "completed" || msg.status === "stopped" || msg.status === "failed") {
            es.close();
          }
        }
      } catch {
        // ignore keepalive
      }
    };

    es.onerror = () => {
      es.close();
    };

    return () => {
      cancelled = true;
      es.close();
    };
  }, [
    initialJob.dataset_id,
    initialJob.has_artifact,
    initialJob.id,
    initialJob.status,
    streamNonce,
  ]);

  const handleStop = async () => {
    try {
      const updated = await api.stopTrainingJob(liveJob.id);
      setLiveJob(updated);
      onJobUpdatedRef.current(updated);
      notifyActiveJobsChanged();
      notifyProjectSummaryChanged(updated.dataset_id);
      toast.info(`Stopped training run "${liveJob.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to stop training job");
    }
  };

  const handleResume = async () => {
    setResuming(true);
    try {
      const restarted = await api.resumeTrainingJob(liveJob.id);
      setLogs([]);
      setLiveJob(restarted);
      onJobUpdatedRef.current(restarted);
      notifyActiveJobsChanged();
      notifyProjectSummaryChanged(restarted.dataset_id);
      setStreamNonce((n) => n + 1);
      toast.success(
        liveJob.has_artifact
          ? `Resumed training run "${restarted.name}"`
          : `Restarted training run "${restarted.name}"`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restart training job");
    } finally {
      setResuming(false);
    }
  };

  return {
    liveJob,
    logs,
    resuming,
    handleStop,
    handleResume,
  };
}
