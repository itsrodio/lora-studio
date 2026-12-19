import { Columns2, Maximize2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { pickFirstVisibleModel, withCapabilityChip } from "@/features/dataset/modelOptionHelpers";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import { WorkerTaskPresets } from "@/features/dataset/WorkerTaskPresets";
import {
  computeUpscaleTargets,
  UPSCALE_GROUP_LABELS,
  UPSCALE_GROUP_ORDER,
  UPSCALE_MODELS,
  UPSCALE_TASK_PRESETS,
  type UpscaleTaskPresetId,
} from "@/features/dataset/upscale/upscaleOptions";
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
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import { api, type DatasetItem, type QualitySpeedTier, type UpscaleStartRequest } from "@/lib/api";

interface UpscaleModalProps {
  open: boolean;
  datasetId: string;
  items?: DatasetItem[];
  defaultThreshold: number;
  lowResCount: number;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onOpenSampleCompare?: () => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

export function UpscaleModal({
  open,
  datasetId,
  items = [],
  defaultThreshold,
  lowResCount,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onOpenSampleCompare,
  onItemUpdated,
  onCompleted,
}: UpscaleModalProps) {
  const savedPrefs = useMemo(() => readDatasetWorkerPrefs(datasetId).upscale, [datasetId]);
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>(
    savedPrefs?.qualityTier ?? "quality",
  );
  const [manualModel, setManualModel] = useState<NonNullable<UpscaleStartRequest["model"]> | null>(
    savedPrefs?.manualModel ?? null,
  );
  const [manualScale, setManualScale] = useState<number | null>(savedPrefs?.manualScale ?? null);
  const [onlyLowRes, setOnlyLowRes] = useState(!defaultOnlySelected);
  const [minShortSide, setMinShortSide] = useState<number>(
    savedPrefs?.customMinShortSide ?? defaultThreshold,
  );
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [activePresetId, setActivePresetId] = useState<UpscaleTaskPresetId | null>(
    savedPrefs?.activePresetId ?? null,
  );
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    writeDatasetWorkerPrefs(datasetId, {
      upscale: {
        qualityTier,
        activePresetId,
        manualModel,
        manualScale,
        customMinShortSide: minShortSide === defaultThreshold ? null : minShortSide,
      },
    });
  }, [
    activePresetId,
    datasetId,
    defaultThreshold,
    manualModel,
    manualScale,
    minShortSide,
    qualityTier,
  ]);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);

  const activeProfile = useMemo(
    () => capabilities?.dataset.upscale_profiles?.find((p) => p.tier === qualityTier) ?? null,
    [capabilities, qualityTier],
  );
  const modelCapMap = useMemo(
    () => indexCapabilities(capabilities?.dataset.upscale_models),
    [capabilities],
  );
  const filteredModels = useMemo(
    () => filterOptionsByCapability(UPSCALE_MODELS, modelCapMap, hideUnsupported),
    [hideUnsupported, modelCapMap],
  );
  const desiredModel = (manualModel ?? activeProfile?.model ?? "realesrgan_x2") as NonNullable<
    UpscaleStartRequest["model"]
  >;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as NonNullable<UpscaleStartRequest["model"]>;
  const targets = useMemo(
    () =>
      computeUpscaleTargets({
        items,
        onlySelected,
        selectedIds,
        onlyLowRes,
        minShortSide,
        defaultThreshold,
        fallbackLowResCount: lowResCount,
      }),
    [defaultThreshold, items, lowResCount, minShortSide, onlyLowRes, onlySelected, selectedIds],
  );
  const effectiveScale = manualScale ?? targets.recommendedScale;
  const selectedModelCap = modelCapMap.get(effectiveModel);
  const selectedModelOption = UPSCALE_MODELS.find((o) => o.value === effectiveModel);

  const handleTierChange = (nextTier: QualitySpeedTier) => {
    setQualityTier(nextTier);
    setManualModel(null);
    setManualScale(null);
    setActivePresetId(null);
  };

  const handleSelectTaskPreset = (id: UpscaleTaskPresetId) => {
    if (activePresetId === id) {
      setActivePresetId(null);
      return;
    }
    const preset = UPSCALE_TASK_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(id);
    const nextModel = pickFirstVisibleModel(preset.preferredModels, filteredModels.visible);
    if (nextModel) setManualModel(nextModel);
    setManualScale(null);
  };

  const {
    jobStatus,
    setJobStatus,
    runtimeReady: upscaleAiReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/upscale/stream`,
    getStatus: api.getUpscaleStatus,
    stopJob: api.stopUpscale,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.spandrel_installed),
    onItemUpdated,
    onCompleted,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setOnlyLowRes(!defaultOnlySelected);
      setError(null);
    }
  }

  const clearEmptyStatus = () => {
    setJobStatus((prev) => (prev?.status === "completed" && prev.total === 0 ? null : prev));
  };

  const handleStart = async () => {
    if (isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startUpscale(datasetId, {
        model: effectiveModel,
        scale: effectiveScale,
        only_low_res: onlyLowRes,
        min_short_side: targets.effectiveMinShortSide,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start upscaler");
    } finally {
      setIsStarting(false);
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isEmptyJobStatus = jobStatus?.status === "completed" && jobStatus.total === 0;
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = effectiveModel !== "lanczos" && upscaleAiReady === false;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Maximize2 className="size-4 text-primary" />
            Dataset Image Upscaler
          </DialogTitle>
          <DialogDescription>
            Upscale low-resolution images safely with automatic original backups so you can revert
            anytime.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {hideUnsupported && (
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
            presets={UPSCALE_TASK_PRESETS}
            activePresetId={activePresetId}
            onSelect={handleSelectTaskPreset}
            disabled={isRunning}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel htmlFor="upscale-model" className="text-xs text-muted-foreground">
                  Upscaler Engine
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
                    setManualModel(v as NonNullable<UpscaleStartRequest["model"]>);
                    setActivePresetId(null);
                  }
                }}
                disabled={isRunning || (hideUnsupported && filteredModels.visible.length <= 1)}
              >
                <SelectTrigger id="upscale-model" className="w-full">
                  <SelectValue>
                    {selectedModelOption ? (
                      <ModelSelectValue
                        name={selectedModelOption.name}
                        chips={withCapabilityChip(
                          selectedModelOption.chips,
                          selectedModelCap,
                          "Slow on CPU",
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
                  {UPSCALE_GROUP_ORDER.map((group) => {
                    const groupItems = filteredModels.visible.filter((o) => o.group === group);
                    if (groupItems.length === 0) return null;
                    return (
                      <SelectGroup key={group}>
                        <SelectLabel>{UPSCALE_GROUP_LABELS[group]}</SelectLabel>
                        {groupItems.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <ModelSelectItemContent
                              name={opt.name}
                              chips={withCapabilityChip(
                                opt.chips,
                                modelCapMap.get(opt.value),
                                "Slow on CPU",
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
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {selectedModelCap.reason}
                </p>
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor="upscale-scale" className="text-xs text-muted-foreground">
                Output Scale
              </FieldLabel>
              <Select
                value={String(effectiveScale)}
                onValueChange={(v) => {
                  if (v) {
                    const next = Number(v);
                    setManualScale(next === targets.recommendedScale ? null : next);
                  }
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="upscale-scale" className="w-full">
                  <SelectValue>
                    {effectiveScale}× Resolution{manualScale === null ? " (Auto)" : ""}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">
                    2× Resolution{targets.recommendedScale === 2 ? " (Recommended)" : ""}
                  </SelectItem>
                  <SelectItem value="3">
                    3× Resolution{targets.recommendedScale === 3 ? " (Recommended)" : ""}
                  </SelectItem>
                  <SelectItem value="4">
                    4× Resolution{targets.recommendedScale === 4 ? " (Recommended)" : ""}
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="upscale-min" className="text-xs text-muted-foreground">
                Low-Res Threshold (px)
              </FieldLabel>
              <Input
                id="upscale-min"
                type="number"
                min={256}
                max={2048}
                step={64}
                value={minShortSide}
                onChange={(e) => {
                  setMinShortSide(Number(e.target.value) || defaultThreshold);
                  clearEmptyStatus();
                }}
                disabled={isRunning || !onlyLowRes}
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-4">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="upscale-lowres"
                checked={onlyLowRes}
                onCheckedChange={(c) => {
                  setOnlyLowRes(c === true);
                  clearEmptyStatus();
                }}
                disabled={isRunning}
              />
              <FieldLabel htmlFor="upscale-lowres" className="cursor-pointer text-xs font-normal">
                Only images below {targets.effectiveMinShortSide}px ({targets.matchingLowResCount}{" "}
                detected)
              </FieldLabel>
            </Field>
            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="upscale-selected"
                  checked={onlySelected}
                  onCheckedChange={(c) => {
                    setOnlySelected(c === true);
                    clearEmptyStatus();
                  }}
                  disabled={isRunning}
                />
                <FieldLabel
                  htmlFor="upscale-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          <FieldDescription className="text-[11px]">
            AI models run tiled inference in an isolated subprocess so VRAM is freed immediately.
            Original files remain untouched and can be restored from Photo Editor.
          </FieldDescription>

          {onOpenSampleCompare && !isRunning && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
              <div className="min-w-0 text-[11px] text-muted-foreground">
                Not sure which upscaler fits best? Preview &amp; compare models on 1 photo first.
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="shrink-0"
                onClick={onOpenSampleCompare}
              >
                <Columns2 className="size-3" />
                Compare on 1 Photo
              </Button>
            </div>
          )}

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="AI Upscaler runtime (PyTorch + Spandrel) not installed yet"
              description={
                <p>
                  Install or update the isolated ML environment to enable GPU AI upscaling
                  (Real-ESRGAN / UltraSharp).
                </p>
              }
              installStatus={installStatus}
              isInstalling={isInstalling}
              onInstall={() => void handleInstallRuntime()}
            />
          )}

          {!isRunning && targets.noMatchingTargets && (
            <WorkerEmptyTargetsNotice
              message={targets.emptyMessage}
              actionLabel={
                targets.canUpscaleAll
                  ? `Upscale all ${targets.scopeItems.length} image(s)`
                  : undefined
              }
              onAction={
                targets.canUpscaleAll
                  ? () => {
                      setOnlyLowRes(false);
                      clearEmptyStatus();
                    }
                  : undefined
              }
            />
          )}

          {jobStatus &&
            jobStatus.status !== "idle" &&
            !(isEmptyJobStatus && targets.noMatchingTargets) && (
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
          isStarting={isStarting}
          startDisabled={isInstalling || needsRuntime || targets.noMatchingTargets}
          startIcon={<Maximize2 className="size-3.5" />}
          startLabel={
            targets.targetCount > 0 ? `Start Upscaling (${targets.targetCount})` : "Start Upscaling"
          }
          runAgainLabel={
            targets.targetCount > 0 ? `Run Again (${targets.targetCount})` : "Run Again"
          }
          stopLabel="Stop Upscaling"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
