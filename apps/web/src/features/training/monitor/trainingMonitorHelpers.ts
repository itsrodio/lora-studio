import type { SampleImage, TrainingCheckpoint, TrainingJob, TrainingMetricPoint } from "@/lib/api";

export function formatCheckpointLabel(cp: TrainingCheckpoint): string {
  if (cp.is_final && cp.step !== null && cp.step !== undefined) {
    return `Step ${cp.step} (Final)`;
  }
  if (cp.is_final) return "Final";
  if (cp.step !== null && cp.step !== undefined) return `Step ${cp.step}`;
  return cp.filename;
}

export const PHASE_LABELS: Record<NonNullable<TrainingJob["phase"]>, string> = {
  exporting: "Exporting Dataset",
  starting: "Starting Training Engine",
  downloading: "Downloading Base Model",
  loading_model: "Loading & Quantizing Model",
  caching: "Caching Dataset Latents",
  training: "Training Progress",
  sampling: "Generating Validation Samples",
  saving: "Saving LoRA Checkpoint",
};

export interface TrainingStreamMessage {
  type: string;
  job?: TrainingJob;
  logs?: string[];
  line?: string;
  replace_last?: boolean;
  metric?: TrainingMetricPoint;
  sample?: SampleImage;
  current_step?: number;
  total_steps?: number;
  steps_per_sec?: number;
  status?: TrainingJob["status"];
  phase?: TrainingJob["phase"];
  phase_message?: string | null;
  phase_progress?: number | null;
  error?: string;
}

export interface MonitorViewState {
  isRunning: boolean;
  canResume: boolean;
  pct: number;
  isPrepPhase: boolean;
  prepLabel: string;
  prepProgress: number | null;
  statusBadgeLabel: string;
}

export function isErrorLogLine(line: string): boolean {
  return (
    line.startsWith("[Error]") ||
    line.includes("Traceback (most recent call last)") ||
    line.includes("Error running job:") ||
    line.includes("GatedRepoError:") ||
    line.includes("OutOfMemoryError:") ||
    line.includes("CUDA out of memory") ||
    line.includes("HIP out of memory") ||
    line.includes("ROCm out of memory") ||
    line.includes("RuntimeError:") ||
    line.includes("OSError:") ||
    line.includes("TypeError:") ||
    line.includes("ValueError:") ||
    line.includes("HTTPStatusError:") ||
    line.includes("AttributeError:")
  );
}

export function logLineClass(line: string): string {
  if (isErrorLogLine(line)) {
    return "text-destructive";
  }
  if (line.startsWith("[LoRA Studio]") || line.startsWith("[Dry-Run]")) {
    return "text-sky-600 dark:text-sky-400";
  }
  if (line.startsWith("WARNING") || line.startsWith("W1") || line.includes("Warning:")) {
    return "text-amber-600 dark:text-amber-300";
  }
  return "";
}

export function applyStreamMetric(prev: TrainingJob, msg: TrainingStreamMessage): TrainingJob {
  const metric = msg.metric;
  if (!metric) return prev;
  const nextStep = msg.current_step ?? metric.step;
  const total = msg.total_steps ?? prev.total_steps;
  const rate = msg.steps_per_sec ?? prev.steps_per_sec;
  const eta = rate && rate > 0 && total > nextStep ? Math.round((total - nextStep) / rate) : 0;
  const prevMetrics = prev.metrics ?? [];
  const nextMetrics =
    prevMetrics.length > 0 && prevMetrics[prevMetrics.length - 1].step === metric.step
      ? [...prevMetrics.slice(0, -1), metric]
      : [...prevMetrics, metric];
  return {
    ...prev,
    current_step: nextStep,
    total_steps: total,
    last_loss: metric.loss,
    steps_per_sec: rate,
    eta_seconds: eta,
    phase: "training",
    phase_message: null,
    phase_progress: null,
    metrics: nextMetrics,
  };
}

export function deriveMonitorViewState(job: TrainingJob): MonitorViewState {
  const isRunning =
    job.status === "running" || job.status === "exporting" || job.status === "pending";
  const canResume = job.status === "stopped" || job.status === "failed";
  const pct =
    job.total_steps > 0 ? Math.min(100, Math.round((job.current_step / job.total_steps) * 100)) : 0;
  const isPrepPhase =
    isRunning &&
    job.current_step === 0 &&
    job.phase !== null &&
    job.phase !== undefined &&
    job.phase !== "training";
  const prepLabel =
    job.phase && job.phase in PHASE_LABELS ? PHASE_LABELS[job.phase] : "Preparing Training";
  const prepProgress =
    job.phase_progress !== null && job.phase_progress !== undefined
      ? Math.max(0, Math.min(100, job.phase_progress))
      : null;
  const statusBadgeLabel =
    isPrepPhase && job.phase === "downloading"
      ? "Downloading"
      : isPrepPhase && job.phase === "loading_model"
        ? "Loading Model"
        : isPrepPhase && job.phase === "caching"
          ? "Caching"
          : job.status;

  return {
    isRunning,
    canResume,
    pct,
    isPrepPhase,
    prepLabel,
    prepProgress,
    statusBadgeLabel,
  };
}

const DISMISSED_HW_REPORT_KEY = "lora-studio:dismissed-hw-report-jobs";
const MAX_DISMISSED_IDS = 100;

export function readDismissedHwReportJobs(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_HW_REPORT_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

export function dismissHwReportJob(jobId: string): void {
  try {
    const next = Array.from(readDismissedHwReportJobs()).filter((id) => id !== jobId);
    next.push(jobId);
    const trimmed = next.slice(-MAX_DISMISSED_IDS);
    window.localStorage.setItem(DISMISSED_HW_REPORT_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors (private mode / quota)
  }
}
