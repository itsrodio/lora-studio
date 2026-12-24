import { cn } from "cn";
import { Crop } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AutoCropFormFields } from "@/features/dataset/autocrop/AutoCropFormFields";
import {
  AUTOCROP_MODEL_OPTIONS,
  AUTOCROP_TASK_PRESETS,
  type AutoCropTaskPresetId,
  isYoloAutoCropModel,
} from "@/features/dataset/autocrop/autocropOptions";
import { pickFirstVisibleModel } from "@/features/dataset/modelOptionHelpers";
import { WorkerTaskPresets } from "@/features/dataset/WorkerTaskPresets";
import {
  readDatasetWorkerPrefs,
  writeDatasetWorkerPrefs,
} from "@/features/dataset/workerPrefsStorage";
import {
  WorkerEmptyTargetsNotice,
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import { filterWorkerScopeItems } from "@/features/dataset/workerScopeHelpers";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import { type AutoCropStartRequest, api, type DatasetItem, type QualitySpeedTier } from "@/lib/api";

interface AutoCropModalProps {
  open: boolean;
  datasetId: string;
  items?: DatasetItem[];
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

export function AutoCropModal({
  open,
  datasetId,
  items = [],
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: AutoCropModalProps) {
  const savedPrefs = useMemo(() => readDatasetWorkerPrefs(datasetId).autocrop, [datasetId]);
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>(
    savedPrefs?.qualityTier ?? "quality",
  );
  const [manualModel, setManualModel] = useState<NonNullable<AutoCropStartRequest["model"]> | null>(
    savedPrefs?.manualModel ?? null,
  );
  const [aspect, setAspect] = useState<NonNullable<AutoCropStartRequest["aspect"]>>(
    savedPrefs?.aspect ?? "auto_bucket",
  );
  const [framingPreset, setFramingPreset] = useState<
    NonNullable<AutoCropStartRequest["framing_preset"]>
  >(savedPrefs?.framingPreset ?? "auto");
  const [subjectPrompt, setSubjectPrompt] = useState(savedPrefs?.subjectPrompt ?? "person, face");
  const [padding, setPadding] = useState(savedPrefs?.padding ?? 0.18);
  const [overwriteExisting, setOverwriteExisting] = useState(
    savedPrefs?.overwriteExisting ?? false,
  );
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [activePresetId, setActivePresetId] = useState<AutoCropTaskPresetId | null>(
    savedPrefs?.activePresetId ?? null,
  );
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    writeDatasetWorkerPrefs(datasetId, {
      autocrop: {
        qualityTier,
        activePresetId,
        manualModel,
        aspect,
        framingPreset,
        subjectPrompt,
        padding,
        overwriteExisting,
      },
    });
  }, [
    activePresetId,
    aspect,
    datasetId,
    framingPreset,
    manualModel,
    overwriteExisting,
    padding,
    qualityTier,
    subjectPrompt,
  ]);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);

  const activeProfile = useMemo(
    () => capabilities?.dataset.autocrop_profiles?.find((p) => p.tier === qualityTier) ?? null,
    [capabilities, qualityTier],
  );
  const modelCapMap = useMemo(
    () => indexCapabilities(capabilities?.dataset.autocrop_models),
    [capabilities],
  );
  const filteredModels = useMemo(
    () => filterOptionsByCapability(AUTOCROP_MODEL_OPTIONS, modelCapMap, hideUnsupported),
    [hideUnsupported, modelCapMap],
  );
  const desiredModel = (manualModel ?? activeProfile?.model ?? "florence2") as NonNullable<
    AutoCropStartRequest["model"]
  >;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as NonNullable<AutoCropStartRequest["model"]>;
  const selectedModelCap = modelCapMap.get(effectiveModel);
  const selectedModelOption = AUTOCROP_MODEL_OPTIONS.find((o) => o.value === effectiveModel);
  const isYolo = isYoloAutoCropModel(effectiveModel);

  const handleTierChange = (nextTier: QualitySpeedTier) => {
    setQualityTier(nextTier);
    setManualModel(null);
    setActivePresetId(null);
  };

  const handleSelectTaskPreset = (id: AutoCropTaskPresetId) => {
    if (activePresetId === id) {
      setActivePresetId(null);
      return;
    }
    const preset = AUTOCROP_TASK_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(id);
    const nextModel = pickFirstVisibleModel(preset.preferredModels, filteredModels.visible);
    if (nextModel) setManualModel(nextModel);
    setFramingPreset(preset.framing);
    setAspect(preset.aspect);
    setPadding(preset.padding);
    if (preset.subjectPrompt) setSubjectPrompt(preset.subjectPrompt);
  };

  const {
    jobStatus,
    setJobStatus,
    systemInfo,
    runtimeReady: vlmReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/autocrop/stream`,
    getStatus: api.getAutoCropStatus,
    stopJob: api.stopAutoCrop,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.transformers_installed),
    onItemUpdated,
    onCompleted,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setError(null);
    }
  }

  const clearEmptyStatus = () => {
    setJobStatus((prev) => (prev?.status === "completed" && prev.total === 0 ? null : prev));
  };

  const scopeItems = useMemo(
    () => filterWorkerScopeItems(items, onlySelected, selectedIds),
    [items, onlySelected, selectedIds],
  );

  const targetCount = overwriteExisting
    ? scopeItems.length
    : scopeItems.filter((it) => !it.crop).length;
  const noMatchingTargets = items.length > 0 && targetCount === 0;

  const handleStart = async () => {
    if (isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startAutoCrop(datasetId, {
        model: effectiveModel,
        aspect,
        framing_preset: framingPreset,
        confidence_threshold: 0.35,
        subject_prompt: subjectPrompt.trim() || "person, face",
        padding,
        overwrite_existing: overwriteExisting,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start auto-crop");
    } finally {
      setIsStarting(false);
    }
  };

  const imageTheme = getModalityTheme("image");
  const isRunning = jobStatus?.status === "running";
  const isEmptyJobStatus = jobStatus?.status === "completed" && jobStatus.total === 0;
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const isInstalling = installStatus?.status === "installing";
  const onnxReady = systemInfo ? Boolean(systemInfo.environment.onnxruntime_installed) : null;
  const needsRuntime =
    (effectiveModel === "florence2" && vlmReady === false) || (isYolo && onnxReady === false);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Crop className={cn("size-4", imageTheme.iconClass)} />
            Smart Auto-Crop
          </DialogTitle>
          <DialogDescription>
            Automatically frames subjects with breathing room and saves non-destructive crop frames
            that you can still adjust manually.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {hideUnsupported && filteredModels.visible.length > 1 && (
            <QualitySpeedControl
              compact
              value={qualityTier}
              onChange={handleTierChange}
              description={activeProfile?.description}
              hardware={capabilities?.hardware}
              disabled={isRunning}
            />
          )}

          <WorkerTaskPresets
            presets={AUTOCROP_TASK_PRESETS}
            activePresetId={activePresetId}
            onSelect={handleSelectTaskPreset}
            disabled={isRunning}
          />

          <AutoCropFormFields
            isRunning={isRunning}
            hideUnsupported={hideUnsupported}
            hardware={capabilities?.hardware}
            hiddenCount={filteredModels.hiddenCount}
            unsupportedCount={filteredModels.unsupportedCount}
            onOpenSettings={onOpenSettings}
            effectiveModel={effectiveModel}
            selectedModelOption={selectedModelOption}
            selectedModelCap={selectedModelCap}
            visibleModels={filteredModels.visible}
            modelCapMap={modelCapMap}
            aspect={aspect}
            framingPreset={framingPreset}
            subjectPrompt={subjectPrompt}
            padding={padding}
            onModelChange={(model) => {
              setManualModel(model);
              setActivePresetId(null);
            }}
            onAspectChange={(next) => {
              setAspect(next);
              setActivePresetId(null);
            }}
            onFramingPresetChange={(next) => {
              setFramingPreset(next);
              setActivePresetId(null);
            }}
            onSubjectPromptChange={setSubjectPrompt}
            onPaddingChange={setPadding}
          />

          <div className="flex flex-wrap gap-4">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autocrop-overwrite"
                checked={overwriteExisting}
                onCheckedChange={(c) => {
                  setOverwriteExisting(c === true);
                  clearEmptyStatus();
                }}
                disabled={isRunning}
              />
              <FieldLabel
                htmlFor="autocrop-overwrite"
                className="cursor-pointer text-xs font-normal"
              >
                Overwrite existing crop frames
              </FieldLabel>
            </Field>
            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="autocrop-selected"
                  checked={onlySelected}
                  onCheckedChange={(c) => {
                    setOnlySelected(c === true);
                    clearEmptyStatus();
                  }}
                  disabled={isRunning}
                />
                <FieldLabel
                  htmlFor="autocrop-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title={
                isYolo
                  ? "ONNX Runtime (for YOLO Auto-Crop) not installed yet"
                  : "PyTorch + Transformers runtime not installed yet"
              }
              description={
                <p>
                  {isYolo
                    ? "Install or update the isolated ML runtime to enable ONNX YOLO face/person detection, or switch to "
                    : "Install the isolated ML runtime for Florence-2 subject grounding, or switch to "}
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    onClick={() => {
                      setQualityTier("fast");
                      setManualModel("heuristic");
                    }}
                    className="h-auto p-0 text-xs underline"
                  >
                    Fast Local Saliency
                  </Button>{" "}
                  for instant offline cropping.
                </p>
              }
              installStatus={installStatus}
              isInstalling={isInstalling}
              installButtonLabel={isYolo ? "Update ML Runtime" : undefined}
              onInstall={() => void handleInstallRuntime()}
            />
          )}

          {!isRunning && noMatchingTargets && (
            <WorkerEmptyTargetsNotice
              message={
                scopeItems.length === 0
                  ? "No active (non-excluded) images in the current selection."
                  : `All ${scopeItems.length} ${onlySelected ? "selected" : "active"} image(s) already have crop frames.`
              }
              actionLabel={
                scopeItems.length > 0 && !overwriteExisting ? "Overwrite existing" : undefined
              }
              onAction={
                scopeItems.length > 0 && !overwriteExisting
                  ? () => {
                      setOverwriteExisting(true);
                      clearEmptyStatus();
                    }
                  : undefined
              }
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && !(isEmptyJobStatus && noMatchingTargets) && (
            <WorkerJobProgressCard
              jobStatus={jobStatus}
              runningIndicatorClass={imageTheme.progressIndicatorClass}
            />
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <WorkerModalFooter
          isRunning={isRunning}
          isCompleted={isCompleted}
          isStarting={isStarting}
          startDisabled={isInstalling || needsRuntime || noMatchingTargets}
          startIcon={<Crop className="size-3.5" />}
          startLabel={
            targetCount > 0 ? `Run Smart Auto-Crop (${targetCount})` : "Run Smart Auto-Crop"
          }
          runAgainLabel={targetCount > 0 ? `Run Again (${targetCount})` : "Run Again"}
          stopLabel="Stop Auto-Crop"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
