import { useCallback, useEffect, useMemo, useState } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CompareControlsBar } from "@/features/dataset/compare/CompareControlsBar";
import {
  type CompareViewMode,
  ImageCompareCanvas,
} from "@/features/dataset/compare/ImageCompareCanvas";
import type { LoupeMagnification } from "@/features/dataset/compare/ImageCompareLoupe";
import { PhotoConfirmDialogs } from "@/features/dataset/photo-detail/PhotoConfirmDialogs";
import { PhotoCropCanvas } from "@/features/dataset/photo-detail/PhotoCropCanvas";
import { PhotoCropStrip } from "@/features/dataset/photo-detail/PhotoCropStrip";
import { PhotoDetailTopBar } from "@/features/dataset/photo-detail/PhotoDetailTopBar";
import { PhotoMetadataInspector } from "@/features/dataset/photo-detail/PhotoMetadataInspector";
import { PhotoStageContextMenu } from "@/features/dataset/photo-detail/PhotoStageContextMenu";
import { PhotoStageToolbar } from "@/features/dataset/photo-detail/PhotoStageToolbar";
import { PhotoViewCanvas } from "@/features/dataset/photo-detail/PhotoViewCanvas";
import {
  appendTagToCaption,
  countWords,
  parseTags,
  removeTagFromCaption,
  toggleTriggerInCaption,
} from "@/features/dataset/photo-detail/photoCaptionUtils";
import { usePhotoCrop } from "@/features/dataset/photo-detail/usePhotoCrop";
import { usePhotoDetailShortcuts } from "@/features/dataset/photo-detail/usePhotoDetailShortcuts";
import { usePhotoViewport } from "@/features/dataset/photo-detail/usePhotoViewport";
import { PhotoFilmstrip } from "@/features/dataset/PhotoFilmstrip";
import { useMediaQuery } from "@/hooks/use-mobile";
import {
  api,
  type CropBox,
  type DatasetItem,
  type DatasetSummary,
  type ImageTransformRequest,
  resolveApiUrl,
  type TagFrequency,
  type UpscalePreviewSessionStatus,
} from "@/lib/api";
import { ACTIVE_JOBS_CHANGED_EVENT, PROJECT_SUMMARY_CHANGED_EVENT } from "@/lib/jobs-events";
import type { DatasetViewMode } from "@/lib/router";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

