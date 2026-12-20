import type { DatasetAnalyticsResponse, DatasetItem, DatasetSummary } from "@/lib/api";

export type VideoPipelineStepId = "split" | "fps" | "caption";
export type VideoPipelineStepState = "done" | "current" | "pending";

export interface VideoPipelineStep {
  id: VideoPipelineStepId;
  order: number;
  label: string;
  shortMetric: string;
  detail: string;
  state: VideoPipelineStepState;
  issueCount: number;
}

export interface VideoPipelineSummary {
  steps: VideoPipelineStep[];
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  nextStep: VideoPipelineStep | null;
  allDone: boolean;
  tooLongCount: number;
  fpsMismatchCount: number;
  uncaptionedCount: number;
}

export function buildVideoPipeline({
  activeDataset,
  analytics,
  allItems,
}: {
  activeDataset: DatasetSummary | null;
  analytics: DatasetAnalyticsResponse | null;
  allItems: DatasetItem[];
}): VideoPipelineSummary {
  const activeItems = allItems.filter((it) => it.status !== "excluded");
  const fallbackActiveCount =
    activeItems.length > 0
      ? activeItems.length
      : Math.max(0, (activeDataset?.item_count ?? 0) - (activeDataset?.excluded_count ?? 0));
  const activeCount = analytics?.active_items ?? fallbackActiveCount;

  const videoStats = analytics?.video ?? null;
  const tooLongCount =
    videoStats?.too_long_count ??
    activeItems.filter((it) => (it.effective_duration_sec ?? it.duration_sec ?? 0) > 10).length;
  const fpsMismatchCount = videoStats?.fps_mismatch_count ?? 0;
  const dominantFps = videoStats?.dominant_fps ?? null;

  const captionedCount = analytics?.captions.captioned_count ?? activeDataset?.tagged_count ?? 0;
  const uncaptionedCount =
    analytics?.captions.uncaptioned_count ?? Math.max(0, activeCount - captionedCount);

  const rawSteps: Array<Omit<VideoPipelineStep, "state"> & { done: boolean }> = [
    {
      id: "split",
      order: 1,
      label: "Scene Split",
      done: activeCount > 0 && tooLongCount === 0,
      shortMetric: tooLongCount > 0 ? `${tooLongCount} long` : "clean",
      detail:
        tooLongCount > 0
          ? `${tooLongCount} clip(s) longer than 10s — split into focused scenes before training.`
          : "All active clips are within recommended clip duration.",
      issueCount: tooLongCount,
    },
    {
      id: "fps",
      order: 2,
      label: "Resample FPS",
      done: activeCount > 0 && fpsMismatchCount === 0,
      shortMetric:
        fpsMismatchCount > 0
          ? `${fpsMismatchCount} mismatch`
          : dominantFps
            ? `${Math.round(dominantFps)} fps`
            : "ready",
      detail:
        fpsMismatchCount > 0
          ? `${fpsMismatchCount} clip(s) differ from dominant ${dominantFps ? `${Math.round(dominantFps * 10) / 10} fps` : "FPS"} — normalize frame rate for Video LoRA.`
          : dominantFps
            ? `All active clips match ${dominantFps} fps.`
            : "Frame rates are consistent across clips.",
      issueCount: fpsMismatchCount,
    },
    {
      id: "caption",
      order: 3,
      label: "Video Caption",
      done: activeCount > 0 && uncaptionedCount === 0,
      shortMetric: `${captionedCount}/${activeCount}`,
      detail:
        uncaptionedCount > 0
          ? `${uncaptionedCount} clip(s) still need multi-frame motion captions.`
          : `All ${activeCount} active clips are captioned.`,
      issueCount: uncaptionedCount,
    },
  ];

  let assignedCurrent = false;
  let completedCount = 0;
  let nextStep: VideoPipelineStep | null = null;

  const steps: VideoPipelineStep[] = rawSteps.map(({ done, ...rest }) => {
    let state: VideoPipelineStepState;
    if (done) {
      state = "done";
      completedCount += 1;
    } else if (!assignedCurrent) {
      state = "current";
      assignedCurrent = true;
    } else {
      state = "pending";
    }
    const step: VideoPipelineStep = { ...rest, state };
    if (state === "current") {
      nextStep = step;
    }
    return step;
  });

  const totalSteps = steps.length;
  return {
    steps,
    completedCount,
    totalSteps,
    progressPct: Math.round((completedCount / totalSteps) * 100),
    nextStep,
    allDone: activeCount > 0 && completedCount === totalSteps,
    tooLongCount,
    fpsMismatchCount,
    uncaptionedCount,
  };
}
