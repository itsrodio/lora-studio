import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { CreateDatasetDialog } from "@/features/dataset/CreateDatasetDialog";
import { DatasetInspector, type InspectorTab } from "@/features/dataset/DatasetInspector";
import { DatasetModalsHost } from "@/features/dataset/DatasetModalsHost";
import { DatasetSidebar } from "@/features/dataset/DatasetSidebar";
import {
  DatasetConfirmDialogs,
  DatasetDragOverlay,
} from "@/features/dataset/studio/DatasetConfirmDialogs";
import { DatasetPhotoRouteView } from "@/features/dataset/studio/DatasetPhotoRouteView";
import { DatasetPickerView } from "@/features/dataset/studio/DatasetPickerView";
import { DatasetSubbar } from "@/features/dataset/studio/DatasetSubbar";
import { DatasetToolbar } from "@/features/dataset/studio/DatasetToolbar";
import { useDatasetData } from "@/features/dataset/studio/useDatasetData";
import { useDatasetImport } from "@/features/dataset/studio/useDatasetImport";
import { useDatasetLiveStreams } from "@/features/dataset/studio/useDatasetLiveStreams";
import { useDatasetMutations } from "@/features/dataset/studio/useDatasetMutations";
import { useDatasetSelection } from "@/features/dataset/studio/useDatasetSelection";
import { type PhotoOpenMode, VirtualGallery } from "@/features/dataset/VirtualGallery";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useMediaQuery } from "@/hooks/use-mobile";
import type { DatasetItem, DatasetSummary } from "@/lib/api";
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import { readStoredEnum, UI_STORAGE_KEYS } from "@/lib/ui-state";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

const BucketVisualizer = lazy(() =>
  import("@/features/dataset/BucketVisualizer").then((m) => ({ default: m.BucketVisualizer })),
);

interface DatasetStudioProps {
  routeDatasetId: string | null;
  routeItemId: string | null;
  routeViewMode: DatasetViewMode;
  isActiveTab: boolean;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onTrainDataset: (datasetId: string) => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
}

