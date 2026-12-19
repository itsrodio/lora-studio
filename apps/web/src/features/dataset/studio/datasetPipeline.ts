import type { DatasetAnalyticsResponse, DatasetItem, DatasetSummary } from "@/lib/api";

export type DatasetPipelineStepId = "clean" | "crop" | "upscale" | "caption";
export type DatasetPipelineStepState = "done" | "current" | "pending";

export interface DatasetPipelineStep {
  id: DatasetPipelineStepId;
  order: number;
  label: string;
  shortMetric: string;
  detail: string;
  state: DatasetPipelineStepState;
  issueCount: number;
}

export interface DatasetPipelineSummary {
  steps: DatasetPipelineStep[];
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  nextStep: DatasetPipelineStep | null;
  allDone: boolean;
  duplicateGroupsCount: number;
  blurryCount: number;
  lowResCount: number;
}

export function buildDatasetPipeline({
  activeDataset,
  analytics,
  allItems,
}: {
  activeDataset: DatasetSummary | null;
  analytics: DatasetAnalyticsResponse | null;
  allItems: DatasetItem[];
}): DatasetPipelineSummary {
  const activeItems = allItems.filter((it) => it.status !== "excluded");
  const fallbackActiveCount =
    activeItems.length > 0
      ? activeItems.length
      : Math.max(0, (activeDataset?.item_count ?? 0) - (activeDataset?.excluded_count ?? 0));
  const activeCount = analytics?.active_items ?? fallbackActiveCount;

  const duplicateGroupsCount = analytics?.duplicate_groups_count ?? 0;
  const blurryCount = analytics?.blurry_count ?? activeItems.filter((it) => it.is_blurry).length;
  const cleanIssueCount = duplicateGroupsCount + blurryCount;

  const croppedCount = activeItems.filter((it) => Boolean(it.crop)).length;
  const riskyCropCount =
    analytics?.high_crop_loss_count ?? activeItems.filter((it) => it.crop_loss_pct >= 12).length;
  const lowResCount =
    analytics?.resolution.low_res_count ?? activeItems.filter((it) => it.is_low_res).length;
  const captionedCount = analytics?.captions.captioned_count ?? activeDataset?.tagged_count ?? 0;
  const uncaptionedCount =
    analytics?.captions.uncaptioned_count ?? Math.max(0, activeCount - captionedCount);

  const cleanShortMetric =
    duplicateGroupsCount > 0 && blurryCount > 0
      ? `${duplicateGroupsCount} dup · ${blurryCount} soft`
      : duplicateGroupsCount > 0
        ? `${duplicateGroupsCount} dup`
        : blurryCount > 0
          ? `${blurryCount} soft`
          : "clean";

  const cleanDetail =
    duplicateGroupsCount > 0 && blurryCount > 0
      ? `${duplicateGroupsCount} duplicate group(s) and ${blurryCount} soft/blurry image(s) — exclude unwanted shots before running GPU tools.`
      : duplicateGroupsCount > 0
        ? `${duplicateGroupsCount} duplicate group(s) detected — clean duplicates before running GPU tools.`
        : blurryCount > 0
          ? `${blurryCount} soft/blurry image(s) detected — review and exclude unwanted shots first.`
          : "No duplicate groups or blurry frames detected.";

  const rawSteps: Array<Omit<DatasetPipelineStep, "state"> & { done: boolean }> = [
    {
      id: "clean",
      order: 1,
      label: "Clean",
      done: activeCount > 0 && cleanIssueCount === 0,
      shortMetric: cleanShortMetric,
      detail: cleanDetail,
      issueCount: cleanIssueCount,
    },
    {
      id: "crop",
      order: 2,
      label: "Crop",
      done: activeCount > 0 && riskyCropCount === 0,
      shortMetric:
        riskyCropCount > 0
          ? `${riskyCropCount} risky`
          : croppedCount > 0
            ? `${croppedCount}/${activeCount}`
            : "clean",
      detail:
        riskyCropCount > 0
          ? `${riskyCropCount} image(s) have high crop loss — frame subjects before captioning.`
          : croppedCount > 0
            ? `${croppedCount} of ${activeCount} images have saved crop frames.`
            : `All ${activeCount} active images fit buckets with low crop loss.`,
      issueCount: riskyCropCount,
    },
    {
      id: "upscale",
      order: 3,
      label: "Upscale",
      done: activeCount > 0 && lowResCount === 0,
      shortMetric: lowResCount > 0 ? `${lowResCount} low-res` : "HD",
      detail:
        lowResCount > 0
          ? `${lowResCount} image(s) below target resolution — upscale or exclude unwanted ones before captioning.`
          : "All active images meet the resolution target.",
      issueCount: lowResCount,
    },
    {
      id: "caption",
      order: 4,
      label: "Caption",
      done: activeCount > 0 && uncaptionedCount === 0,
      shortMetric: `${captionedCount}/${activeCount}`,
      detail:
        uncaptionedCount > 0
          ? `${uncaptionedCount} image(s) still need captions before training.`
          : `All ${activeCount} active images are captioned.`,
      issueCount: uncaptionedCount,
    },
  ];

  let assignedCurrent = false;
  let completedCount = 0;
  let nextStep: DatasetPipelineStep | null = null;

  const steps: DatasetPipelineStep[] = rawSteps.map(({ done, ...rest }) => {
    let state: DatasetPipelineStepState;
    if (done) {
      state = "done";
      completedCount += 1;
    } else if (!assignedCurrent) {
      state = "current";
      assignedCurrent = true;
    } else {
      state = "pending";
    }
    const step: DatasetPipelineStep = { ...rest, state };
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
    duplicateGroupsCount,
    blurryCount,
    lowResCount,
  };
}