interface PhotoDetailViewProps {
  dataset: DatasetSummary;
  item: DatasetItem;
  items: DatasetItem[];
  datasetTags: TagFrequency[];
  imageRevision: number;
  imageRevisions?: Record<string, number>;
  isActiveTab: boolean;
  isExternalModalOpen?: boolean;
  initialToolMode?: "view" | "crop";
  returnView?: DatasetViewMode;
  onBack: () => void;
  onBackToGallery: () => void;
  onCloseDataset: () => void;
  onSelectPhoto: (itemId: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean>;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onTransformImage: (itemId: string, req: ImageTransformRequest) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onOpenAutotagSingle: (itemId: string) => void;
  onOpenAutoCropSingle?: (itemId: string) => void;
  onOpenUpscaleSingle?: (itemId: string) => void;
}

export function PhotoDetailView({
  dataset,
  item,
  items,
  datasetTags,
  imageRevision,
  imageRevisions,
  isActiveTab,
  isExternalModalOpen = false,
  initialToolMode = "view",
  returnView = "gallery",
  onBack,
  onBackToGallery,
  onCloseDataset,
  onSelectPhoto,
  onSaveCaption,
  onSaveCrop,
  onTransformImage,
  onToggleExclude,
  onDeletePhoto,
  onOpenAutotagSingle,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
}: PhotoDetailViewProps) {
  const isLgUp = useMediaQuery("(min-width: 1024px)", true);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmApplyCropOpen, setConfirmApplyCropOpen] = useState(false);
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null);

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab,
    enabled: isLgUp,
  });

  const [toolMode, setToolMode] = useState<"view" | "crop" | "compare">(initialToolMode);
  const [compareMode, setCompareMode] = useState<CompareViewMode>("slider");
  const [loupeEnabled, setLoupeEnabled] = useState(false);
  const [loupeZoom, setLoupeZoom] = useState<LoupeMagnification>(4);
  const [showCropOverlay, setShowCropOverlay] = useState(true);
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const [activePreview, setActivePreview] = useState<UpscalePreviewSessionStatus | null>(null);

  useEffect(() => {
    let active = true;
    const loadPreview = () => {
      void api
        .getActiveUpscalePreview(dataset.id, item.id)
        .then((res) => {
          if (active) setActivePreview(res);
        })
        .catch(() => {
          if (active) setActivePreview(null);
        });
    };
    loadPreview();
    window.addEventListener(ACTIVE_JOBS_CHANGED_EVENT, loadPreview);
    window.addEventListener(PROJECT_SUMMARY_CHANGED_EVENT, loadPreview);
    return () => {
      active = false;
      window.removeEventListener(ACTIVE_JOBS_CHANGED_EVENT, loadPreview);
      window.removeEventListener(PROJECT_SUMMARY_CHANGED_EVENT, loadPreview);
    };
  }, [dataset.id, item.id, isExternalModalOpen]);

  useEffect(() => {
    if (activePreview?.status !== "running" || !isActiveTab || isExternalModalOpen) return;
    let active = true;
    const timer = window.setInterval(() => {
      void api
        .getActiveUpscalePreview(dataset.id, item.id)
        .then((res) => {
          if (active) setActivePreview(res);
        })
        .catch(() => {});
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activePreview?.status, dataset.id, isActiveTab, isExternalModalOpen, item.id]);

  const canCompareOriginal = Boolean(item.has_original_backup && item.original_url);
  const effectiveToolMode: "view" | "crop" | "compare" =
    toolMode === "compare" && !canCompareOriginal ? "view" : toolMode;

  const itemSyncKey = `${item.id}:${item.width}x${item.height}:${JSON.stringify(item.crop ?? null)}`;

  const {
    stageViewportRef,
    fittedDimensions,
    zoom,
    setZoom,
    pan,
    setPan,
    adjustZoom,
    zoomInStep,
    resetZoom,
    onStageWheel,
    onStagePointerDown,
    onStagePointerMove,
    onStagePointerUp,
    onStageDoubleClick,
  } = usePhotoViewport({
    itemSyncKey,
    imageWidth: item.width,
    imageHeight: item.height,
    toolMode: effectiveToolMode,
    showFilmstrip,
  });

  const {
    cropOrientation,
    crop,
    cropScale,
    savingCrop,
    cropStageRef,
    parsedCropAspect,
    applyAspectFamily,
    handleOrientationChange,
    handleCropScaleChange,
    handleCenterCrop,
    handleFullCrop,
    startCropMove,
    startCropResize,
    onCropPointerMove,
    onCropPointerUp,
    handleSaveCropFrame,
    handleClearCropFrame,
  } = usePhotoCrop({
    itemSyncKey,
    itemId: item.id,
    imageWidth: item.width,
    imageHeight: item.height,
    initialCrop: item.crop,
    onSaveCrop,
    onSavedCloseToView: () => setToolMode("view"),
  });

  const [captionDraft, setCaptionDraft] = useState(item.caption);
  const [newTagInput, setNewTagInput] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);
  const [transforming, setTransforming] = useState(false);

  // Track prop changes without calling setState in useEffect
  const captionSyncKey = `${item.id}:${item.caption}`;
  const [prevCaptionSyncKey, setPrevCaptionSyncKey] = useState(captionSyncKey);
  if (captionSyncKey !== prevCaptionSyncKey) {
    setPrevCaptionSyncKey(captionSyncKey);
    setCaptionDraft(item.caption);
  }

  const currentIndex = useMemo(() => items.findIndex((it) => it.id === item.id), [items, item.id]);
  const prevItem = currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextItem =
    currentIndex !== -1 && currentIndex < items.length - 1 ? items[currentIndex + 1] : null;

  const isCaptionDirty = captionDraft !== item.caption;

  const saveCaptionIfDirty = useCallback(async (): Promise<boolean> => {
    if (!isCaptionDirty) return true;
    if (savingCaption) return false;
    setSavingCaption(true);
    try {
      return await onSaveCaption(item.id, captionDraft);
    } finally {
      setSavingCaption(false);
    }
  }, [captionDraft, isCaptionDirty, item.id, onSaveCaption, savingCaption]);

  const handleSaveCaption = useCallback(async () => {
    await saveCaptionIfDirty();
  }, [saveCaptionIfDirty]);

  const handleSaveAndNext = useCallback(async () => {
    if (!(await saveCaptionIfDirty())) return;
    if (nextItem) onSelectPhoto(nextItem.id);
  }, [nextItem, onSelectPhoto, saveCaptionIfDirty]);

  const guardNavigation = useCallback(
    (action: () => void) => {
      if (isCaptionDirty) {
        setPendingNavAction(() => action);
        return;
      }
      action();
    },
    [isCaptionDirty],
  );

  const guardedBack = useCallback(() => guardNavigation(onBack), [guardNavigation, onBack]);
  const guardedBackToGallery = useCallback(
    () => guardNavigation(onBackToGallery),
    [guardNavigation, onBackToGallery],
  );
  const guardedCloseDataset = useCallback(
    () => guardNavigation(onCloseDataset),
    [guardNavigation, onCloseDataset],
  );
  const guardedSelectPhoto = useCallback(
    (id: string) => guardNavigation(() => onSelectPhoto(id)),
    [guardNavigation, onSelectPhoto],
  );

  const handleSaveAndContinueNav = useCallback(async () => {
    const action = pendingNavAction;
    if (!action || !(await saveCaptionIfDirty())) return;
    setPendingNavAction(null);
    action();
  }, [pendingNavAction, saveCaptionIfDirty]);

  const runTransform = useCallback(
    async (req: ImageTransformRequest) => {
      if (transforming) return;
      setTransforming(true);
      try {
        await onTransformImage(item.id, req);
        if (req.operation === "apply_crop") {
          setToolMode("view");
        }
      } finally {
        setTransforming(false);
      }
    },
    [item.id, onTransformImage, transforming],
  );

  usePhotoDetailShortcuts({
    isActiveTab,
    isModalOpen:
      confirmDeleteOpen || confirmApplyCropOpen || Boolean(pendingNavAction) || isExternalModalOpen,
    toolMode: effectiveToolMode,
    cropOrientation,
    item,
    prevItemId: prevItem?.id ?? null,
    nextItemId: nextItem?.id ?? null,
    onSaveCaption: handleSaveCaption,
    onSaveAndNext: handleSaveAndNext,
    onSelectPhoto: guardedSelectPhoto,
    onBack: guardedBack,
    onToggleToolMode: () => setToolMode((m) => (m === "view" ? "crop" : "view")),
    onExitCropMode: () => setToolMode("view"),
    onOpenDeleteConfirm: () => setConfirmDeleteOpen(true),
    onChangeOrientation: handleOrientationChange,
    onToggleExclude,
    onRunTransform: runTransform,
    onResetZoom: resetZoom,
    onAdjustZoom: adjustZoom,
  });

  const imageUrl = useMemo(() => {
    const base = resolveApiUrl(item.image_url);
    return imageRevision > 0 ? `${base}?v=${imageRevision}` : base;
  }, [item.image_url, imageRevision]);

  const originalImageUrl = useMemo(() => {
    if (!item.original_url) return null;
    const base = resolveApiUrl(item.original_url);
    return imageRevision > 0 ? `${base}?v=${imageRevision}` : base;
  }, [item.original_url, imageRevision]);

  const draftTags = useMemo(() => parseTags(captionDraft), [captionDraft]);
  const draftTagSet = useMemo(() => new Set(draftTags.map((t) => t.toLowerCase())), [draftTags]);

  const suggestedTags = useMemo(
    () => datasetTags.filter((t) => !draftTagSet.has(t.tag.toLowerCase())).slice(0, 14),
    [datasetTags, draftTagSet],
  );

  const wordCount = useMemo(() => countWords(captionDraft), [captionDraft]);
  const hasTrigger = Boolean(
    dataset.trigger_word && captionDraft.toLowerCase().includes(dataset.trigger_word.toLowerCase()),
  );

  const cropPxW = Math.round(item.width * crop.width);
  const cropPxH = Math.round(item.height * crop.height);

  const stageSection = (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
      <PhotoStageToolbar
        toolMode={effectiveToolMode}
        hasCrop={Boolean(item.crop)}
        hasOriginalBackup={canCompareOriginal}
        showCropOverlay={showCropOverlay}
        showFilmstrip={showFilmstrip}
        hasMultipleItems={items.length > 1}
        zoom={zoom}
        transforming={transforming}
        activePreview={activePreview}
        onOpenUpscale={onOpenUpscaleSingle ? () => onOpenUpscaleSingle(item.id) : undefined}
        onToolModeChange={setToolMode}
        onRunTransform={runTransform}
        onToggleCropOverlay={() => setShowCropOverlay((v) => !v)}
        onAdjustZoom={adjustZoom}
        onZoomInStep={zoomInStep}
        onResetZoom={resetZoom}
        onToggleFilmstrip={() => setShowFilmstrip((v) => !v)}
      />

      {effectiveToolMode === "crop" && (
        <PhotoCropStrip
          activeAspectFamilyId={parsedCropAspect.family.id}
          cropOrientation={cropOrientation}
          cropScale={cropScale}
          onSelectAspectFamily={(family) => applyAspectFamily(family)}
          onChangeOrientation={handleOrientationChange}
          onCenterCrop={handleCenterCrop}
          onFullCrop={handleFullCrop}
          onCropScaleChange={handleCropScaleChange}
        />
      )}

      {effectiveToolMode === "compare" && canCompareOriginal && (
        <CompareControlsBar
          viewMode={compareMode}
          onViewModeChange={setCompareMode}
          loupeEnabled={loupeEnabled}
          onToggleLoupe={() => setLoupeEnabled((v) => !v)}
          loupeZoom={loupeZoom}
          onLoupeZoomChange={setLoupeZoom}
          zoom={zoom}
          onAdjustZoom={adjustZoom}
          onZoomInStep={zoomInStep}
          onResetZoom={resetZoom}
        />
      )}

      <PhotoStageContextMenu
        item={item}
        toolMode={effectiveToolMode}
        showCropOverlay={showCropOverlay}
        zoom={zoom}
        pan={pan}
        transforming={transforming}
        captionDraft={captionDraft}
        onToggleToolMode={() => setToolMode((m) => (m === "view" ? "crop" : "view"))}
        onEnterCompareMode={canCompareOriginal ? () => setToolMode("compare") : undefined}
        onShowCropOverlayChange={setShowCropOverlay}
        onZoomInStep={zoomInStep}
        onAdjustZoom={adjustZoom}
        onResetZoom={resetZoom}
        onRunTransform={runTransform}
        onOpenAutoCropSingle={onOpenAutoCropSingle}
        onOpenUpscaleSingle={onOpenUpscaleSingle}
        onOpenAutotagSingle={onOpenAutotagSingle}
        onToggleExclude={onToggleExclude}
        onRequestDelete={() => setConfirmDeleteOpen(true)}
      >
        {effectiveToolMode === "view" ? (
          <PhotoViewCanvas
            stageViewportRef={stageViewportRef}
            fittedDimensions={fittedDimensions}
            imageUrl={imageUrl}
            item={item}
            zoom={zoom}
            pan={pan}
            showCropOverlay={showCropOverlay}
            prevItemId={prevItem?.id ?? null}
            nextItemId={nextItem?.id ?? null}
            onSelectPhoto={guardedSelectPhoto}
            onWheel={onStageWheel}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onDoubleClick={onStageDoubleClick}
          />
        ) : effectiveToolMode === "compare" && originalImageUrl ? (
          <ImageCompareCanvas
            left={{
              id: "original",
              label: "Original",
              url: originalImageUrl,
              width: item.width,
              height: item.height,
            }}
            right={{
              id: "current",
              label: "Current",
              sublabel: `${item.width}×${item.height}`,
              url: imageUrl,
              width: item.width,
              height: item.height,
            }}
            viewMode={compareMode}
            loupeEnabled={loupeEnabled}
            loupeZoom={loupeZoom}
            zoom={zoom}
            pan={pan}
            onAdjustZoom={adjustZoom}
            onSetZoom={setZoom}
            onPanChange={setPan}
            onResetZoom={resetZoom}
          />
        ) : (
          <PhotoCropCanvas
            stageViewportRef={stageViewportRef}
            cropStageRef={cropStageRef}
            fittedDimensions={fittedDimensions}
            imageUrl={imageUrl}
            item={item}
            crop={crop}
            cropPxW={cropPxW}
            cropPxH={cropPxH}
            savingCrop={savingCrop}
            transforming={transforming}
            onStartCropMove={startCropMove}
            onStartCropResize={startCropResize}
            onCropPointerMove={onCropPointerMove}
            onCropPointerUp={onCropPointerUp}
            onClearCropFrame={handleClearCropFrame}
            onRequestApplyCrop={() => setConfirmApplyCropOpen(true)}
            onSaveCropFrame={handleSaveCropFrame}
          />
        )}
      </PhotoStageContextMenu>

      {showFilmstrip && (
        <PhotoFilmstrip
          items={items}
          activeItemId={item.id}
          imageRevisions={imageRevisions}
          onSelectPhoto={guardedSelectPhoto}
        />
      )}
    </section>
  );

  const metadataInspectorContent = (
    <PhotoMetadataInspector
      item={item}
      triggerWord={dataset.trigger_word}
      captionDraft={captionDraft}
      wordCount={wordCount}
      isCaptionDirty={isCaptionDirty}
      savingCaption={savingCaption}
      hasNextItem={Boolean(nextItem)}
      hasTrigger={hasTrigger}
      newTagInput={newTagInput}
      draftTags={draftTags}
      suggestedTags={suggestedTags}
      onCaptionDraftChange={setCaptionDraft}
      onSaveCaption={handleSaveCaption}
      onSaveAndNext={handleSaveAndNext}
      onRevertCaption={() => setCaptionDraft(item.caption)}
      onToggleTriggerWord={() =>
        setCaptionDraft((prev) =>
          toggleTriggerInCaption(prev, dataset.trigger_word, hasTrigger, draftTags),
        )
      }
      onNewTagInputChange={setNewTagInput}
      onAppendTag={(tag) => setCaptionDraft((prev) => appendTagToCaption(prev, tag, draftTagSet))}
      onRemoveTag={(tag) => setCaptionDraft(removeTagFromCaption(draftTags, tag))}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <PhotoDetailTopBar
        datasetName={dataset.name}
        item={item}
        currentIndex={currentIndex}
        totalItems={items.length}
        prevItemId={prevItem?.id ?? null}
        nextItemId={nextItem?.id ?? null}
        isInspectorOpen={isLgUp ? rightPanel.isOpen : inspectorSheetOpen}
        returnView={returnView}
        onBack={guardedBack}
        onBackToGallery={guardedBackToGallery}
        onCloseDataset={guardedCloseDataset}
        onSelectPhoto={guardedSelectPhoto}
        onOpenAutoCropSingle={onOpenAutoCropSingle}
        onOpenUpscaleSingle={onOpenUpscaleSingle}
        onOpenAutotagSingle={onOpenAutotagSingle}
        onToggleExclude={onToggleExclude}
        onRequestDelete={() => setConfirmDeleteOpen(true)}
        onToggleInspector={() => {
          if (isLgUp) rightPanel.toggle();
          else setInspectorSheetOpen((v) => !v);
        }}
      />

      {isLgUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="photo-stage" minSize="40%" className="min-h-0 overflow-hidden">
            {stageSection}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            id="photo-right-inspector"
            panelRef={rightPanel.panelRef}
            defaultSize={rightPanel.defaultSize}
            minSize={rightPanel.minSize}
            maxSize={rightPanel.maxSize}
            collapsedSize={0}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={rightPanel.onResize}
            className="min-h-0 overflow-hidden"
          >
            {metadataInspectorContent}
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        stageSection
      )}

      {!isLgUp && (
        <Sheet open={inspectorSheetOpen} onOpenChange={setInspectorSheetOpen}>
          <SheetContent side="right" className="w-88 gap-0 p-0 sm:max-w-sm" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Photo Details</SheetTitle>
            </SheetHeader>
            {metadataInspectorContent}
          </SheetContent>
        </Sheet>
      )}

      <PhotoConfirmDialogs
        filename={item.filename}
        datasetName={dataset.name}
        cropPxW={cropPxW}
        cropPxH={cropPxH}
        confirmApplyCropOpen={confirmApplyCropOpen}
        confirmDeleteOpen={confirmDeleteOpen}
        unsavedCaptionOpen={Boolean(pendingNavAction)}
        savingCaption={savingCaption}
        onConfirmApplyCropOpenChange={setConfirmApplyCropOpen}
        onConfirmDeleteOpenChange={setConfirmDeleteOpen}
        onCancelUnsavedNav={() => setPendingNavAction(null)}
        onDiscardUnsavedNav={() => {
          const action = pendingNavAction;
          setPendingNavAction(null);
          action?.();
        }}
        onSaveAndContinueNav={() => void handleSaveAndContinueNav()}
        onConfirmApplyCrop={() => {
          setConfirmApplyCropOpen(false);
          void runTransform({ operation: "apply_crop", crop });
        }}
        onConfirmDelete={() => {
          setConfirmDeleteOpen(false);
          void onDeletePhoto(item.id);
        }}
      />
    </div>
  );
}
