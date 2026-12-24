import { cn } from "cn";
import { ChevronLeft, ChevronRight, Columns2, Layers, Maximize2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { UpscaleBatchPane } from "@/features/dataset/upscale/UpscaleBatchPane";
import { UpscaleComparePane } from "@/features/dataset/upscale/UpscaleComparePane";
import { computeUpscaleTargets, UPSCALE_MODELS } from "@/features/dataset/upscale/upscaleOptions";
import { useUpscalePreviewSession } from "@/features/dataset/upscale/useUpscalePreviewSession";
import {
  type UpscaleModelId,
  useUpscaleSharedSettings,
} from "@/features/dataset/upscale/useUpscaleSharedSettings";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { api, type DatasetItem } from "@/lib/api";
import { formatFileSize } from "@/lib/format";

export type UpscaleStudioMode = "batch" | "compare";

const MODEL_NAME_MAP = new Map<string, string>(UPSCALE_MODELS.map((opt) => [opt.value, opt.name]));

interface UpscaleModalProps {
  open: boolean;
  datasetId: string;
  items?: DatasetItem[];
  detailItem?: DatasetItem | null;
  imageRevisions?: Record<string, number>;
  defaultThreshold: number;
  lowResCount: number;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  initialMode?: UpscaleStudioMode;
  initialCompareItemId?: string | null;
  onClose: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

/**
 * Unified Dataset Upscaler combining Batch upscaling and interactive single-photo
 * Compare & Preview with shared presets, auto health-check scaling, and seamless handoff.
 */
export function UpscaleModal({
  open,
  datasetId,
  items = [],
  detailItem = null,
  imageRevisions,
  defaultThreshold,
  lowResCount,
  selectedIds,
  defaultOnlySelected = false,
  initialMode = "batch",
  initialCompareItemId = null,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: UpscaleModalProps) {
  const [mode, setMode] = useState<UpscaleStudioMode>(initialMode);
  const [compareItemId, setCompareItemId] = useState<string | null>(initialCompareItemId);
  const [onlyLowRes, setOnlyLowRes] = useState(!defaultOnlySelected);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [isStarting, setIsStarting] = useState(false);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);

  const shared = useUpscaleSharedSettings({
    open,
    datasetId,
    defaultThreshold,
  });

  const compareCandidates = useMemo(() => {
    const result: DatasetItem[] = [];
    const seen = new Set<string>();
    const push = (it: DatasetItem | null | undefined) => {
      if (!it || seen.has(it.id)) return;
      seen.add(it.id);
      result.push(it);
    };

    const byId = new Map(items.map((it) => [it.id, it]));
    if (detailItem && !byId.has(detailItem.id)) {
      byId.set(detailItem.id, detailItem);
    }

    if (initialCompareItemId) push(byId.get(initialCompareItemId));
    for (const id of selectedIds) push(byId.get(id));
    for (const it of items) {
      if (it.is_low_res && it.status !== "excluded") push(it);
    }
    for (const it of items) {
      if (it.status !== "excluded") push(it);
    }
    if (result.length === 0) {
      for (const it of items) push(it);
    }
    return result;
  }, [detailItem, initialCompareItemId, items, selectedIds]);

  const activeCompareItem = useMemo(() => {
    if (compareItemId) {
      const found = compareCandidates.find((it) => it.id === compareItemId);
      if (found) return found;
    }
    return compareCandidates[0] ?? null;
  }, [compareCandidates, compareItemId]);

  const activeCompareIndex = useMemo(
    () =>
      activeCompareItem ? compareCandidates.findIndex((it) => it.id === activeCompareItem.id) : -1,
    [activeCompareItem, compareCandidates],
  );

  const targets = useMemo(
    () =>
      computeUpscaleTargets({
        items,
        onlySelected,
        selectedIds,
        onlyLowRes,
        minShortSide: shared.minShortSide,
        defaultThreshold,
        fallbackLowResCount: lowResCount,
      }),
    [
      defaultThreshold,
      items,
      lowResCount,
      onlyLowRes,
      onlySelected,
      selectedIds,
      shared.minShortSide,
    ],
  );

  const remainingBatchCount = useMemo(() => {
    if (!activeCompareItem) return targets.targetCount;
    const isIncluded =
      (!onlySelected || selectedIds.includes(activeCompareItem.id)) &&
      activeCompareItem.status !== "excluded" &&
      (!onlyLowRes ||
        Math.min(activeCompareItem.effective_width, activeCompareItem.effective_height) <
          targets.effectiveMinShortSide);
    return Math.max(0, targets.targetCount - (isIncluded ? 1 : 0));
  }, [
    activeCompareItem,
    onlyLowRes,
    onlySelected,
    selectedIds,
    targets.effectiveMinShortSide,
    targets.targetCount,
  ]);

  const {
    jobStatus,
    setJobStatus,
    runtimeReady,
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
      setMode(initialMode);
      setCompareItemId(initialCompareItemId);
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setOnlyLowRes(!defaultOnlySelected);
      setHandoffNotice(null);
      setError(null);
    }
  }

  const clearEmptyStatus = () => {
    setJobStatus((prev) => (prev?.status === "completed" && prev.total === 0 ? null : prev));
  };

  const handleStartBatch = async () => {
    if (isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const effectiveScale = shared.manualScale ?? targets.recommendedScale;
      const status = await api.startUpscale(datasetId, {
        model: shared.effectiveModel,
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

  const handleCompareItemUpdated = useCallback(
    (updated: DatasetItem) => {
      onItemUpdated(updated);
      toast.success(`Saved ${updated.width}×${updated.height} upscaled image`);
    },
    [onItemUpdated],
  );

  const imageTheme = getModalityTheme("image");
  const canCompare = compareCandidates.length > 0 && activeCompareItem !== null;
  const effectiveMode: UpscaleStudioMode = mode === "compare" && !canCompare ? "batch" : mode;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton
        className={`flex flex-col gap-0 overflow-hidden p-0 ${
          effectiveMode === "compare"
            ? "h-[90vh] w-[96vw] max-w-[1440px] sm:max-w-[96vw] lg:max-w-[1440px]"
            : "max-h-[90dvh] sm:max-w-xl"
        }`}
      >
        <DialogHeader className="shrink-0 border-b border-border bg-background/90 px-4 py-3 pr-11">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <DialogTitle className="flex items-center gap-2 text-sm">
                <Maximize2 className={cn("size-4", imageTheme.iconClass)} />
                Dataset Upscaler
              </DialogTitle>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                value={[effectiveMode]}
                onValueChange={(vals) => {
                  const next = vals[0] as UpscaleStudioMode | undefined;
                  if (next) setMode(next);
                }}
              >
                <ToggleGroupItem value="batch" className="h-7 text-xs">
                  <Layers className="size-3" />
                  Batch
                  {targets.targetCount > 0 && (
                    <span className="ml-1 text-[10px] tabular-nums opacity-75">
                      ({targets.targetCount})
                    </span>
                  )}
                </ToggleGroupItem>
                <ToggleGroupItem value="compare" disabled={!canCompare} className="h-7 text-xs">
                  <Columns2 className="size-3" />
                  Compare &amp; Preview
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            {effectiveMode === "compare" && activeCompareItem && (
              <div className="flex flex-wrap items-center gap-1.5">
                {compareCandidates.length > 1 && (
                  <ButtonGroup>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label="Previous photo"
                      disabled={activeCompareIndex <= 0}
                      onClick={() =>
                        setCompareItemId(compareCandidates[activeCompareIndex - 1]?.id ?? null)
                      }
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                    <Select
                      value={activeCompareItem.id}
                      onValueChange={(val) => val && setCompareItemId(val)}
                    >
                      <SelectTrigger size="sm" className="h-6 max-w-52 rounded-none text-[11px]">
                        <SelectValue>
                          <span className="truncate">{activeCompareItem.filename}</span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent align="end" className="max-h-72 w-72">
                        {compareCandidates.map((cand) => (
                          <SelectItem key={cand.id} value={cand.id}>
                            <div className="flex w-full items-center justify-between gap-2 text-xs">
                              <span className="truncate">{cand.filename}</span>
                              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                {cand.width}×{cand.height}
                                {cand.is_low_res ? " · low" : ""}
                              </span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label="Next photo"
                      disabled={activeCompareIndex >= compareCandidates.length - 1}
                      onClick={() =>
                        setCompareItemId(compareCandidates[activeCompareIndex + 1]?.id ?? null)
                      }
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </ButtonGroup>
                )}
                <Badge variant="outline" className="text-[11px] font-normal tabular-nums">
                  {activeCompareItem.width}×{activeCompareItem.height} ·{" "}
                  {formatFileSize(activeCompareItem.file_size)}
                </Badge>
              </div>
            )}
          </div>

          <DialogDescription className="text-xs">
            {effectiveMode === "compare"
              ? "Preview up to 4 upscalers side-by-side or with a slider before saving. Nothing is overwritten until you apply."
              : "Upscale low-resolution images safely with automatic original backups so you can revert anytime."}
          </DialogDescription>
        </DialogHeader>

        {effectiveMode === "compare" && activeCompareItem ? (
          <UpscaleCompareBridge
            open={open}
            datasetId={datasetId}
            item={activeCompareItem}
            imageRevision={imageRevisions?.[activeCompareItem.id] ?? 0}
            defaultThreshold={defaultThreshold}
            remainingBatchCount={remainingBatchCount}
            batchRecommendedScale={targets.recommendedScale}
            shared={shared}
            onOpenSettings={onOpenSettings}
            onItemUpdated={handleCompareItemUpdated}
            onCompleted={onCompleted}
            onClose={onClose}
            onSwitchToBatch={(notice) => {
              setHandoffNotice(notice);
              setMode("batch");
            }}
          />
        ) : (
          <UpscaleBatchPane
            shared={shared}
            defaultThreshold={defaultThreshold}
            selectedIds={selectedIds}
            onlyLowRes={onlyLowRes}
            onOnlyLowResChange={setOnlyLowRes}
            onlySelected={onlySelected}
            onOnlySelectedChange={setOnlySelected}
            targets={targets}
            jobStatus={jobStatus}
            onClearEmptyStatus={clearEmptyStatus}
            runtimeReady={runtimeReady}
            installStatus={installStatus}
            error={error}
            isStarting={isStarting}
            handoffNotice={handoffNotice}
            onDismissHandoffNotice={() => setHandoffNotice(null)}
            canCompare={canCompare}
            onSwitchToCompare={() => setMode("compare")}
            onOpenSettings={onOpenSettings}
            onInstallRuntime={() => void handleInstallRuntime()}
            onClose={onClose}
            onStart={() => void handleStartBatch()}
            onStop={() => void handleStop()}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface UpscaleCompareBridgeProps {
  open: boolean;
  datasetId: string;
  item: DatasetItem;
  imageRevision: number;
  defaultThreshold: number;
  remainingBatchCount: number;
  batchRecommendedScale: number;
  shared: ReturnType<typeof useUpscaleSharedSettings>;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
  onClose: () => void;
  onSwitchToBatch: (notice: string) => void;
}

function UpscaleCompareBridge({
  open,
  datasetId,
  item,
  imageRevision,
  defaultThreshold,
  remainingBatchCount,
  batchRecommendedScale,
  shared,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
  onClose,
  onSwitchToBatch,
}: UpscaleCompareBridgeProps) {
  const preview = useUpscalePreviewSession({
    open,
    datasetId,
    item,
    defaultThreshold,
    minShortSide: shared.minShortSide,
    modelCapMap: shared.modelCapMap,
    visibleModels: shared.filteredModels.visible,
    activePresetId: shared.activePresetId,
    onActivePresetChange: shared.setActivePresetId,
    effectiveModel: shared.effectiveModel,
    manualScale: shared.manualScale,
    onManualScaleChange: shared.setManualScale,
    onItemUpdated,
    onCompleted,
    onClose,
  });

  const handleApplyAndBatch = async (model: UpscaleModelId, scale: number) => {
    const saved = await preview.applyCandidate({ closeAfter: false });
    if (!saved) return;
    shared.adoptFromCompare(model, scale, batchRecommendedScale);
    const modelName = MODEL_NAME_MAP.get(model) ?? model;
    onSwitchToBatch(
      `Saved ${saved.filename} (${saved.width}×${saved.height}) and loaded ${modelName} · ${scale}× for the remaining ${remainingBatchCount} image(s).`,
    );
  };

  const handleUseInBatch = (model: UpscaleModelId, scale: number) => {
    shared.adoptFromCompare(model, scale, batchRecommendedScale);
    const modelName = MODEL_NAME_MAP.get(model) ?? model;
    onSwitchToBatch(
      `Loaded ${modelName} · ${scale}× from Compare & Preview. Original photo was not modified.`,
    );
  };

  return (
    <UpscaleComparePane
      item={item}
      imageRevision={imageRevision}
      remainingBatchCount={remainingBatchCount}
      capabilities={shared.capabilities}
      hideUnsupported={shared.hideUnsupported}
      qualityTier={shared.qualityTier}
      activeProfileDescription={shared.activeProfile?.description}
      onTierChange={shared.handleTierChange}
      activePresetId={shared.activePresetId}
      preview={preview}
      onOpenSettings={onOpenSettings}
      onApplyAndSave={(closeAfter) => void preview.applyCandidate({ closeAfter })}
      onApplyAndBatch={(model, scale) => void handleApplyAndBatch(model, scale)}
      onUseInBatch={handleUseInBatch}
    />
  );
}
