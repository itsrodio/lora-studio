import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatasetTaskAction } from "@/components/active-jobs/task-dock-helpers";
import { Spinner } from "@/components/ui/spinner";
import { DatasetInspector, type InspectorTab } from "@/features/dataset/DatasetInspector";
import { DatasetModalsHost } from "@/features/dataset/DatasetModalsHost";
import { VideoPreviewDialog } from "@/features/dataset/gallery/VideoPreviewDialog";
import {
  GALLERY_ASPECT_MODES,
  GALLERY_DISPLAY_MODES,
  GALLERY_TILE_SIZE_BOUNDS,
  type GalleryAspectMode,
  type GalleryDisplayMode,
} from "@/features/dataset/gallery/galleryTypes";
import { ExtractKeyframesDialog } from "@/features/dataset/video/ExtractKeyframesDialog";
import {
  DatasetConfirmDialogs,
  DatasetDragOverlay,
} from "@/features/dataset/studio/DatasetConfirmDialogs";
import { DatasetPhotoRouteView } from "@/features/dataset/studio/DatasetPhotoRouteView";
import { DatasetPickerView } from "@/features/dataset/studio/DatasetPickerView";
import { DatasetSubbar } from "@/features/dataset/studio/DatasetSubbar";
import { DatasetToolbar } from "@/features/dataset/studio/DatasetToolbar";
import { DatasetViewport } from "@/features/dataset/studio/DatasetViewport";
import { DatasetWorkspaceLayout } from "@/features/dataset/studio/DatasetWorkspaceLayout";
import { useDatasetData } from "@/features/dataset/studio/useDatasetData";
import { useDatasetImport } from "@/features/dataset/studio/useDatasetImport";
import { useDatasetLiveStreams } from "@/features/dataset/studio/useDatasetLiveStreams";
import { useDatasetModalState } from "@/features/dataset/studio/useDatasetModalState";
import { useDatasetMutations } from "@/features/dataset/studio/useDatasetMutations";
import { useDatasetSelection } from "@/features/dataset/studio/useDatasetSelection";
import type { PhotoOpenMode } from "@/features/dataset/VirtualGallery";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useMediaQuery } from "@/hooks/use-mobile";
import type { DatasetItem, DatasetSummary } from "@/lib/api";
import { type DatasetViewMode, projectRoute, type StudioRoute } from "@/lib/router";
import {
  readStoredEnum,
  readStoredNumber,
  UI_STORAGE_KEYS,
  writeStoredNumber,
  writeStoredString,
} from "@/lib/ui-state";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

interface DatasetStudioProps {
  routeDatasetId: string | null;
  routeItemId: string | null;
  routeStep: "data" | "prepare";
  isActiveTab: boolean;
  pendingTaskAction?: DatasetTaskAction | null;
  onConsumeTaskAction?: () => void;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onTrainDataset: (datasetId: string) => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onActiveProjectChange?: (project: DatasetSummary | null) => void;
  onProjectsChange?: (projects: DatasetSummary[]) => void;
}

