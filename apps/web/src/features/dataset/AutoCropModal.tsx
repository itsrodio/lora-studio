import { Crop } from "lucide-react";
import { useMemo, useState } from "react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { withCapabilityChip } from "@/features/dataset/modelOptionHelpers";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import {
  ASPECT_OPTIONS,
  AUTOCROP_GROUP_LABELS,
  AUTOCROP_GROUP_ORDER,
  AUTOCROP_MODEL_OPTIONS,
  FRAMING_PRESET_OPTIONS,
  isYoloAutoCropModel,
} from "@/features/dataset/autocrop/autocropOptions";
import { Slider } from "@/components/ui/slider";
import {
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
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
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: AutoCropModalProps) {
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>("quality");
  const [manualModel, setManualModel] = useState<NonNullable<AutoCropStartRequest["model"]> | null>(
    null,
  );
  const [aspect, setAspect] = useState<NonNullable<AutoCropStartRequest["aspect"]>>("auto_bucket");
  const [framingPreset, setFramingPreset] =
    useState<NonNullable<AutoCropStartRequest["framing_preset"]>>("auto");
  const [subjectPrompt, setSubjectPrompt] = useState("person, face");
  const [padding, setPadding] = useState(0.18);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);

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

  const handleStart = async () => {
    setError(null);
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
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed";
  const isInstalling = installStatus?.status === "installing";
  const onnxReady = systemInfo ? Boolean(systemInfo.environment.onnxruntime_installed) : null;
  const needsRuntime =
    (effectiveModel === "florence2" && vlmReady === false) || (isYolo && onnxReady === false);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Crop className="size-4 text-primary" />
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

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel htmlFor="autocrop-model" className="text-xs text-muted-foreground">
                  Detection Engine
                </FieldLabel>
                <HardwareFilterNotice
                  variant="inline"
                  hardware={capabilities?.hardware}
                  hideUnsupported={hideUnsupported}
                  hiddenCount={filteredModels.hiddenCount}
                  unsupportedCount={filteredModels.unsupportedCount}
                  onOpenSettings={onOpenSettings}
                />
              </div>
              <Select
                value={effectiveModel}
                onValueChange={(v) => {
                  if (v) {
                    setManualModel(v as NonNullable<AutoCropStartRequest["model"]>);
                  }
                }}
                disabled={isRunning || (hideUnsupported && filteredModels.visible.length <= 1)}
              >
                <SelectTrigger id="autocrop-model" className="w-full">
                  <SelectValue>
                    {selectedModelOption ? (
                      <ModelSelectValue
                        name={selectedModelOption.name}
                        chips={withCapabilityChip(
                          selectedModelOption.chips,
                          selectedModelCap,
                          "Slow / Low VRAM",
                        )}
                      />
                    ) : (
                      effectiveModel
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  className="w-auto min-w-(--anchor-width) max-w-[min(34rem,calc(100vw-2rem))]"
                >
                  {AUTOCROP_GROUP_ORDER.map((group) => {
                    const groupItems = filteredModels.visible.filter((o) => o.group === group);
                    if (groupItems.length === 0) return null;
                    return (
                      <SelectGroup key={group}>
                        <SelectLabel>{AUTOCROP_GROUP_LABELS[group]}</SelectLabel>
                        {groupItems.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <ModelSelectItemContent
                              name={opt.name}
                              chips={withCapabilityChip(
                                opt.chips,
                                modelCapMap.get(opt.value),
                                "Slow / Low VRAM",
                              )}
                            />
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    );
                  })}
                </SelectContent>
              </Select>
              {selectedModelOption?.description && (
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {selectedModelOption.description}
                </p>
              )}
              {selectedModelCap?.reason && (
                <p
                  className={`text-[11px] leading-snug ${
                    selectedModelCap.support === "unsupported"
                      ? "text-destructive"
                      : selectedModelCap.support === "warning"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground"
                  }`}
                >
                  {selectedModelCap.reason}
                </p>
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor="autocrop-aspect" className="text-xs text-muted-foreground">
                Target Aspect Ratio
              </FieldLabel>
              <Select
                value={aspect}
                onValueChange={(v) => {
                  if (v) setAspect(v as NonNullable<AutoCropStartRequest["aspect"]>);
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="autocrop-aspect" className="w-full">
                  <SelectValue>
                    {ASPECT_OPTIONS.find((o) => o.value === aspect)?.label ?? aspect}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ASPECT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="autocrop-framing" className="text-xs text-muted-foreground">
                Framing Preset
              </FieldLabel>
              <Select
                value={framingPreset}
                onValueChange={(v) => {
                  if (v) setFramingPreset(v as NonNullable<AutoCropStartRequest["framing_preset"]>);
                }}
                disabled={isRunning || effectiveModel === "heuristic"}
              >
                <SelectTrigger id="autocrop-framing" className="w-full">
                  <SelectValue>
                    {FRAMING_PRESET_OPTIONS.find((o) => o.value === framingPreset)?.label ??
                      framingPreset}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FRAMING_PRESET_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {effectiveModel === "florence2" && (
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="autocrop-subject" className="text-xs text-muted-foreground">
                  Target Subject (Florence-2)
                </FieldLabel>
                <Input
                  id="autocrop-subject"
                  type="text"
                  value={subjectPrompt}
                  onChange={(e) => setSubjectPrompt(e.target.value)}
                  placeholder="person, face"
                  disabled={isRunning}
                />
              </Field>
            )}
          </div>

          <Field>
            <div className="flex items-center justify-between text-xs">
              <FieldLabel className="text-xs text-muted-foreground">
                Margin / Breathing Room
              </FieldLabel>
              <span className="tabular-nums font-medium">{Math.round(padding * 100)}%</span>
            </div>
            <Slider
              min={0}
              max={0.45}
              step={0.02}
              value={[padding]}
              onValueChange={(vals) => {
                const next = Array.isArray(vals) ? vals[0] : vals;
                if (typeof next === "number") setPadding(next);
              }}
              disabled={isRunning}
            />
            <FieldDescription className="text-[11px]">
              Leaves background context around the subject so LoRA learns natural lighting and
              edges.
            </FieldDescription>
          </Field>

          <div className="flex flex-wrap gap-4">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autocrop-overwrite"
                checked={overwriteExisting}
                onCheckedChange={(c) => setOverwriteExisting(c === true)}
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
                  onCheckedChange={(c) => setOnlySelected(c === true)}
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

          {jobStatus && jobStatus.status !== "idle" && (
            <WorkerJobProgressCard jobStatus={jobStatus} />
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
          startDisabled={isInstalling || needsRuntime}
          startIcon={<Crop className="size-3.5" />}
          startLabel="Run Smart Auto-Crop"
          stopLabel="Stop Auto-Crop"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