export function DatasetStudio({
  routeDatasetId,
  routeItemId,
  routeViewMode,
  isActiveTab,
  onNavigateRoute,
  onTrainDataset,
  onOpenSettings,
}: DatasetStudioProps) {
  const isMdUp = useMediaQuery("(min-width: 768px)", true);
  const isXlUp = useMediaQuery("(min-width: 1280px)", true);

  const activeDatasetId = routeDatasetId;
  const viewMode: DatasetViewMode = routeViewMode;

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(() =>
    readStoredEnum(UI_STORAGE_KEYS.datasetInspectorTab, ["item", "batch", "tags"] as const, "item"),
  );

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [deleteDatasetTarget, setDeleteDatasetTarget] = useState<DatasetSummary | null>(null);
  const [deleteItemTargets, setDeleteItemTargets] = useState<string[] | null>(null);

  const [photoInitialToolMode, setPhotoInitialToolMode] = useState<PhotoOpenMode>("view");
  const [exportOpen, setExportOpen] = useState(false);
  const [autotagOpen, setAutotagOpen] = useState(false);
  const [autotagOverrideIds, setAutotagOverrideIds] = useState<string[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [autoCropOpen, setAutoCropOpen] = useState(false);
  const [autoCropOverrideIds, setAutoCropOverrideIds] = useState<string[] | null>(null);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [upscaleOverrideIds, setUpscaleOverrideIds] = useState<string[] | null>(null);

  const isGalleryView = !routeItemId;
  const onPruneSelectionRef = useRef<((validIds: Set<string>) => void) | null>(null);

  const {
    datasets,
    activeDataset,
    items,
    itemsById,
    detailItem,
    loadingDirectItem,
    tags,
    tagMode,
    setTagMode,
    buckets,
    analytics,
    undoStatus,
    imageRevisions,
    search,
    setSearch,
    activeTagFilter,
    setActiveTagFilter,
    qualityFilter,
    setQualityFilter,
    sortBy,
    setSortBy,
    setTags,
    setBuckets,
    setAnalytics,
    bumpImageRevision,
    replaceUpdatedItem,
    loadDatasets,
    loadDatasetContents,
    applyLiveItemUpdate,
    resetFilters,
    clearDatasetContents,
  } = useDatasetData({
    routeDatasetId,
    routeItemId,
    viewMode,
    inspectorTab,
    isActiveTab,
    onNavigateRoute,
    onPruneSelectionRef,
  });

  const leftPanel = useSyncedResizablePanel({
    side: "left",
    isActive: isActiveTab && isGalleryView,
    enabled: isMdUp,
  });

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab && isGalleryView,
    enabled: isXlUp && Boolean(activeDataset),
  });

  const hasBlockingModal = Boolean(
    createOpen ||
    exportOpen ||
    autotagOpen ||
    duplicatesOpen ||
    autoCropOpen ||
    upscaleOpen ||
    deleteDatasetTarget ||
    deleteItemTargets,
  );

  const handleSingleSelect = useCallback(() => {
    setInspectorTab("item");
  }, []);

  const {
    activeItemId,
    setActiveItemId,
    selectedIds,
    setSelectedIds,
    pruneSelection,
    clearSelection,
    handleSelect,
  } = useDatasetSelection({
    activeDatasetId,
    items,
    isActiveTab,
    isGalleryView,
    viewMode,
    hasBlockingModal,
    onSingleSelect: handleSingleSelect,
  });

  useEffect(() => {
    onPruneSelectionRef.current = pruneSelection;
  }, [pruneSelection]);

  const activeItem = activeItemId ? (itemsById.get(activeItemId) ?? null) : null;

  useDatasetLiveStreams({
    activeDatasetId,
    isActiveTab,
    applyLiveItemUpdate,
    bumpImageRevision,
    loadDatasets,
    loadDatasetContents,
  });

  const navigateToDataset = useCallback(
    (datasetId: string, nextView: DatasetViewMode = "gallery") => {
      clearSelection();
      resetFilters(false);
      setMobileSidebarOpen(false);
      onNavigateRoute({ tab: "datasets", datasetId, itemId: null, view: nextView });
    },
    [clearSelection, onNavigateRoute, resetFilters],
  );

  const closeDataset = useCallback(() => {
    clearDatasetContents();
    clearSelection();
    resetFilters(true);
    setInspectorSheetOpen(false);
    onNavigateRoute({ tab: "datasets", datasetId: null, itemId: null, view: "gallery" });
  }, [clearDatasetContents, clearSelection, onNavigateRoute, resetFilters]);

  const navigateToPhoto = useCallback(
    (itemId: string, mode: PhotoOpenMode = "view") => {
      if (!activeDatasetId) return;
      setPhotoInitialToolMode(mode);
      setActiveItemId(itemId);
      setSelectedIds(new Set([itemId]));
      setInspectorSheetOpen(false);
      onNavigateRoute({
        tab: "datasets",
        datasetId: activeDatasetId,
        itemId,
        view: "gallery",
      });
    },
    [activeDatasetId, onNavigateRoute, setActiveItemId, setSelectedIds],
  );

  const {
    importing,
    isDragging,
    fileInputRef,
    folderInputRef,
    collectionArchiveInputRef,
    collectionFolderInputRef,
    handleUploadEntries,
    handleImportCollectionEntries,
    dragHandlers,
  } = useDatasetImport({
    activeDatasetId,
    isActiveTab,
    isGalleryView,
    loadDatasets,
    loadDatasetContents,
    navigateToDataset,
  });

  const {
    handleCreateDataset,
    handleConfirmDeleteDataset,
    handleSaveItemCaption,
    handleToggleExclude,
    handleSaveCrop,
    handleTransformImage,
    handleBatchTrigger,
    handleBatchReplace,
    handleBatchClean,
    handleUndoBatch,
    handleRescanQuality,
    handleConfirmDeleteItems,
    handleDeleteSinglePhoto,
  } = useDatasetMutations({
    activeDatasetId,
    items,
    selectedIds,
    activeItemId,
    tagMode,
    deleteDatasetTarget,
    deleteItemTargets,
    setDeleteDatasetTarget,
    setDeleteItemTargets,
    setSelectedIds,
    setActiveItemId,
    setTags,
    setBuckets,
    setAnalytics,
    replaceUpdatedItem,
    bumpImageRevision,
    clearDatasetContents,
    loadDatasets,
    loadDatasetContents,
    navigateToDataset,
    onNavigateRoute,
  });

  const handleModalItemUpdated = useCallback(
    (updated: DatasetItem) => {
      if (activeDatasetId) {
        applyLiveItemUpdate(activeDatasetId, updated);
      }
    },
    [activeDatasetId, applyLiveItemUpdate],
  );

  const handleUpscaleModalItemUpdated = useCallback(
    (updated: DatasetItem) => {
      if (activeDatasetId) {
        applyLiveItemUpdate(activeDatasetId, updated);
      }
      bumpImageRevision(updated.id);
    },
    [activeDatasetId, applyLiveItemUpdate, bumpImageRevision],
  );

  const handleModalCompletedWithDatasets = useCallback(() => {
    void loadDatasets();
    if (activeDatasetId) {
      void loadDatasetContents(activeDatasetId);
    }
  }, [activeDatasetId, loadDatasets, loadDatasetContents]);

  const handleModalCompletedContentsOnly = useCallback(() => {
    if (activeDatasetId) {
      void loadDatasetContents(activeDatasetId);
    }
  }, [activeDatasetId, loadDatasetContents]);

  const activeModalSelectedIds = useMemo(
    () => (routeItemId ? [routeItemId] : Array.from(selectedIds)),
    [routeItemId, selectedIds],
  );

  const modalsHostNode = activeDataset ? (
    <DatasetModalsHost
      dataset={activeDataset}
      items={items}
      analytics={analytics}
      selectedIds={activeModalSelectedIds}
      exportOpen={exportOpen}
      duplicatesOpen={duplicatesOpen}
      autotagOpen={autotagOpen}
      autoCropOpen={autoCropOpen}
      upscaleOpen={upscaleOpen}
      autotagOverrideIds={autotagOverrideIds}
      autoCropOverrideIds={autoCropOverrideIds}
      upscaleOverrideIds={upscaleOverrideIds}
      onCloseExport={() => setExportOpen(false)}
      onCloseDuplicates={() => setDuplicatesOpen(false)}
      onCloseAutotag={() => {
        setAutotagOpen(false);
        setAutotagOverrideIds(null);
      }}
      onCloseAutoCrop={() => {
        setAutoCropOpen(false);
        setAutoCropOverrideIds(null);
      }}
      onCloseUpscale={() => {
        setUpscaleOpen(false);
        setUpscaleOverrideIds(null);
      }}
      onOpenSettings={onOpenSettings}
      onItemUpdated={handleModalItemUpdated}
      onUpscaleItemUpdated={handleUpscaleModalItemUpdated}
      onCompletedWithDatasets={handleModalCompletedWithDatasets}
      onCompletedContentsOnly={handleModalCompletedContentsOnly}
    />
  ) : null;

  if (routeItemId && activeDataset) {
    return (
      <DatasetPhotoRouteView
        dataset={activeDataset}
        detailItem={detailItem}
        loadingDirectItem={loadingDirectItem}
        items={items}
        tags={tags}
        imageRevisions={imageRevisions}
        isActiveTab={isActiveTab}
        initialToolMode={photoInitialToolMode}
        onBack={() => {
          setPhotoInitialToolMode("view");
          onNavigateRoute({
            tab: "datasets",
            datasetId: activeDataset.id,
            itemId: null,
            view: "gallery",
          });
        }}
        onSelectPhoto={(id) => navigateToPhoto(id, photoInitialToolMode)}
        onSaveCaption={handleSaveItemCaption}
        onSaveCrop={handleSaveCrop}
        onTransformImage={handleTransformImage}
        onToggleExclude={handleToggleExclude}
        onDeletePhoto={handleDeleteSinglePhoto}
        onOpenAutotagSingle={(id) => {
          setAutotagOverrideIds([id]);
          setAutotagOpen(true);
        }}
        onOpenAutoCropSingle={(id) => {
          setAutoCropOverrideIds([id]);
          setAutoCropOpen(true);
        }}
        onOpenUpscaleSingle={(id) => {
          setUpscaleOverrideIds([id]);
          setUpscaleOpen(true);
        }}
        modalsHostNode={modalsHostNode}
      />
    );
  }

  const leftSidebarContent = (
    <DatasetSidebar
      datasets={datasets}
      activeDatasetId={activeDatasetId}
      importing={importing}
      onSelectDataset={(id) => navigateToDataset(id)}
      onCloseDataset={closeDataset}
      onCreateDataset={() => setCreateOpen(true)}
      onRefreshDatasets={() => void loadDatasets()}
      onImportCollectionArchive={() => collectionArchiveInputRef.current?.click()}
      onImportCollectionFolder={() => collectionFolderInputRef.current?.click()}
      onOpenAutotag={(id) => {
        if (id !== activeDatasetId) navigateToDataset(id);
        setAutotagOverrideIds(null);
        setAutotagOpen(true);
      }}
      onOpenExport={(id) => {
        if (id !== activeDatasetId) navigateToDataset(id);
        setExportOpen(true);
      }}
      onTrainDataset={onTrainDataset}
      onRequestDeleteDataset={setDeleteDatasetTarget}
    />
  );

  const inspectorPanelNode = activeDataset ? (
    <DatasetInspector
      inspectorTab={inspectorTab}
      onInspectorTabChange={setInspectorTab}
      activeItem={activeItem}
      imageRevision={activeItem ? (imageRevisions[activeItem.id] ?? 0) : 0}
      totalItemsCount={items.length}
      selectedCount={selectedIds.size}
      defaultTriggerWord={activeDataset.trigger_word}
      tags={tags}
      tagMode={tagMode}
      onTagModeChange={setTagMode}
      activeTagFilter={activeTagFilter}
      onToggleTagFilter={setActiveTagFilter}
      undoStatus={undoStatus}
      onUndoBatch={handleUndoBatch}
      onOpenPhoto={navigateToPhoto}
      onToggleExclude={handleToggleExclude}
      onRevertOriginal={(id) => handleTransformImage(id, { operation: "revert_original" })}
      onSaveCaption={handleSaveItemCaption}
      onBatchTrigger={handleBatchTrigger}
      onBatchReplace={handleBatchReplace}
      onBatchClean={handleBatchClean}
    />
  ) : null;

  const workspaceMain = (
    <section
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      {...dragHandlers}
    >
      {isDragging && <DatasetDragOverlay activeDatasetName={activeDataset?.name ?? null} />}

      <DatasetToolbar
        activeDataset={activeDataset}
        analytics={analytics}
        importing={importing}
        search={search}
        activeTagFilter={activeTagFilter}
        viewMode={viewMode}
        isSidebarActive={isMdUp ? leftPanel.isOpen : mobileSidebarOpen}
        isDesktopSidebarOpen={leftPanel.isOpen}
        isInspectorActive={isXlUp ? rightPanel.isOpen : inspectorSheetOpen}
        onToggleSidebar={() => {
          if (isMdUp) leftPanel.toggle();
          else setMobileSidebarOpen((v) => !v);
        }}
        onCloseDataset={closeDataset}
        onPickFiles={() => fileInputRef.current?.click()}
        onPickFolder={() => folderInputRef.current?.click()}
        onOpenExport={() => setExportOpen(true)}
        onOpenAutoCrop={() => {
          setAutoCropOverrideIds(null);
          setAutoCropOpen(true);
        }}
        onOpenUpscale={() => {
          setUpscaleOverrideIds(null);
          setUpscaleOpen(true);
        }}
        onOpenAutotag={() => {
          setAutotagOverrideIds(null);
          setAutotagOpen(true);
        }}
        onOpenDuplicates={() => setDuplicatesOpen(true)}
        onRescanQuality={() => void handleRescanQuality()}
        onTrainDataset={onTrainDataset}
        onSearchChange={setSearch}
        onClearTagFilter={() => setActiveTagFilter(null)}
        onViewModeChange={(next) => {
          if (activeDatasetId) {
            onNavigateRoute({
              tab: "datasets",
              datasetId: activeDatasetId,
              itemId: null,
              view: next,
            });
          }
        }}
        onToggleInspector={() => {
          if (isXlUp) rightPanel.toggle();
          else setInspectorSheetOpen((v) => !v);
        }}
      />

      {!activeDataset ? (
        <DatasetPickerView
          datasets={datasets}
          importing={importing}
          onSelectDataset={(id) => navigateToDataset(id)}
          onCreateDataset={() => setCreateOpen(true)}
          onImportCollectionArchive={() => collectionArchiveInputRef.current?.click()}
          onImportCollectionFolder={() => collectionFolderInputRef.current?.click()}
        />
      ) : (
        <>
          <DatasetSubbar
            datasetName={activeDataset.name}
            itemCount={items.length}
            selectedCount={selectedIds.size}
            viewMode={viewMode}
            qualityFilter={qualityFilter}
            sortBy={sortBy}
            onCloseDataset={closeDataset}
            onToggleSelectAll={() =>
              setSelectedIds(
                selectedIds.size === items.length ? new Set() : new Set(items.map((it) => it.id)),
              )
            }
            onRemoveSelected={() => setDeleteItemTargets(Array.from(selectedIds))}
            onQualityFilterChange={setQualityFilter}
            onSortByChange={setSortBy}
          />

          <div className="min-h-0 flex-1 overflow-hidden">
            {viewMode === "gallery" ? (
              <VirtualGallery
                items={items}
                selectedIds={selectedIds}
                activeItemId={activeItemId}
                imageRevisions={imageRevisions}
                onSelect={handleSelect}
                onOpenPhoto={(item, mode) => navigateToPhoto(item.id, mode)}
                onToggleExclude={(item) => void handleToggleExclude(item)}
                onTransformImage={(id, req) => void handleTransformImage(id, req)}
                onAutotagItems={(ids) => {
                  setAutotagOverrideIds(ids.length > 0 ? ids : null);
                  setAutotagOpen(true);
                }}
                onAutoCropItems={(ids) => {
                  setAutoCropOverrideIds(ids.length > 0 ? ids : null);
                  setAutoCropOpen(true);
                }}
                onUpscaleItems={(ids) => {
                  setUpscaleOverrideIds(ids.length > 0 ? ids : null);
                  setUpscaleOpen(true);
                }}
                onExportDataset={() => setExportOpen(true)}
                onDeleteItems={(ids) => setDeleteItemTargets(ids)}
                onSelectAll={() => setSelectedIds(new Set(items.map((it) => it.id)))}
                onClearSelection={() => setSelectedIds(new Set())}
                onRefresh={() => {
                  void loadDatasets();
                  if (activeDatasetId) void loadDatasetContents(activeDatasetId);
                }}
                onSwitchToBuckets={() => {
                  if (!activeDatasetId) return;
                  onNavigateRoute({
                    tab: "datasets",
                    datasetId: activeDatasetId,
                    itemId: null,
                    view: "buckets",
                  });
                }}
                onPickFiles={() => fileInputRef.current?.click()}
                onPickFolder={() => folderInputRef.current?.click()}
                importing={importing}
              />
            ) : (
              <ScrollArea className="h-full">
                <div className="p-3 sm:p-4">
                  <Suspense
                    fallback={
                      <div className="flex h-48 items-center justify-center">
                        <Spinner className="size-6 text-primary" />
                      </div>
                    }
                  >
                    <BucketVisualizer
                      distribution={buckets}
                      analytics={analytics}
                      itemsById={itemsById}
                      onOpenPhotoCrop={(item) => navigateToPhoto(item.id, "crop")}
                      onOpenDuplicates={() => setDuplicatesOpen(true)}
                      onOpenUpscaleLowRes={() => {
                        setUpscaleOverrideIds(null);
                        setUpscaleOpen(true);
                      }}
                      onOpenAutoCrop={() => {
                        setAutoCropOverrideIds(null);
                        setAutoCropOpen(true);
                      }}
                      onCleanVlmFiller={() =>
                        void handleBatchClean({
                          useDefaultBlacklist: true,
                          customPhrases: [],
                          deduplicateTags: false,
                        })
                      }
                      onRescanQuality={() => void handleRescanQuality()}
                      onFilterGallery={(filter) => {
                        setQualityFilter(filter);
                        if (activeDatasetId) {
                          onNavigateRoute({
                            tab: "datasets",
                            datasetId: activeDatasetId,
                            itemId: null,
                            view: "gallery",
                          });
                        }
                      }}
                    />
                  </Suspense>
                </div>
              </ScrollArea>
            )}
          </div>
        </>
      )}
    </section>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {isMdUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel
            id="datasets-left-sidebar"
            panelRef={leftPanel.panelRef}
            defaultSize={leftPanel.defaultSize}
            minSize={leftPanel.minSize}
            maxSize={leftPanel.maxSize}
            collapsedSize={0}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={leftPanel.onResize}
            className="min-h-0 overflow-hidden"
          >
            {leftSidebarContent}
          </ResizablePanel>
          <ResizableHandle withHandle />

          <ResizablePanel id="datasets-main" minSize="35%" className="min-h-0 overflow-hidden">
            {workspaceMain}
          </ResizablePanel>

          {isXlUp && activeDataset && (
            <>
              <ResizableHandle withHandle />
              <ResizablePanel
                id="datasets-right-inspector"
                panelRef={rightPanel.panelRef}
                defaultSize={rightPanel.defaultSize}
                minSize={rightPanel.minSize}
                maxSize={rightPanel.maxSize}
                collapsedSize={0}
                collapsible
                groupResizeBehavior="preserve-pixel-size"
                onResize={rightPanel.onResize}
                className="min-h-0 overflow-hidden bg-card/40"
              >
                {inspectorPanelNode}
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      ) : (
        workspaceMain
      )}

      {!isMdUp && (
        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Datasets</SheetTitle>
            </SheetHeader>
            {leftSidebarContent}
          </SheetContent>
        </Sheet>
      )}

      {!isXlUp && activeDataset && (
        <Sheet open={inspectorSheetOpen} onOpenChange={setInspectorSheetOpen}>
          <SheetContent side="right" className="w-80 gap-0 p-0 sm:max-w-sm" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Dataset Inspector</SheetTitle>
            </SheetHeader>
            {inspectorPanelNode}
          </SheetContent>
        </Sheet>
      )}

      <CreateDatasetDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={handleCreateDataset}
      />

      <DatasetConfirmDialogs
        activeDatasetName={activeDataset?.name ?? null}
        deleteDatasetTarget={deleteDatasetTarget}
        deleteItemTargets={deleteItemTargets}
        fileInputRef={fileInputRef}
        folderInputRef={folderInputRef}
        collectionArchiveInputRef={collectionArchiveInputRef}
        collectionFolderInputRef={collectionFolderInputRef}
        onDismissDeleteDataset={() => setDeleteDatasetTarget(null)}
        onConfirmDeleteDataset={handleConfirmDeleteDataset}
        onDismissDeleteItems={() => setDeleteItemTargets(null)}
        onConfirmDeleteItems={handleConfirmDeleteItems}
        onUploadEntries={handleUploadEntries}
        onImportCollectionEntries={handleImportCollectionEntries}
      />

      {modalsHostNode}
    </div>
  );
}
