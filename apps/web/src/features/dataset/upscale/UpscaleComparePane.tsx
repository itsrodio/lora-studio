import { ArrowLeftRight, Check, ChevronDown, Layers, Square, Trash2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CompareControlsBar } from "@/features/dataset/compare/CompareControlsBar";
import {
  type CompareSource,
  type CompareViewMode,
  ImageCompareCanvas,
} from "@/features/dataset/compare/ImageCompareCanvas";
import type { LoupeMagnification } from "@/features/dataset/compare/ImageCompareLoupe";
import { UpscaleModelPickerPanel } from "@/features/dataset/upscale/UpscaleModelPickerPanel";
import {
  UPSCALE_MODELS,
  type UpscaleTaskPresetId,
} from "@/features/dataset/upscale/upscaleOptions";
import type { UpscaleModelId } from "@/features/dataset/upscale/useUpscaleSharedSettings";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { type DatasetItem, type QualitySpeedTier, resolveApiUrl } from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import type { useUpscalePreviewSession } from "./useUpscalePreviewSession";

const MODEL_LABEL_MAP = new Map<string, string>(
  UPSCALE_MODELS.map((opt) => [opt.value, opt.label]),
);

interface UpscaleComparePaneProps {
  item: DatasetItem;
  imageRevision?: number;
  remainingBatchCount: number;
  capabilities: Parameters<typeof UpscaleModelPickerPanel>[0]["capabilities"];
  hideUnsupported: boolean;
  qualityTier: QualitySpeedTier;
  activeProfileDescription?: string;
  onTierChange: (tier: QualitySpeedTier) => void;
  activePresetId: UpscaleTaskPresetId | null;
  preview: ReturnType<typeof useUpscalePreviewSession>;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onApplyAndSave: (closeAfter: boolean) => void;
  onApplyAndBatch: (model: UpscaleModelId, scale: number) => void;
  onUseInBatch: (model: UpscaleModelId, scale: number) => void;
}

/**
 * Interactive single-photo upscaler comparison pane with theme-aware canvas,
 * candidate switcher strip, and seamless handoff to Batch mode.
 */
