import { type Dispatch, type RefObject, type SetStateAction, useCallback, useState } from "react";
import { toast } from "sonner";
import type { TrainingQuickFix } from "@/features/training/TrainingTroubleshootingCard";
import {
  api,
  type TrainingConfig,
  type TrainingJob,
  type TrainingPreflightCheck,
  type TrainingPresetsResponse,
  type VramPreset,
  type YamlPreviewResponse,
} from "@/lib/api";
import { notifyActiveJobsChanged, notifyProjectSummaryChanged } from "@/lib/jobs-events";
import { projectRoute, type StudioRoute } from "@/lib/router";
import { buildFinalTrainingConfig, buildQuickFixResult } from "./trainingConfigHelpers";
import type { TrainingTaskPresetId } from "./trainingTaskPresets";

interface UseTrainingJobActionsParams {
  projectId: string;
  projectTriggerWord: string;
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  effectivePromptsText: string;
  setCustomPromptsText: Dispatch<SetStateAction<string | null>>;
  presetsData: TrainingPresetsResponse | null;
  selectedJobId: string | null;
  setJobs: Dispatch<SetStateAction<TrainingJob[]>>;
  setActivePresetId: Dispatch<SetStateAction<string | null>>;
  setActiveTaskPresetId: Dispatch<SetStateAction<TrainingTaskPresetId | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  appliedSmartDefaultRef: RefObject<boolean>;
  applyPreset: (preset: VramPreset) => void;
  openConfigureMode: () => void;
  openMonitorJob: (jobId: string) => void;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
}

export function useTrainingJobActions({
  projectId,
  projectTriggerWord,
  config,
  setConfig,
  effectivePromptsText,
  setCustomPromptsText,
  presetsData,
  selectedJobId,
  setJobs,
  setActivePresetId,
  setActiveTaskPresetId,
  setError,
  appliedSmartDefaultRef,
  applyPreset,
  openConfigureMode,
  openMonitorJob,
  onNavigateRoute,
}: UseTrainingJobActionsParams) {
  const [yamlPreview, setYamlPreview] = useState<YamlPreviewResponse | null>(null);
  const [yamlOpen, setYamlOpen] = useState(false);
  const [deleteJobTarget, setDeleteJobTarget] = useState<TrainingJob | null>(null);
  const [starting, setStarting] = useState(false);

  const handleEditJobConfig = useCallback(
    (sourceJob: TrainingJob) => {
      appliedSmartDefaultRef.current = true;
      setActiveTaskPresetId(null);
      setActivePresetId(null);
      setConfig({
        ...sourceJob.config,
        dataset_id: projectId,
        trigger_word: projectTriggerWord,
        name:
          sourceJob.status === "completed" ? `${sourceJob.config.name}-v2` : sourceJob.config.name,
      });
      setCustomPromptsText((sourceJob.config.sample_prompts ?? []).join("\n"));
      setError(null);
      openConfigureMode();
      toast.info(`Loaded configuration from "${sourceJob.name}"`);
    },
    [
      appliedSmartDefaultRef,
      openConfigureMode,
      projectId,
      projectTriggerWord,
      setActivePresetId,
      setActiveTaskPresetId,
      setConfig,
      setCustomPromptsText,
      setError,
    ],
  );

  const handleApplyQuickFix = useCallback(
    (sourceJob: TrainingJob, fix: TrainingQuickFix) => {
      if (fix === "repair_engine") {
        openConfigureMode();
        toast.info("Use the Training Engine card at the top to install or repair ai-toolkit");
        return;
      }
      const next = buildQuickFixResult(sourceJob, fix, presetsData);
      setActiveTaskPresetId(null);
      if (next.presetId !== undefined) setActivePresetId(next.presetId);
      setConfig({
        ...next.config,
        dataset_id: projectId,
        trigger_word: projectTriggerWord,
      });
      setCustomPromptsText((sourceJob.config.sample_prompts ?? []).join("\n"));
      setError(null);
      openConfigureMode();
      toast.success(next.message);
    },
    [
      openConfigureMode,
      presetsData,
      projectId,
      projectTriggerWord,
      setActivePresetId,
      setActiveTaskPresetId,
      setConfig,
      setCustomPromptsText,
      setError,
    ],
  );

  const handlePreflightAction = useCallback(
    (action: NonNullable<TrainingPreflightCheck["action"]>) => {
      if (action === "open_dataset") {
        onNavigateRoute(projectRoute(projectId, "prepare"));
      } else if (action === "switch_sdxl") {
        const sdxlMeta = (presetsData?.models ?? []).find((m) => m.id === "sdxl");
        setConfig((prev) => ({
          ...prev,
          base_model: "sdxl",
          resolution: [512, 768],
          steps: sdxlMeta?.default_steps ?? prev.steps,
        }));
        toast.success("Switched base model to SDXL 1.0 Base");
      } else if (action === "enable_low_vram") {
        setActiveTaskPresetId(null);
        const lowPreset = presetsData?.presets.find((p) => p.id === "8gb");
        if (lowPreset) {
          applyPreset(lowPreset);
        } else {
          setConfig((prev) => ({
            ...prev,
            quantize: true,
            low_vram: true,
            gradient_checkpointing: true,
            resolution: [512],
          }));
        }
        toast.success("Applied Low-VRAM safe overrides");
      } else if (action === "install_engine") {
        toast.info("Click 'Install ai-toolkit' in the Training Engine banner above");
      }
    },
    [applyPreset, onNavigateRoute, presetsData, projectId, setActiveTaskPresetId, setConfig],
  );

  const handlePreviewYaml = async (effectiveConfig: TrainingConfig) => {
    setError(null);
    try {
      const res = await api.previewTrainingYaml(
        buildFinalTrainingConfig(effectiveConfig, effectivePromptsText),
      );
      setYamlPreview(res);
      setYamlOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate YAML preview");
    }
  };

  const handleStartTraining = async (e: React.FormEvent, effectiveConfig: TrainingConfig) => {
    e.preventDefault();
    setError(null);
    if (!config.dataset_id) {
      setError("Select a dataset with at least one image first.");
      return;
    }
    setStarting(true);
    try {
      const job = await api.startTrainingJob(
        buildFinalTrainingConfig(effectiveConfig, effectivePromptsText),
      );
      setJobs((prev) => [job, ...prev]);
      openMonitorJob(job.id);
      notifyActiveJobsChanged();
      notifyProjectSummaryChanged(projectId);
      toast.success(`Started training run "${job.name}"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to launch training job";
      setError(msg);
      toast.error(msg);
    } finally {
      setStarting(false);
    }
  };

  const handleConfirmDeleteJob = async () => {
    if (!deleteJobTarget) return;
    const target = deleteJobTarget;
    setDeleteJobTarget(null);
    try {
      await api.deleteTrainingJob(target.id);
      setJobs((prev) => prev.filter((j) => j.id !== target.id));
      if (selectedJobId === target.id) {
        openConfigureMode();
      }
      notifyActiveJobsChanged();
      notifyProjectSummaryChanged(projectId);
      toast.success(`Deleted training run "${target.name}"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Cannot delete job";
      setError(msg);
      toast.error(msg);
    }
  };

  return {
    yamlPreview,
    yamlOpen,
    setYamlOpen,
    deleteJobTarget,
    setDeleteJobTarget,
    starting,
    handleEditJobConfig,
    handleApplyQuickFix,
    handlePreflightAction,
    handlePreviewYaml,
    handleStartTraining,
    handleConfirmDeleteJob,
  };
}
