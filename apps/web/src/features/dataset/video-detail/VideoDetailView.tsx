import { ChevronLeft, ChevronRight, EyeOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VideoPlayer, type VideoTrimRange } from "@/components/video-player";
import { VideoTrimControls } from "@/features/dataset/inspector/VideoTrimControls";
import { PhotoConfirmDialogs } from "@/features/dataset/photo-detail/PhotoConfirmDialogs";
import { PhotoDetailTopBar } from "@/features/dataset/photo-detail/PhotoDetailTopBar";
import { PhotoMetadataInspector } from "@/features/dataset/photo-detail/PhotoMetadataInspector";
import {
  appendTagToCaption,
  countWords,
  parseTags,
  removeTagFromCaption,
  toggleTriggerInCaption,
} from "@/features/dataset/photo-detail/photoCaptionUtils";
import { usePhotoDetailShortcuts } from "@/features/dataset/photo-detail/usePhotoDetailShortcuts";
import { PhotoFilmstrip } from "@/features/dataset/PhotoFilmstrip";
import { useMediaQuery } from "@/hooks/use-mobile";
import { type DatasetItem, type DatasetSummary, resolveApiUrl, type TagFrequency } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";
import { VideoStageToolbar } from "./VideoStageToolbar";

interface VideoDetailViewProps {
  dataset: DatasetSummary;
  item: DatasetItem;
  items: DatasetItem[];
  datasetTags: TagFrequency[];
  imageRevision: number;
  imageRevisions?: Record<string, number>;
  isActiveTab: boolean;
  isExternalModalOpen?: boolean;
  returnView?: DatasetViewMode;
  onBack: () => void;
  onSelectPhoto: (itemId: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean>;
  onSaveVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetVideoTrim: (itemId: string) => Promise<void>;
  onApplyVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertVideoOriginal: (itemId: string) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onOpenVideoSplitSingle?: (itemId: string) => void;
  onOpenVideoFpsSingle?: (itemId: string) => void;
  onOpenVideoCaptionSingle?: (itemId: string) => void;
}

export function VideoDetailView({
  dataset,
  item,
  items,
  datasetTags,
  imageRevision,
  imageRevisions,
  isActiveTab,
  isExternalModalOpen = false,
  returnView = "gallery",
  onBack,
  onSelectPhoto,
  onSaveCaption,
  onSaveVideoTrim,
  onResetVideoTrim,
  onApplyVideoTrim,
  onRevertVideoOriginal,
  onToggleExclude,
  onDeletePhoto,
  onExtractKeyframes,
  onOpenVideoSplitSingle,
  onOpenVideoFpsSingle,
  onOpenVideoCaptionSingle,
}: VideoDetailViewProps) {
  const isLgUp = useMediaQuery("(min-width: 1024px)", true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null);
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const [loopTrim, setLoopTrim] = useState(false);
  const [revertingOriginal, setRevertingOriginal] = useState(false);

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab,
    enabled: isLgUp,
  });

  const itemTrimKey = `${item.id}:${item.trim_start_sec ?? 0}:${item.trim_end_sec ?? item.duration_sec ?? 0}:${item.duration_sec ?? 0}`;
  const savedRange: VideoTrimRange = {
    start: item.trim_start_sec ?? 0,
    end: item.trim_end_sec ?? item.duration_sec ?? 0,
  };
  const draftRangeRef = useRef<VideoTrimRange>(savedRange);
  const [draftOverride, setDraftOverride] = useState<{
    key: string;
    range: VideoTrimRange;
  } | null>(null);
  const draftRange = draftOverride?.key === itemTrimKey ? draftOverride.range : savedRange;

  useEffect(() => {
    draftRangeRef.current = {
      start: item.trim_start_sec ?? 0,
      end: item.trim_end_sec ?? item.duration_sec ?? 0,
    };
  }, [item.id, item.trim_start_sec, item.trim_end_sec, item.duration_sec]);

  const handleDraftRangeChange = useCallback(
    (start: number, end: number) => {
      const nextRange: VideoTrimRange = { start, end };
      draftRangeRef.current = nextRange;
      setDraftOverride({ key: itemTrimKey, range: nextRange });
    },
    [itemTrimKey],
  );

  const [captionDraft, setCaptionDraft] = useState(item.caption);
  const [newTagInput, setNewTagInput] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);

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

  const handleRevertOriginal = useCallback(async () => {
    if (revertingOriginal) return;
    setRevertingOriginal(true);
    try {
      await onRevertVideoOriginal(item.id);
    } finally {
      setRevertingOriginal(false);
    }
  }, [item.id, onRevertVideoOriginal, revertingOriginal]);

  usePhotoDetailShortcuts({
    isActiveTab,
    isModalOpen: confirmDeleteOpen || Boolean(pendingNavAction) || isExternalModalOpen,
    isVideo: true,
    item,
    prevItemId: prevItem?.id ?? null,
    nextItemId: nextItem?.id ?? null,
    onSaveCaption: handleSaveCaption,
    onSaveAndNext: handleSaveAndNext,
    onSelectPhoto: guardedSelectPhoto,
    onBack: guardedBack,
    onOpenDeleteConfirm: () => setConfirmDeleteOpen(true),
    onToggleExclude,
  });

  const revisionQuery = imageRevision > 0 ? `?v=${imageRevision}` : "";
  const posterSrc = useMemo(
    () => `${resolveApiUrl(item.thumb_url)}${revisionQuery}`,
    [item.thumb_url, revisionQuery],
  );
  const mediaSrc = useMemo(
    () => (item.media_url ? `${resolveApiUrl(item.media_url)}${revisionQuery}` : undefined),
    [item.media_url, revisionQuery],
  );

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
  const hasDuration = Math.max(0, item.duration_sec ?? 0) >= 0.1;

  const stageSection = (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
      <VideoStageToolbar
        item={item}
        loopTrim={loopTrim}
        hasDuration={hasDuration}
        showFilmstrip={showFilmstrip}
        hasMultipleItems={items.length > 1}
        reverting={revertingOriginal}
        onToggleLoopTrim={() => setLoopTrim((v) => !v)}
        onExtractKeyframes={onExtractKeyframes}
        onRevertOriginal={() => void handleRevertOriginal()}
        onToggleFilmstrip={() => setShowFilmstrip((v) => !v)}
      />

      <div className="group/stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/55 p-4 dark:bg-zinc-950/85">
        {mediaSrc && (
          <div className="w-full max-w-5xl">
            <VideoPlayer
              key={mediaSrc}
              videoRef={videoRef}
              src={mediaSrc}
              poster={posterSrc}
              width={item.width}
              height={item.height}
              fps={item.fps}
              frameCount={item.frame_count}
              durationHint={item.duration_sec}
              trimRange={draftRange}
              disableArrowSeek
              videoClassName="max-h-[calc(100dvh-17rem)]"
              onTimeUpdate={(el) => {
                if (!loopTrim || el.paused) return;
                const { start, end } = draftRangeRef.current;
                if (end > start && (el.currentTime < start || el.currentTime >= end)) {
                  el.currentTime = start;
                }
              }}
            />
          </div>
        )}

        {prevItem && (
          <Button
            type="button"
            size="icon"
            variant="secondary"
            aria-label="Previous clip"
            title="Previous clip (←)"
            onClick={() => guardedSelectPhoto(prevItem.id)}
            className="absolute inset-y-0 left-3 z-10 my-auto size-9 rounded-lg border border-border/60 bg-background/75 text-foreground opacity-75 shadow-md backdrop-blur-md transition-[opacity,background-color,border-color] duration-150 group-hover/stage:opacity-100 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary active:border-primary/60 active:bg-primary/20"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
          </Button>
        )}

        {nextItem && (
          <Button
            type="button"
            size="icon"
            variant="secondary"
            aria-label="Next clip"
            title="Next clip (→)"
            onClick={() => guardedSelectPhoto(nextItem.id)}
            className="absolute inset-y-0 right-3 z-10 my-auto size-9 rounded-lg border border-border/60 bg-background/75 text-foreground opacity-75 shadow-md backdrop-blur-md transition-[opacity,background-color,border-color] duration-150 group-hover/stage:opacity-100 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary active:border-primary/60 active:bg-primary/20"
          >
            <ChevronRight className="size-5" aria-hidden="true" />
          </Button>
        )}

        {item.status === "excluded" && (
          <Badge className="absolute top-3 left-3 border-0 bg-zinc-900/90 text-zinc-200">
            <EyeOff className="size-3" aria-hidden="true" />
            Excluded from training
          </Badge>
        )}
      </div>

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
      trimSection={
        <VideoTrimControls
          key={itemTrimKey}
          activeItem={item}
          videoRef={videoRef}
          loopTrim={loopTrim}
          onLoopTrimChange={setLoopTrim}
          onDraftRangeChange={handleDraftRangeChange}
          onSaveTrim={onSaveVideoTrim}
          onResetTrim={onResetVideoTrim}
          onApplyTrim={onApplyVideoTrim}
          onRevertOriginal={onRevertVideoOriginal}
        />
      }
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <PhotoDetailTopBar
        item={item}
        currentIndex={currentIndex}
        totalItems={items.length}
        prevItemId={prevItem?.id ?? null}
        nextItemId={nextItem?.id ?? null}
        isInspectorOpen={isLgUp ? rightPanel.isOpen : inspectorSheetOpen}
        returnView={returnView}
        onBack={guardedBack}
        onSelectPhoto={guardedSelectPhoto}
        onExtractKeyframes={onExtractKeyframes}
        onOpenVideoSplitSingle={onOpenVideoSplitSingle}
        onOpenVideoFpsSingle={onOpenVideoFpsSingle}
        onOpenVideoCaptionSingle={onOpenVideoCaptionSingle}
        onToggleExclude={onToggleExclude}
        onRequestDelete={() => setConfirmDeleteOpen(true)}
        onToggleInspector={() => {
          if (isLgUp) rightPanel.toggle();
          else setInspectorSheetOpen((v) => !v);
        }}
      />

      {isLgUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="video-stage" minSize="40%" className="min-h-0 overflow-hidden">
            {stageSection}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            id="video-right-inspector"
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
              <SheetTitle>Clip Details</SheetTitle>
            </SheetHeader>
            {metadataInspectorContent}
          </SheetContent>
        </Sheet>
      )}

      <PhotoConfirmDialogs
        isVideo
        filename={item.filename}
        datasetName={dataset.name}
        confirmDeleteOpen={confirmDeleteOpen}
        unsavedCaptionOpen={Boolean(pendingNavAction)}
        savingCaption={savingCaption}
        onConfirmDeleteOpenChange={setConfirmDeleteOpen}
        onCancelUnsavedNav={() => setPendingNavAction(null)}
        onDiscardUnsavedNav={() => {
          const action = pendingNavAction;
          setPendingNavAction(null);
          action?.();
        }}
        onSaveAndContinueNav={() => void handleSaveAndContinueNav()}
        onConfirmDelete={() => {
          setConfirmDeleteOpen(false);
          void onDeletePhoto(item.id);
        }}
      />
    </div>
  );
}