export function DatasetStudio({
  routeDatasetId,
  routeItemId,
  routeStep,
  isActiveTab,
  pendingTaskAction,
  onConsumeTaskAction,
  onNavigateRoute,
  onTrainDataset,
  onOpenSettings,
  onActiveProjectChange,
  onProjectsChange,
}: DatasetStudioProps) {
  const isXlUp = useMediaQuery("(min-width: 1280px)", true);

  const activeDatasetId = routeDatasetId;
  const viewMode: DatasetViewMode = routeStep === "prepare" ? "buckets" : "gallery";

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(() =>
    readStoredEnum(UI_STORAGE_KEYS.datasetInspectorTab, ["item", "batch", "tags"] as const, "item"),
  );
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [previewVideoItem, setPreviewVideoItem] = useState<DatasetItem | null>(null);
  const [keyframesItem, setKeyframesItem] = useState<DatasetItem | null>(null);
  const [galleryDisplayMode, setGalleryDisplayMode] = useState<GalleryDisplayMode>(() =>
    readStoredEnum(UI_STORAGE_KEYS.galleryDisplayMode, GALLERY_DISPLAY_MODES, "caption"),
  );
  const [galleryAspectMode, setGalleryAspectMode] = useState<GalleryAspectMode>(() =>
    readStoredEnum(UI_STORAGE_KEYS.galleryAspectMode, GALLERY_ASPECT_MODES, "square"),
  );
  const [imageTileSize, setImageTileSize] = useState<number>(() =>
    readStoredNumber(
      UI_STORAGE_KEYS.galleryTileSizeImage,
      GALLERY_TILE_SIZE_BOUNDS.image.min,
      GALLERY_TILE_SIZE_BOUNDS.image.max,
      GALLERY_TILE_SIZE_BOUNDS.image.default,
    ),
  );
  const [videoTileSize, setVideoTileSize] = useState<number>(() =>
    readStoredNumber(
      UI_STORAGE_KEYS.galleryTileSizeVideo,
      GALLERY_TILE_SIZE_BOUNDS.video.min,
      GALLERY_TILE_SIZE_BOUNDS.video.max,
      GALLERY_TILE_SIZE_BOUNDS.video.default,
    ),
  );

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.galleryDisplayMode, galleryDisplayMode);
  }, [galleryDisplayMode]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.galleryAspectMode, galleryAspectMode);
  }, [galleryAspectMode]);

  useEffect(() => {
    writeStoredNumber(UI_STORAGE_KEYS.galleryTileSizeImage, imageTileSize);
  }, [imageTileSize]);

  useEffect(() => {
    writeStoredNumber(UI_STORAGE_KEYS.galleryTileSizeVideo, videoTileSize);
  }, [videoTileSize]);

  const isGalleryView = !routeItemId;
  const onPruneSelectionRef = useRef<((validIds: Set<string>) => void) | null>(null);

  const data = useDatasetData({
    routeDatasetId,
    routeItemId,
    viewMode,
    inspectorTab,
    isActiveTab,
    onNavigateRoute,
    onPruneSelectionRef,
  });

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab && isGalleryView,
    enabled: isXlUp && Boolean(data.activeDataset),
  });

  const modalState = useDatasetModalState({
    activeDatasetId,
    routeItemId,
    loadedDatasetId: data.loadedDatasetId,
    detailItem: data.detailItem,
    allItemsById: data.allItemsById,
    pendingTaskAction,
    onConsumeTaskAction,
    applyLiveItemUpdate: data.applyLiveItemUpdate,
    bumpImageRevision: data.bumpImageRevision,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
  });

  const { requestDatasetModal } = modalState;

  const hasBlockingModal =
    modalState.hasBlockingModal || Boolean(previewVideoItem) || Boolean(keyframesItem);

  const selection = useDatasetSelection({
    activeDatasetId,
    items: data.items,
    isActiveTab,
    isGalleryView,
    viewMode,
    hasBlockingModal,
  });

  useEffect(() => {
    onPruneSelectionRef.current = selection.pruneSelection;
  }, [selection.pruneSelection]);

  const activeItem = selection.activeItemId
    ? (data.itemsById.get(selection.activeItemId) ?? null)
    : null;

  useEffect(() => {
    if (!isActiveTab) return;
    onActiveProjectChange?.(data.activeDataset);
  }, [isActiveTab, data.activeDataset, onActiveProjectChange]);

  useEffect(() => {
    onProjectsChange?.(data.datasets);
  }, [data.datasets, onProjectsChange]);

  useDatasetLiveStreams({
    activeDatasetId,
    modality: data.activeDataset?.modality,
    isActiveTab,
    applyLiveItemUpdate: data.applyLiveItemUpdate,
    bumpImageRevision: data.bumpImageRevision,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
  });

  const navigateToDataset = useCallback(
    (datasetId: string, nextView: DatasetViewMode = "gallery") => {
      if (datasetId !== activeDatasetId) {
        data.clearDatasetContents();
        selection.clearSelection();
        data.resetFilters(true);
      }
      onNavigateRoute(projectRoute(datasetId, nextView === "buckets" ? "prepare" : "data"));
    },
    [activeDatasetId, data, onNavigateRoute, selection],
  );

  const closeDataset = useCallback(() => {
    data.clearDatasetContents();
    selection.clearSelection();
    data.resetFilters(true);
    setInspectorSheetOpen(false);
    onNavigateRoute({ view: "projects" });
  }, [data, onNavigateRoute, selection]);

  const navigateDatasetView = useCallback(
    (view: DatasetViewMode) => {
      if (activeDatasetId) {
        onNavigateRoute(projectRoute(activeDatasetId, view === "buckets" ? "prepare" : "data"));
      }
    },
    [activeDatasetId, onNavigateRoute],
  );

  const navigateToPhoto = useCallback(
    (
      itemId: string,
      mode: PhotoOpenMode = "view",
      opts?: { returnView?: DatasetViewMode; replace?: boolean },
    ) => {
      if (!activeDatasetId) return;
      modalState.setPhotoInitialToolMode(mode);
      modalState.setPhotoReturnView(opts?.returnView ?? viewMode);
      selection.setActiveItemId(itemId);
      selection.setSelectedIds(new Set([itemId]));
      setInspectorSheetOpen(false);
      onNavigateRoute(projectRoute(activeDatasetId, "data", { itemId }), {
        replace: opts?.replace,
      });
    },
    [activeDatasetId, modalState, onNavigateRoute, selection, viewMode],
  );

  const handleToggleTagFilter = useCallback(
    (tag: string | null) => {
      data.setActiveTagFilter(tag);
      if (tag !== null && viewMode !== "gallery") {
        navigateDatasetView("gallery");
      }
    },
    [data, navigateDatasetView, viewMode],
  );

  const handleFilterGallery = useCallback(
    (filter: string) => {
      data.setSearch("");
      data.setActiveTagFilter(null);
      data.setQualityFilter(filter);
      navigateDatasetView("gallery");
    },
    [data, navigateDatasetView],
  );

  const hasActiveFilters = Boolean(
    data.search.trim() || data.activeTagFilter || data.qualityFilter !== "all",
  );

  const importState = useDatasetImport({
    activeDatasetId,
    isActiveTab,
    isGalleryView,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
    navigateToDataset,
    onRequireImportSetup: modalState.setPendingImportSetup,
  });

  const photoRouteItems = modalState.photoReturnView === "buckets" ? data.allItems : data.items;

  const mutations = useDatasetMutations({
    activeDatasetId,
    items: routeItemId ? photoRouteItems : data.items,
    selectedIds: selection.selectedIds,
    activeItemId: selection.activeItemId,
    tagMode: data.tagMode,
    deleteDatasetTarget: modalState.deleteDatasetTarget,
    deleteItemTargets: modalState.deleteItemTargets,
    setDeleteDatasetTarget: modalState.setDeleteDatasetTarget,
    setDeleteItemTargets: modalState.setDeleteItemTargets,
    setSelectedIds: selection.setSelectedIds,
    setActiveItemId: selection.setActiveItemId,
    setTags: data.setTags,
    setBuckets: data.setBuckets,
    setAnalytics: data.setAnalytics,
    replaceUpdatedItem: data.replaceUpdatedItem,
    bumpImageRevision: data.bumpImageRevision,
    clearDatasetContents: data.clearDatasetContents,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
    navigateToDataset,
    onNavigateRoute,
  });

  const activeModalSelectedIds = useMemo(
    () => (routeItemId ? [routeItemId] : Array.from(selection.selectedIds)),
    [routeItemId, selection.selectedIds],
  );

  const modalsHostNode = data.activeDataset ? (
    <DatasetModalsHost
      dataset={data.activeDataset}
      items={data.allItems}
      detailItem={data.detailItem}
      imageRevisions={data.imageRevisions}
      analytics={data.analytics}
      selectedIds={activeModalSelectedIds}
      exportOpen={modalState.exportOpen}
      duplicatesOpen={modalState.duplicatesOpen}
      autotagOpen={modalState.autotagOpen}
      autoCropOpen={modalState.autoCropOpen}
      upscaleOpen={modalState.upscaleOpen}
      videoSplitOpen={modalState.videoSplitOpen}
      videoFpsOpen={modalState.videoFpsOpen}
      videoCaptionOpen={modalState.videoCaptionOpen}
      autotagOverrideIds={modalState.autotagOverrideIds}
      autoCropOverrideIds={modalState.autoCropOverrideIds}
      upscaleOverrideIds={modalState.upscaleOverrideIds}
      videoSplitOverrideIds={modalState.videoSplitOverrideIds}
      videoFpsOverrideIds={modalState.videoFpsOverrideIds}
      videoCaptionOverrideIds={modalState.videoCaptionOverrideIds}
      onCloseExport={() => modalState.setExportOpen(false)}
      onCloseDuplicates={() => modalState.setDuplicatesOpen(false)}
      onCloseAutotag={modalState.closeAutotag}
      onCloseAutoCrop={modalState.closeAutoCrop}
      onCloseUpscale={modalState.closeUpscale}
      onCloseVideoSplit={modalState.closeVideoSplit}
      onCloseVideoFps={modalState.closeVideoFps}
      onCloseVideoCaption={modalState.closeVideoCaption}
      onOpenSettings={onOpenSettings}
      onItemUpdated={modalState.handleModalItemUpdated}
      onUpscaleItemUpdated={modalState.handleUpscaleModalItemUpdated}
      onCompletedWithDatasets={modalState.handleModalCompletedWithDatasets}
      onCompletedContentsOnly={modalState.handleModalCompletedContentsOnly}
    />
  ) : null;

  if (routeDatasetId && !data.datasetsLoaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-7 text-primary" />
      </div>
    );
  }

  if (routeItemId && data.activeDataset) {
    const dsId = data.activeDataset.id;
    return (
      <DatasetPhotoRouteView
        dataset={data.activeDataset}
        detailItem={data.detailItem}
        loadingDirectItem={data.loadingDirectItem}
        items={photoRouteItems}
        tags={data.tags}
        imageRevisions={data.imageRevisions}
        isActiveTab={isActiveTab}
        isExternalModalOpen={modalState.hasBlockingModal}
        initialToolMode={modalState.photoInitialToolMode}
        returnView={modalState.photoReturnView}
        onBack={() => {
          modalState.setPhotoInitialToolMode("view");
          onNavigateRoute(
            projectRoute(dsId, modalState.photoReturnView === "buckets" ? "prepare" : "data"),
          );
        }}
        onBackToGallery={() => {
          modalState.setPhotoInitialToolMode("view");
          onNavigateRoute(projectRoute(dsId, "data"));
        }}
        onCloseDataset={closeDataset}
        onSelectPhoto={(id) =>
          navigateToPhoto(id, "view", { returnView: modalState.photoReturnView, replace: true })
        }
        onSaveCaption={mutations.handleSaveItemCaption}
        onSaveCrop={mutations.handleSaveCrop}
        onTransformImage={mutations.handleTransformImage}
        onToggleExclude={mutations.handleToggleExclude}
        onDeletePhoto={mutations.handleDeleteSinglePhoto}
        onOpenAutotagSingle={(id) => modalState.openAutotag([id])}
        onOpenAutoCropSingle={(id) => modalState.openAutoCrop([id])}
        onOpenUpscaleSingle={(id) => modalState.openUpscale([id])}
        modalsHostNode={modalsHostNode}
      />
    );
  }

  const inspectorPanelNode = data.activeDataset ? (
    <DatasetInspector
      inspectorTab={inspectorTab}
      onInspectorTabChange={setInspectorTab}
      activeItem={activeItem}
      imageRevision={activeItem ? (data.imageRevisions[activeItem.id] ?? 0) : 0}
      totalItemsCount={data.activeDataset.item_count}
      selectedCount={selection.selectedIds.size}
      defaultTriggerWord={data.activeDataset.trigger_word}
      tags={data.tags}
      tagMode={data.tagMode}
      onTagModeChange={data.setTagMode}
      activeTagFilter={data.activeTagFilter}
      onToggleTagFilter={handleToggleTagFilter}
      undoStatus={data.undoStatus}
      onUndoBatch={mutations.handleUndoBatch}
      onOpenPhoto={(itemId, mode) => {
        const target = data.allItemsById.get(itemId);
        if (target?.media_type === "video") {
          setPreviewVideoItem(target);
        } else {
          navigateToPhoto(itemId, mode);
        }
      }}
      onUpscaleItem={(id) => modalState.openUpscale([id])}
      onToggleExclude={mutations.handleToggleExclude}
      onRevertOriginal={(id) =>
        mutations.handleTransformImage(id, { operation: "revert_original" })
      }
      onSaveCaption={mutations.handleSaveItemCaption}
      onSaveVideoTrim={mutations.handleSaveVideoTrim}
      onResetVideoTrim={mutations.handleResetVideoTrim}
      onApplyVideoTrim={mutations.handleApplyVideoTrim}
      onRevertVideoOriginal={mutations.handleRevertVideoOriginal}
      onExtractKeyframes={(item) => setKeyframesItem(item)}
      onBatchTrigger={mutations.handleBatchTrigger}
      onBatchReplace={mutations.handleBatchReplace}
      onBatchClean={mutations.handleBatchClean}
    />
  ) : null;

  const activeModality = data.activeDataset?.modality ?? "image";
  const currentTileSize = activeModality === "video" ? videoTileSize : imageTileSize;
  const setCurrentTileSize = activeModality === "video" ? setVideoTileSize : setImageTileSize;

  const workspaceMain = (
    <section
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      {...importState.dragHandlers}
    >
      {importState.isDragging && (
        <DatasetDragOverlay
          activeDatasetName={data.activeDataset?.name ?? null}
          modality={data.activeDataset?.modality}
        />
      )}

      {!data.activeDataset ? (
        <DatasetPickerView
          datasets={data.datasets}
          importing={importState.importing}
          pinningIds={mutations.pinningIds}
          onTogglePinDataset={(ds) => void mutations.handleTogglePinDataset(ds)}
          onOpenProject={(id, step) => {
            if (step === "train") {
              onTrainDataset(id);
            } else if (step === "export") {
              onNavigateRoute(projectRoute(id, "export"));
            } else {
              navigateToDataset(id, step === "prepare" ? "buckets" : "gallery");
            }
          }}
          onEditDataset={modalState.setEditDatasetTarget}
          onDeleteDataset={modalState.setDeleteDatasetTarget}
          onOpenExportArchive={(id) => {
            navigateToDataset(id);
            requestDatasetModal({ datasetId: id, modal: "export" });
          }}
          onRefreshDatasets={() => void data.loadDatasets()}
          onCreateDataset={() => modalState.setCreateOpen(true)}
          onImportCollectionArchive={() => importState.collectionArchiveInputRef.current?.click()}
          onImportCollectionFolder={() => importState.collectionFolderInputRef.current?.click()}
        />
      ) : (
        <>
          <DatasetToolbar
            activeDataset={data.activeDataset}
            analytics={data.analytics}
            allItems={data.allItems}
            importing={importState.importing}
            isInspectorActive={isXlUp ? rightPanel.isOpen : inspectorSheetOpen}
            onPickFiles={() => importState.fileInputRef.current?.click()}
            onPickFolder={() => importState.folderInputRef.current?.click()}
            onOpenExport={() => modalState.setExportOpen(true)}
            onOpenAutoCrop={() => modalState.openAutoCrop(null)}
            onOpenUpscale={() => modalState.openUpscale(null)}
            onOpenAutotag={() => modalState.openAutotag(null)}
            onOpenVideoSplit={() => modalState.openVideoSplit(null)}
            onOpenVideoFps={() => modalState.openVideoFps(null)}
            onOpenVideoCaption={() => modalState.openVideoCaption(null)}
            onOpenDuplicates={() => modalState.setDuplicatesOpen(true)}
            onFilterGallery={handleFilterGallery}
            onRescanQuality={() => void mutations.handleRescanQuality()}
            onTrainDataset={onTrainDataset}
            onToggleInspector={() => {
              if (isXlUp) rightPanel.toggle();
              else setInspectorSheetOpen((v) => !v);
            }}
          />

          {viewMode === "gallery" && (
            <DatasetSubbar
              modality={data.activeDataset.modality}
              triggerWord={data.activeDataset.trigger_word}
              itemCount={data.items.length}
              totalDatasetCount={data.activeDataset.item_count}
              selectedCount={selection.selectedIds.size}
              search={data.search}
              qualityFilter={data.qualityFilter}
              activeTagFilter={data.activeTagFilter}
              hasActiveFilters={hasActiveFilters}
              sortBy={data.sortBy}
              onEditDataset={() => modalState.setEditDatasetTarget(data.activeDataset)}
              onToggleSelectAll={() =>
                selection.setSelectedIds(
                  selection.selectedIds.size === data.items.length
                    ? new Set()
                    : new Set(data.items.map((it) => it.id)),
                )
              }
              onRemoveSelected={() =>
                modalState.setDeleteItemTargets(Array.from(selection.selectedIds))
              }
              onSearchChange={data.setSearch}
              onQualityFilterChange={data.setQualityFilter}
              onClearTagFilter={() => data.setActiveTagFilter(null)}
              onClearAllFilters={() => data.resetFilters(true)}
              onSortByChange={data.setSortBy}
              tileSize={currentTileSize}
              onTileSizeChange={setCurrentTileSize}
              displayMode={galleryDisplayMode}
              onDisplayModeChange={setGalleryDisplayMode}
              aspectMode={galleryAspectMode}
              onAspectModeChange={setGalleryAspectMode}
            />
          )}

          <DatasetViewport
            viewMode={viewMode}
            activeDataset={data.activeDataset}
            items={data.items}
            allItems={data.allItems}
            allItemsById={data.allItemsById}
            onTrainDataset={onTrainDataset}
            selectedIds={selection.selectedIds}
            activeItemId={selection.activeItemId}
            imageRevisions={data.imageRevisions}
            buckets={data.buckets}
            analytics={data.analytics}
            importing={importState.importing}
            loadingItems={data.loadingItems}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={() => data.resetFilters(true)}
            onSelect={selection.handleSelect}
            onOpenPhoto={(item, mode) => {
              if (item.media_type === "video") {
                setPreviewVideoItem(item);
              } else {
                navigateToPhoto(item.id, mode);
              }
            }}
            onExtractKeyframes={(item) => setKeyframesItem(item)}
            onSplitScenes={(ids) => modalState.openVideoSplit(ids.length > 0 ? ids : null)}
            onResampleFps={(ids) => modalState.openVideoFps(ids.length > 0 ? ids : null)}
            onCaptionVideos={(ids) => modalState.openVideoCaption(ids.length > 0 ? ids : null)}
            onToggleExclude={(item) => void mutations.handleToggleExclude(item)}
            onToggleExcludeItems={(ids) => void mutations.handleToggleExcludeItems(ids)}
            onTransformImage={(id, req) => void mutations.handleTransformImage(id, req)}
            onAutotagItems={(ids) => modalState.openAutotag(ids.length > 0 ? ids : null)}
            onAutoCropItems={(ids) => modalState.openAutoCrop(ids.length > 0 ? ids : null)}
            onUpscaleItems={(ids) => modalState.openUpscale(ids.length > 0 ? ids : null)}
            onExportDataset={() => modalState.setExportOpen(true)}
            onDeleteItems={(ids) => modalState.setDeleteItemTargets(ids)}
            onSelectAll={() => selection.setSelectedIds(new Set(data.items.map((it) => it.id)))}
            onClearSelection={() => selection.clearSelection()}
            onSetSelection={(ids, activeId) => {
              selection.setSelectedIds(ids);
              if (activeId !== null) selection.setActiveItemId(activeId);
            }}
            keyboardEnabled={
              isActiveTab && isGalleryView && viewMode === "gallery" && !hasBlockingModal
            }
            onRefresh={() => {
              void data.loadDatasets();
              if (activeDatasetId) void data.loadDatasetContents(activeDatasetId);
            }}
            onSwitchToBuckets={() => navigateDatasetView("buckets")}
            onPickFiles={() => importState.fileInputRef.current?.click()}
            onPickFolder={() => importState.folderInputRef.current?.click()}
            onOpenDuplicates={() => modalState.setDuplicatesOpen(true)}
            onOpenUpscaleLowRes={() => modalState.openUpscale(null)}
            onOpenAutoCrop={() => modalState.openAutoCrop(null)}
            onCleanVlmFiller={() =>
              void mutations.handleBatchClean({
                useDefaultBlacklist: true,
                customPhrases: [],
                deduplicateTags: false,
              })
            }
            onRescanQuality={() => void mutations.handleRescanQuality()}
            onFilterGallery={handleFilterGallery}
            tileSize={currentTileSize}
            onTileSizeChange={setCurrentTileSize}
            displayMode={galleryDisplayMode}
            aspectMode={galleryAspectMode}
          />
        </>
      )}
    </section>
  );

  return (
    <DatasetWorkspaceLayout
      isXlUp={isXlUp}
      hasActiveDataset={Boolean(data.activeDataset)}
      rightPanel={rightPanel}
      inspectorSheetOpen={inspectorSheetOpen}
      onInspectorSheetOpenChange={setInspectorSheetOpen}
      workspaceMain={workspaceMain}
      inspectorPanelNode={inspectorPanelNode}
      dialogsAndModals={
        <DatasetConfirmDialogs
          activeDatasetName={data.activeDataset?.name ?? null}
          activeDatasetModality={data.activeDataset?.modality}
          createOpen={modalState.createOpen}
          onCreateOpenChange={modalState.setCreateOpen}
          onCreateDataset={mutations.handleCreateDataset}
          editDatasetTarget={modalState.editDatasetTarget}
          onDismissEditDataset={() => modalState.setEditDatasetTarget(null)}
          onUpdateDataset={mutations.handleUpdateDataset}
          pendingImportSetup={modalState.pendingImportSetup}
          onDismissPendingImportSetup={() => modalState.setPendingImportSetup(null)}
          onCompleteImportSetup={mutations.handleCompleteImportSetup}
          onDiscardImportSetup={mutations.handleDiscardImportSetup}
          deleteDatasetTarget={modalState.deleteDatasetTarget}
          deleteItemTargets={modalState.deleteItemTargets}
          fileInputRef={importState.fileInputRef}
          folderInputRef={importState.folderInputRef}
          collectionArchiveInputRef={importState.collectionArchiveInputRef}
          collectionFolderInputRef={importState.collectionFolderInputRef}
          onDismissDeleteDataset={() => modalState.setDeleteDatasetTarget(null)}
          onConfirmDeleteDataset={mutations.handleConfirmDeleteDataset}
          onDismissDeleteItems={() => modalState.setDeleteItemTargets(null)}
          onConfirmDeleteItems={mutations.handleConfirmDeleteItems}
          onUploadEntries={importState.handleUploadEntries}
          onImportCollectionEntries={importState.handleImportCollectionEntries}
        >
          {modalsHostNode}
          <VideoPreviewDialog
            item={
              previewVideoItem
                ? (data.allItemsById.get(previewVideoItem.id) ?? previewVideoItem)
                : null
            }
            imageRevision={previewVideoItem ? (data.imageRevisions[previewVideoItem.id] ?? 0) : 0}
            onClose={() => setPreviewVideoItem(null)}
            onExtractKeyframes={(item) => setKeyframesItem(item)}
          />
          <ExtractKeyframesDialog
            item={keyframesItem ? (data.allItemsById.get(keyframesItem.id) ?? keyframesItem) : null}
            datasets={data.datasets}
            onClose={() => setKeyframesItem(null)}
            onRefreshDatasets={data.loadDatasets}
            onOpenDataset={(id) => navigateToDataset(id)}
          />
        </DatasetConfirmDialogs>
      }
    />
  );
}
