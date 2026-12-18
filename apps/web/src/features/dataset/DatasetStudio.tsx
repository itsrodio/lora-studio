import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import { readStoredEnum, UI_STORAGE_KEYS } from "@/lib/ui-state";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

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

  const leftPanel = useSyncedResizablePanel({
    side: "left",
    isActive: isActiveTab && isGalleryView,
    enabled: isMdUp,
  });

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab && isGalleryView,
    enabled: isXlUp && Boolean(data.activeDataset),
  });

  const modalState = useDatasetModalState({
    activeDatasetId,
    applyLiveItemUpdate: data.applyLiveItemUpdate,
    bumpImageRevision: data.bumpImageRevision,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
  });

  const handleSingleSelect = useCallback(() => {
    setInspectorTab("item");
  }, []);

  const selection = useDatasetSelection({
    activeDatasetId,
    items: data.items,
    isActiveTab,
    isGalleryView,
    viewMode,
    hasBlockingModal: modalState.hasBlockingModal,
    onSingleSelect: handleSingleSelect,
  });

  useEffect(() => {
    onPruneSelectionRef.current = selection.pruneSelection;
  }, [selection.pruneSelection]);

  const activeItem = selection.activeItemId
    ? (data.itemsById.get(selection.activeItemId) ?? null)
    : null;

  useDatasetLiveStreams({
    activeDatasetId,
    isActiveTab,
    applyLiveItemUpdate: data.applyLiveItemUpdate,
    bumpImageRevision: data.bumpImageRevision,
    loadDatasets: data.loadDatasets,
    loadDatasetContents: data.loadDatasetContents,
  });

  const navigateToDataset = useCallback(
    (datasetId: string, nextView: DatasetViewMode = "gallery") => {
      selection.clearSelection();
      data.resetFilters(false);
      setMobileSidebarOpen(false);
      onNavigateRoute({ tab: "datasets", datasetId, itemId: null, view: nextView });
    },
    [data, onNavigateRoute, selection],
  );

  const closeDataset = useCallback(() => {
    data.clearDatasetContents();
    selection.clearSelection();
    data.resetFilters(true);
    setInspectorSheetOpen(false);
    onNavigateRoute({ tab: "datasets", datasetId: null, itemId: null, view: "gallery" });
  }, [data, onNavigateRoute, selection]);

  const navigateDatasetView = useCallback(
    (view: DatasetViewMode) => {
      if (activeDatasetId) {
        onNavigateRoute({ tab: "datasets", datasetId: activeDatasetId, itemId: null, view });
      }
    },
    [activeDatasetId, onNavigateRoute],
  );

  const navigateToPhoto = useCallback(
    (itemId: string, mode: PhotoOpenMode = "view") => {
      if (!activeDatasetId) return;
      modalState.setPhotoInitialToolMode(mode);
      selection.setActiveItemId(itemId);
      selection.setSelectedIds(new Set([itemId]));
      setInspectorSheetOpen(false);
      onNavigateRoute({
        tab: "datasets",
        datasetId: activeDatasetId,
        itemId,
        view: "gallery",
      });
    },
    [activeDatasetId, modalState, onNavigateRoute, selection],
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

  const mutations = useDatasetMutations({
    activeDatasetId,
    items: data.items,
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
      items={data.items}
      detailItem={data.detailItem}
      imageRevisions={data.imageRevisions}
      analytics={data.analytics}
      selectedIds={activeModalSelectedIds}
      exportOpen={modalState.exportOpen}
      duplicatesOpen={modalState.duplicatesOpen}
      autotagOpen={modalState.autotagOpen}
      autoCropOpen={modalState.autoCropOpen}
      upscaleOpen={modalState.upscaleOpen}
      autotagOverrideIds={modalState.autotagOverrideIds}
      autoCropOverrideIds={modalState.autoCropOverrideIds}
      upscaleOverrideIds={modalState.upscaleOverrideIds}
      onCloseExport={() => modalState.setExportOpen(false)}
      onCloseDuplicates={() => modalState.setDuplicatesOpen(false)}
      onCloseAutotag={modalState.closeAutotag}
      onCloseAutoCrop={modalState.closeAutoCrop}
      onCloseUpscale={modalState.closeUpscale}
      onOpenSettings={onOpenSettings}
      onSwitchToSingleUpscale={(itemId) => modalState.openUpscale([itemId])}
      onItemUpdated={modalState.handleModalItemUpdated}
      onUpscaleItemUpdated={modalState.handleUpscaleModalItemUpdated}
      onCompletedWithDatasets={modalState.handleModalCompletedWithDatasets}
      onCompletedContentsOnly={modalState.handleModalCompletedContentsOnly}
    />
  ) : null;

  if (routeItemId && data.activeDataset) {
    return (
      <DatasetPhotoRouteView
        dataset={data.activeDataset}
        detailItem={data.detailItem}
        loadingDirectItem={data.loadingDirectItem}
        items={data.items}
        tags={data.tags}
        imageRevisions={data.imageRevisions}
        isActiveTab={isActiveTab}
        isExternalModalOpen={modalState.hasBlockingModal}
        initialToolMode={modalState.photoInitialToolMode}
        onBack={() => {
          modalState.setPhotoInitialToolMode("view");
          onNavigateRoute({
            tab: "datasets",
            datasetId: data.activeDataset!.id,
            itemId: null,
            view: "gallery",
          });
        }}
        onSelectPhoto={(id) => navigateToPhoto(id, modalState.photoInitialToolMode)}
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

  const leftSidebarContent = (
    <DatasetSidebar
      datasets={data.datasets}
      activeDatasetId={activeDatasetId}
      importing={importState.importing}
      onSelectDataset={(id) => navigateToDataset(id)}
      onCloseDataset={closeDataset}
      onCreateDataset={() => modalState.setCreateOpen(true)}
      onRefreshDatasets={() => void data.loadDatasets()}
      onImportCollectionArchive={() => importState.collectionArchiveInputRef.current?.click()}
      onImportCollectionFolder={() => importState.collectionFolderInputRef.current?.click()}
      onOpenAutotag={(id) => {
        if (id !== activeDatasetId) navigateToDataset(id);
        modalState.openAutotag(null);
      }}
      onOpenExport={(id) => {
        if (id !== activeDatasetId) navigateToDataset(id);
        modalState.setExportOpen(true);
      }}
      onTrainDataset={onTrainDataset}
      onRequestEditDataset={modalState.setEditDatasetTarget}
      onRequestDeleteDataset={modalState.setDeleteDatasetTarget}
    />
  );

  const inspectorPanelNode = data.activeDataset ? (
    <DatasetInspector
      inspectorTab={inspectorTab}
      onInspectorTabChange={setInspectorTab}
      activeItem={activeItem}
      imageRevision={activeItem ? (data.imageRevisions[activeItem.id] ?? 0) : 0}
      totalItemsCount={data.items.length}
      selectedCount={selection.selectedIds.size}
      defaultTriggerWord={data.activeDataset.trigger_word}
      tags={data.tags}
      tagMode={data.tagMode}
      onTagModeChange={data.setTagMode}
      activeTagFilter={data.activeTagFilter}
      onToggleTagFilter={data.setActiveTagFilter}
      undoStatus={data.undoStatus}
      onUndoBatch={mutations.handleUndoBatch}
      onOpenPhoto={navigateToPhoto}
      onUpscaleItem={(id) => modalState.openUpscale([id])}
      onToggleExclude={mutations.handleToggleExclude}
      onRevertOriginal={(id) =>
        mutations.handleTransformImage(id, { operation: "revert_original" })
      }
      onSaveCaption={mutations.handleSaveItemCaption}
      onBatchTrigger={mutations.handleBatchTrigger}
      onBatchReplace={mutations.handleBatchReplace}
      onBatchClean={mutations.handleBatchClean}
    />
  ) : null;

  const workspaceMain = (
    <section
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      {...importState.dragHandlers}
    >
      {importState.isDragging && (
        <DatasetDragOverlay activeDatasetName={data.activeDataset?.name ?? null} />
      )}

      <DatasetToolbar
        activeDataset={data.activeDataset}
        analytics={data.analytics}
        importing={importState.importing}
        search={data.search}
        activeTagFilter={data.activeTagFilter}
        viewMode={viewMode}
        isSidebarActive={isMdUp ? leftPanel.isOpen : mobileSidebarOpen}
        isDesktopSidebarOpen={leftPanel.isOpen}
        isInspectorActive={isXlUp ? rightPanel.isOpen : inspectorSheetOpen}
        onToggleSidebar={() => {
          if (isMdUp) leftPanel.toggle();
          else setMobileSidebarOpen((v) => !v);
        }}
        onCloseDataset={closeDataset}
        onPickFiles={() => importState.fileInputRef.current?.click()}
        onPickFolder={() => importState.folderInputRef.current?.click()}
        onOpenExport={() => modalState.setExportOpen(true)}
        onOpenAutoCrop={() => modalState.openAutoCrop(null)}
        onOpenUpscale={() => modalState.openUpscale(null)}
        onOpenAutotag={() => modalState.openAutotag(null)}
        onOpenDuplicates={() => modalState.setDuplicatesOpen(true)}
        onRescanQuality={() => void mutations.handleRescanQuality()}
        onTrainDataset={onTrainDataset}
        onSearchChange={data.setSearch}
        onClearTagFilter={() => data.setActiveTagFilter(null)}
        onViewModeChange={navigateDatasetView}
        onToggleInspector={() => {
          if (isXlUp) rightPanel.toggle();
          else setInspectorSheetOpen((v) => !v);
        }}
      />

      {!data.activeDataset ? (
        <DatasetPickerView
          datasets={data.datasets}
          importing={importState.importing}
          onSelectDataset={(id) => navigateToDataset(id)}
          onEditDataset={modalState.setEditDatasetTarget}
          onCreateDataset={() => modalState.setCreateOpen(true)}
          onImportCollectionArchive={() => importState.collectionArchiveInputRef.current?.click()}
          onImportCollectionFolder={() => importState.collectionFolderInputRef.current?.click()}
        />
      ) : (
        <>
          <DatasetSubbar
            datasetName={data.activeDataset.name}
            triggerWord={data.activeDataset.trigger_word}
            itemCount={data.items.length}
            selectedCount={selection.selectedIds.size}
            viewMode={viewMode}
            qualityFilter={data.qualityFilter}
            sortBy={data.sortBy}
            onCloseDataset={closeDataset}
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
            onQualityFilterChange={data.setQualityFilter}
            onSortByChange={data.setSortBy}
          />

          <DatasetViewport
            viewMode={viewMode}
            items={data.items}
            itemsById={data.itemsById}
            selectedIds={selection.selectedIds}
            activeItemId={selection.activeItemId}
            imageRevisions={data.imageRevisions}
            buckets={data.buckets}
            analytics={data.analytics}
            importing={importState.importing}
            onSelect={selection.handleSelect}
            onOpenPhoto={(item, mode) => navigateToPhoto(item.id, mode)}
            onToggleExclude={(item) => void mutations.handleToggleExclude(item)}
            onTransformImage={(id, req) => void mutations.handleTransformImage(id, req)}
            onAutotagItems={(ids) => modalState.openAutotag(ids.length > 0 ? ids : null)}
            onAutoCropItems={(ids) => modalState.openAutoCrop(ids.length > 0 ? ids : null)}
            onUpscaleItems={(ids) => modalState.openUpscale(ids.length > 0 ? ids : null)}
            onExportDataset={() => modalState.setExportOpen(true)}
            onDeleteItems={(ids) => modalState.setDeleteItemTargets(ids)}
            onSelectAll={() => selection.setSelectedIds(new Set(data.items.map((it) => it.id)))}
            onClearSelection={() => selection.setSelectedIds(new Set())}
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
            onFilterGallery={(filter) => {
              data.setQualityFilter(filter);
              navigateDatasetView("gallery");
            }}
          />
        </>
      )}
    </section>
  );

  return (
    <DatasetWorkspaceLayout
      isMdUp={isMdUp}
      isXlUp={isXlUp}
      hasActiveDataset={Boolean(data.activeDataset)}
      leftPanel={leftPanel}
      rightPanel={rightPanel}
      mobileSidebarOpen={mobileSidebarOpen}
      onMobileSidebarOpenChange={setMobileSidebarOpen}
      inspectorSheetOpen={inspectorSheetOpen}
      onInspectorSheetOpenChange={setInspectorSheetOpen}
      leftSidebarContent={leftSidebarContent}
      workspaceMain={workspaceMain}
      inspectorPanelNode={inspectorPanelNode}
      dialogsAndModals={
        <DatasetConfirmDialogs
          activeDatasetName={data.activeDataset?.name ?? null}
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
        </DatasetConfirmDialogs>
      }
    />
  );
}