export function UpscaleComparePane({
  item,
  imageRevision = 0,
  remainingBatchCount,
  capabilities,
  hideUnsupported,
  qualityTier,
  activeProfileDescription,
  onTierChange,
  activePresetId,
  preview,
  onOpenSettings,
  onApplyAndSave,
  onApplyAndBatch,
  onUseInBatch,
}: UpscaleComparePaneProps) {
  const [viewMode, setViewMode] = useState<CompareViewMode>("slider");
  const [loupeEnabled, setLoupeEnabled] = useState(false);
  const [loupeZoom, setLoupeZoom] = useState<LoupeMagnification>(4);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(zoom);

  const adjustZoom = useCallback((delta: number) => {
    const next = Math.max(0.25, Math.min(4, Number((zoomRef.current + delta).toFixed(2))));
    zoomRef.current = next;
    setZoom(next);
    if (next <= 1) setPan({ x: 0, y: 0 });
  }, []);

  const setZoomExact = useCallback((nextZoom: number) => {
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    if (nextZoom <= 1) setPan({ x: 0, y: 0 });
  }, []);

  const resetZoom = useCallback(() => {
    zoomRef.current = 1;
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const originalUrl = useMemo(() => {
    const base = resolveApiUrl(item.image_url);
    return imageRevision > 0 ? `${base}?v=${imageRevision}` : base;
  }, [item.image_url, imageRevision]);

  const sourcesById = useMemo(() => {
    const map = new Map<string, CompareSource>();
    map.set("original", {
      id: "original",
      label: "Original",
      sublabel: `${item.width}×${item.height} · ${formatFileSize(item.file_size)}`,
      url: originalUrl,
      width: item.width,
      height: item.height,
    });
    for (const cand of preview.completedCandidates) {
      if (!cand.preview_url || !cand.width || !cand.height) continue;
      map.set(cand.model, {
        id: cand.model,
        label: MODEL_LABEL_MAP.get(cand.model) ?? cand.model,
        sublabel: `${cand.width}×${cand.height}${cand.file_size ? ` · ${formatFileSize(cand.file_size)}` : ""}`,
        url: resolveApiUrl(cand.preview_url),
        width: cand.width,
        height: cand.height,
      });
    }
    return map;
  }, [item.file_size, item.height, item.width, originalUrl, preview.completedCandidates]);

  const leftSource = sourcesById.get(preview.leftSourceId) ?? sourcesById.get("original")!;
  const rightSource = sourcesById.get(preview.rightSourceId) ?? sourcesById.get("original")!;
  const applyCandidate = preview.completedCandidates.find((c) => c.model === preview.applyModel);
  const isRunning = preview.session?.status === "running";
  const sourceOptions = Array.from(sourcesById.values());

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <UpscaleModelPickerPanel
          capabilities={capabilities}
          hideUnsupported={hideUnsupported}
          qualityTier={qualityTier}
          activeProfileDescription={activeProfileDescription}
          onTierChange={(tier) => {
            onTierChange(tier);
            preview.resetSelectionToDefaults();
          }}
          activePresetId={activePresetId}
          onSelectPreset={preview.applyPreset}
          modelCapMap={preview.modelCapMap}
          selectedModels={preview.selectedModels}
          onToggleModel={preview.toggleModel}
          scale={preview.scale}
          recommendedScale={preview.recommendedScale}
          isAutoScale={preview.isAutoScale}
          healthEval={preview.healthEval}
          onScaleChange={preview.setScale}
          session={preview.session}
          runtimeReady={preview.runtimeReady}
          installStatus={preview.installStatus}
          error={preview.error}
          onInstallRuntime={() => void preview.handleInstallRuntime()}
          onOpenSettings={onOpenSettings}
          onStartPreview={() => void preview.startPreview()}
          onStopPreview={() => void preview.stopPreview()}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-muted/40 dark:bg-zinc-950/60">
          <CompareControlsBar
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            loupeEnabled={loupeEnabled}
            onToggleLoupe={() => setLoupeEnabled((v) => !v)}
            loupeZoom={loupeZoom}
            onLoupeZoomChange={setLoupeZoom}
            zoom={zoom}
            onAdjustZoom={adjustZoom}
            onZoomInStep={() => adjustZoom(0.25)}
            onResetZoom={resetZoom}
            leftSlot={
              preview.completedCandidates.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Select
                    value={leftSource.id}
                    onValueChange={(val) => val && preview.setLeftSourceId(val)}
                  >
                    <SelectTrigger size="sm" className="h-6 min-w-36 text-[11px]">
                      <SelectValue>{leftSource.label}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {sourceOptions.map((src) => (
                        <SelectItem key={src.id} value={src.id}>
                          {src.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Swap left and right images"
                    onClick={preview.swapSides}
                  >
                    <ArrowLeftRight className="size-3" />
                  </Button>

                  <Select
                    value={rightSource.id}
                    onValueChange={(val) => {
                      if (!val) return;
                      preview.setRightSourceId(val);
                      if (val !== "original") {
                        preview.setSelectedApplyModel(val as UpscaleModelId);
                      }
                    }}
                  >
                    <SelectTrigger size="sm" className="h-6 min-w-36 text-[11px]">
                      <SelectValue>{rightSource.label}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {sourceOptions.map((src) => (
                        <SelectItem key={src.id} value={src.id}>
                          {src.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null
            }
          />

          {preview.completedCandidates.length > 0 ? (
            <ImageCompareCanvas
              left={leftSource}
              right={rightSource}
              viewMode={viewMode}
              loupeEnabled={loupeEnabled}
              loupeZoom={loupeZoom}
              zoom={zoom}
              pan={pan}
              onAdjustZoom={adjustZoom}
              onSetZoom={setZoomExact}
              onPanChange={setPan}
              onResetZoom={resetZoom}
              showSliderControl={false}
            />
          ) : (
            <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden bg-muted/55 p-6 dark:bg-zinc-950/90">
              <img
                src={originalUrl}
                alt={item.filename}
                className="max-h-[70%] max-w-[80%] rounded object-contain shadow-xl ring-1 ring-border/50"
              />
              <div className="flex items-center gap-2 rounded-full border border-border bg-background/90 px-3.5 py-1.5 text-xs text-foreground shadow-xs backdrop-blur-xs">
                {preview.session?.status === "running" ? (
                  <>
                    <Spinner className="size-3.5 text-primary" />
                    <span>{preview.session.message}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    Pick a preset or up to 4 upscalers on the left and click Generate Previews.
                  </span>
                )}
              </div>
            </div>
          )}

          {preview.session?.candidates && preview.session.candidates.length > 0 && (
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-border bg-background/85 px-3 py-2">
              {preview.session.candidates.map((cand) => {
                const isAppliedSelection = preview.applyModel === cand.model;
                const isReady = cand.status === "completed";
                return (
                  <button
                    key={cand.model}
                    type="button"
                    disabled={!isReady}
                    onClick={() => {
                      if (!isReady) return;
                      preview.setRightSourceId(cand.model);
                      preview.setSelectedApplyModel(cand.model as UpscaleModelId);
                    }}
                    className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-default ${
                      isAppliedSelection
                        ? "border-primary bg-primary/10 text-foreground"
                        : isReady
                          ? "border-border bg-background hover:bg-muted/60"
                          : "border-border/50 bg-muted/20 opacity-75"
                    }`}
                  >
                    {cand.status === "running" && <Spinner className="size-3 text-primary" />}
                    {isAppliedSelection && <Check className="size-3.5 text-primary" />}
                    <div>
                      <div className="font-medium">
                        {MODEL_LABEL_MAP.get(cand.model) ?? cand.model}
                      </div>
                      <div className="text-[10px] text-muted-foreground tabular-nums">
                        {isReady
                          ? `${cand.width}×${cand.height} · ${formatFileSize(cand.file_size ?? 0)}${
                              cand.elapsed_ms ? ` · ${(cand.elapsed_ms / 1000).toFixed(1)}s` : ""
                            }`
                          : cand.error || cand.message || cand.status}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/50 px-4 py-3">
        <div className="text-xs text-muted-foreground">
          {applyCandidate ? (
            <span>
              Selected:{" "}
              <strong className="font-medium text-foreground">
                {MODEL_LABEL_MAP.get(applyCandidate.model) ?? applyCandidate.model}
              </strong>{" "}
              ({applyCandidate.width}×{applyCandidate.height}
              {applyCandidate.file_size ? ` · ${formatFileSize(applyCandidate.file_size)}` : ""})
            </span>
          ) : (
            <span>Generate at least one preview to apply and save.</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isRunning ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={preview.closeModal}>
                Run in Background
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => void preview.stopPreview()}
              >
                <Square className="size-3.5" />
                Stop
              </Button>
            </>
          ) : (
            <>
              {preview.session && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={preview.applying}
                  onClick={() => void preview.discardSession(false)}
                  className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  Discard
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={preview.applying}
                onClick={preview.closeModal}
              >
                Close
              </Button>
              {applyCandidate && remainingBatchCount > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={preview.applying}
                        onClick={() =>
                          onApplyAndBatch(applyCandidate.model as UpscaleModelId, preview.scale)
                        }
                      />
                    }
                  >
                    <Layers className="size-3.5" />
                    Apply &amp; Batch ({remainingBatchCount} left)
                  </TooltipTrigger>
                  <TooltipContent>
                    Save this rendered preview now and load this model for the remaining{" "}
                    {remainingBatchCount} image(s) without re-running it.
                  </TooltipContent>
                </Tooltip>
              )}
              <ButtonGroup>
                <Button
                  type="button"
                  size="sm"
                  disabled={!applyCandidate || preview.applying}
                  onClick={() => onApplyAndSave(true)}
                >
                  {preview.applying ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <Check className="size-3.5" />
                  )}
                  Apply &amp; Save
                </Button>
                {applyCandidate && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="sm"
                          disabled={preview.applying}
                          aria-label="More apply actions"
                          className="border-l border-primary-foreground/20 px-1.5"
                        />
                      }
                    >
                      <ChevronDown className="size-3.5" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6} className="w-64">
                      <DropdownMenuItem onClick={() => onApplyAndSave(false)}>
                        <Check className="size-3.5" />
                        Apply &amp; Keep Open
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          onUseInBatch(applyCandidate.model as UpscaleModelId, preview.scale)
                        }
                      >
                        <Layers className="size-3.5" />
                        Use Model in Batch (Don&apos;t Save)
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </ButtonGroup>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
