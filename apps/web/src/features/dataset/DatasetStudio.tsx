import {
  ArrowLeft,
  ArrowUpDown,
  BarChart3,
  CheckSquare,
  ChevronDown,
  Copy,
  Crop,
  Download,
  FileArchive,
  Filter,
  FolderKanban,
  FolderOpen,
  Grid2X2,
  Maximize2,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CreateDatasetDialog } from "@/features/dataset/CreateDatasetDialog";
import { DatasetInspector, type InspectorTab } from "@/features/dataset/DatasetInspector";
import { DatasetModalsHost } from "@/features/dataset/DatasetModalsHost";
import { DatasetSidebar } from "@/features/dataset/DatasetSidebar";
import {
  QUALITY_FILTER_OPTIONS,
  SORT_BY_OPTIONS,
} from "@/features/dataset/studio/datasetStudioConstants";
import { useDatasetData } from "@/features/dataset/studio/useDatasetData";
import { useDatasetImport } from "@/features/dataset/studio/useDatasetImport";
import { useDatasetLiveStreams } from "@/features/dataset/studio/useDatasetLiveStreams";
import { useDatasetMutations } from "@/features/dataset/studio/useDatasetMutations";
import { useDatasetSelection } from "@/features/dataset/studio/useDatasetSelection";
import { type PhotoOpenMode, VirtualGallery } from "@/features/dataset/VirtualGallery";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useMediaQuery } from "@/hooks/use-mobile";
import type { DatasetItem, DatasetSummary } from "@/lib/api";
import { ACCEPTED_MEDIA_TYPES, fromFileList } from "@/lib/file-drop";
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import { readStoredEnum, UI_STORAGE_KEYS } from "@/lib/ui-state";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

const BucketVisualizer = lazy(() =>
  import("@/features/dataset/BucketVisualizer").then((m) => ({ default: m.BucketVisualizer })),
);
const PhotoDetailView = lazy(() =>
  import("@/features/dataset/PhotoDetailView").then((m) => ({ default: m.PhotoDetailView })),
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

  // Mobile sheet toggles (<md for left sidebar, <xl for right inspector)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);

  // Modals & confirmations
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

  // Dedicated Single-Photo Route View: /datasets/:datasetId/photos/:itemId
  if (routeItemId && activeDataset) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {loadingDirectItem && !detailItem ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner className="size-8 text-primary" />
          </div>
        ) : !detailItem ? (
          <Empty className="flex-1 p-8">
            <EmptyHeader>
              <EmptyTitle>Photo not found</EmptyTitle>
              <EmptyDescription>
                This photo may have been removed from &ldquo;{activeDataset.name}&rdquo;.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  onNavigateRoute({
                    tab: "datasets",
                    datasetId: activeDataset.id,
                    itemId: null,
                    view: "gallery",
                  })
                }
              >
                Back to Dataset
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <Spinner className="size-6 text-primary" />
              </div>
            }
          >
            <PhotoDetailView
              dataset={activeDataset}
              item={detailItem}
              items={items}
              datasetTags={tags}
              imageRevision={imageRevisions[detailItem.id] ?? 0}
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
            />
          </Suspense>
        )}

        {modalsHostNode}
      </div>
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
      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-background/90 p-6 text-center backdrop-blur-sm">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Upload className="size-6" />
          </div>
          <div className="text-sm font-semibold">
            {activeDataset
              ? `Drop to import into ${activeDataset.name}`
              : "Drop collection archive or folder to create a new dataset"}
          </div>
          <p className="max-w-sm text-xs text-muted-foreground">
            {activeDataset
              ? "Photos, folders, or archives (.zip, .tar.gz) · sidecar .txt captions are imported automatically"
              : "LoRA Studio exports (.zip with manifest), Kohya/HuggingFace packs, or photo folders"}
          </p>
        </div>
      )}

      {/* Unified Studio Workspace Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={(isMdUp ? leftPanel.isOpen : mobileSidebarOpen) ? "secondary" : "ghost"}
                  aria-label="Toggle datasets sidebar"
                  onClick={() => {
                    if (isMdUp) leftPanel.toggle();
                    else setMobileSidebarOpen((v) => !v);
                  }}
                />
              }
            >
              <PanelLeft className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>{leftPanel.isOpen ? "Hide sidebar" : "Show sidebar"}</span>
              <Kbd>Ctrl+B</Kbd>
            </TooltipContent>
          </Tooltip>

          {activeDataset ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Back to datasets"
                      onClick={closeDataset}
                    />
                  }
                >
                  <ArrowLeft className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent>Back to all datasets</TooltipContent>
              </Tooltip>

              <Separator orientation="vertical" className="h-4" />

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button type="button" size="sm" variant="outline" disabled={importing} />}
                >
                  {importing ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
                  <span className="hidden sm:inline">{importing ? "Importing..." : "Import"}</span>
                  <ChevronDown className="size-3.5 opacity-60" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                    <FileArchive className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">Files &amp; Archives</div>
                      <div className="text-[11px] text-muted-foreground">
                        Photos, .zip, .tar.gz, .txt
                      </div>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => folderInputRef.current?.click()}>
                    <FolderOpen className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">Folder</div>
                      <div className="text-[11px] text-muted-foreground">
                        All images &amp; subfolders
                      </div>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_MEDIA_TYPES}
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleUploadEntries(fromFileList(e.target.files));
                  e.target.value = "";
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                className="hidden"
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(e) => {
                  void handleUploadEntries(fromFileList(e.target.files));
                  e.target.value = "";
                }}
              />

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={activeDataset.item_count === 0}
                onClick={() => setExportOpen(true)}
              >
                <Download className="size-3.5" />
                <span className="hidden md:inline">Export</span>
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button type="button" size="sm" disabled={activeDataset.item_count === 0} />
                  }
                >
                  <Sparkles className="size-3.5" />
                  <span className="hidden sm:inline">AI Tools</span>
                  <span className="sm:hidden">AI</span>
                  <ChevronDown className="size-3.5 opacity-80" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={6} className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px]">
                      Prepare Pipeline (Recommended Order)
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                      onClick={() => {
                        setAutoCropOverrideIds(null);
                        setAutoCropOpen(true);
                      }}
                    >
                      <Crop className="size-4 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">
                          1. Smart Auto-Crop
                          {(analytics?.high_crop_loss_count ?? 0) > 0
                            ? ` (${analytics?.high_crop_loss_count} risky)`
                            : ""}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Frame subjects before captioning
                        </div>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        setUpscaleOverrideIds(null);
                        setUpscaleOpen(true);
                      }}
                    >
                      <Maximize2 className="size-4 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">
                          2. Upscale Images
                          {(analytics?.resolution.low_res_count ?? 0) > 0
                            ? ` (${analytics?.resolution.low_res_count} low-res)`
                            : ""}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Real-ESRGAN / UltraSharp / Lanczos
                        </div>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        setAutotagOverrideIds(null);
                        setAutotagOpen(true);
                      }}
                    >
                      <Sparkles className="size-4 text-primary" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">
                          3. VLM Auto-Tag
                          {(analytics?.captions.uncaptioned_count ?? 0) > 0
                            ? ` (${analytics?.captions.uncaptioned_count} untagged)`
                            : ""}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Captions final cropped frames
                        </div>
                      </div>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px]">Dataset Quality</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => setDuplicatesOpen(true)}>
                      <Copy className="size-4 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">
                          Find Duplicates
                          {(analytics?.duplicate_groups_count ?? 0) > 0
                            ? ` (${analytics?.duplicate_groups_count} grp)`
                            : ""}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Exact SHA-256 &amp; perceptual dHash
                        </div>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void handleRescanQuality()}>
                      <RefreshCw className="size-4 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">Scan Quality &amp; Sharpness</div>
                        <div className="text-[11px] text-muted-foreground">
                          Recompute blur &amp; duplicate hashes
                        </div>
                      </div>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onTrainDataset(activeDataset.id)}
                disabled={activeDataset.item_count === 0}
              >
                <span className="hidden sm:inline">Train LoRA →</span>
                <span className="sm:hidden">Train</span>
              </Button>
            </>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <FolderKanban className="size-4 shrink-0 text-primary" />
              <h1 className="truncate text-sm font-semibold tracking-tight">Dataset Studio</h1>
            </div>
          )}
        </div>

        {activeDataset && (
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <InputGroup className="h-7 w-32 sm:w-44">
              <InputGroupAddon align="inline-start">
                <Search className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter captions..."
                className="h-7 text-xs"
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                  >
                    <X className="size-3" />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>

            {activeTagFilter && (
              <Badge
                variant="secondary"
                render={<button type="button" onClick={() => setActiveTagFilter(null)} />}
                className="hidden cursor-pointer bg-sky-500/15 text-sky-600 hover:bg-sky-500/25 md:inline-flex dark:text-sky-400"
              >
                Tag: {activeTagFilter}
                <X className="size-3" />
              </Badge>
            )}

            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[viewMode]}
              onValueChange={(vals) => {
                const next = vals[0] as DatasetViewMode | undefined;
                if (next && activeDatasetId) {
                  onNavigateRoute({
                    tab: "datasets",
                    datasetId: activeDatasetId,
                    itemId: null,
                    view: next,
                  });
                }
              }}
            >
              <ToggleGroupItem value="gallery" className="text-xs">
                <Grid2X2 className="size-3.5" />
                <span className="hidden md:inline">Gallery</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="buckets" className="text-xs">
                <BarChart3 className="size-3.5" />
                <span className="hidden md:inline">Health</span>
                {(analytics?.warnings.filter((w) => w.severity !== "info").length ?? 0) > 0 && (
                  <Badge className="ml-1 h-4 border-0 bg-amber-500/90 px-1 text-[10px] tabular-nums text-zinc-950">
                    {analytics?.warnings.filter((w) => w.severity !== "info").length}
                  </Badge>
                )}
              </ToggleGroupItem>
            </ToggleGroup>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={
                      (isXlUp ? rightPanel.isOpen : inspectorSheetOpen) ? "secondary" : "ghost"
                    }
                    aria-label="Toggle inspector panel"
                    onClick={() => {
                      if (isXlUp) rightPanel.toggle();
                      else setInspectorSheetOpen((v) => !v);
                    }}
                  />
                }
              >
                <PanelRight className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>
                {(isXlUp ? rightPanel.isOpen : inspectorSheetOpen)
                  ? "Hide inspector"
                  : "Show inspector"}
              </TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {!activeDataset ? (
        datasets.length === 0 ? (
          <Empty className="flex-1 p-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderKanban />
              </EmptyMedia>
              <EmptyTitle className="text-lg">Welcome to Dataset Studio</EmptyTitle>
              <EmptyDescription>
                Create a dataset project to organize images, inspect aspect-ratio buckets, crop
                frames, and auto-caption with an isolated VLM worker.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" />
                  Create Dataset
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="outline" disabled={importing} />}>
                    {importing ? <Spinner className="size-4" /> : <Upload className="size-4" />}
                    Import Collection
                    <ChevronDown className="size-3.5 opacity-60" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center">
                    <DropdownMenuItem onClick={() => collectionArchiveInputRef.current?.click()}>
                      <FileArchive className="size-4 text-muted-foreground" />
                      Archive (.zip / .tar.gz)
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => collectionFolderInputRef.current?.click()}>
                      <FolderOpen className="size-4 text-muted-foreground" />
                      Local Folder
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Or drag &amp; drop a LoRA Studio export <code>.zip</code> or photo folder directly
                here.
              </p>
            </EmptyContent>
          </Empty>
        ) : (
          <ScrollArea className="min-h-0 flex-1">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold tracking-tight">Choose a Dataset</h2>
                  <p className="text-xs text-muted-foreground">
                    Select a dataset project to curate images and captions, or create a new one.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button size="sm" variant="outline" disabled={importing} />}
                    >
                      {importing ? (
                        <Spinner className="size-3.5" />
                      ) : (
                        <Upload className="size-3.5" />
                      )}
                      Import Collection
                      <ChevronDown className="size-3.5 opacity-60" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => collectionArchiveInputRef.current?.click()}>
                        <FileArchive className="size-4 text-muted-foreground" />
                        Archive (.zip / .tar.gz)
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => collectionFolderInputRef.current?.click()}>
                        <FolderOpen className="size-4 text-muted-foreground" />
                        Local Folder
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button size="sm" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-3.5" />
                    New Dataset
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {datasets.map((ds) => (
                  <Card
                    key={ds.id}
                    size="sm"
                    onClick={() => navigateToDataset(ds.id)}
                    className="group cursor-pointer transition hover:border-primary/50 hover:bg-accent/40"
                  >
                    <CardHeader className="pb-2">
                      <CardTitle className="truncate text-sm group-hover:text-primary">
                        {ds.name}
                      </CardTitle>
                      <CardDescription className="text-xs tabular-nums">
                        {ds.item_count} img · {ds.tagged_count} tagged · {ds.target_resolution}px
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex items-center justify-between gap-2 pt-0">
                      {ds.trigger_word ? (
                        <Badge variant="secondary" className="h-5 max-w-40 truncate text-[11px]">
                          {ds.trigger_word}
                        </Badge>
                      ) : (
                        <span className="text-[11px] italic text-muted-foreground">
                          No trigger word
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                        Open →
                      </span>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          </ScrollArea>
        )
      ) : (
        <>
          {/* Selection & Status Sub-bar */}
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 text-xs text-muted-foreground sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Breadcrumb className="min-w-0">
                <BreadcrumbList className="flex-nowrap gap-1 text-xs sm:gap-1.5">
                  <BreadcrumbItem className="hidden shrink-0 sm:inline-flex">
                    <BreadcrumbLink
                      render={<button type="button" onClick={closeDataset} />}
                      className="cursor-pointer"
                    >
                      Datasets
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden sm:inline-flex" />
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage
                      className="max-w-40 truncate font-medium sm:max-w-60"
                      title={activeDataset.name}
                    >
                      {activeDataset.name}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <span className="text-border">·</span>
              <span className="shrink-0 tabular-nums">
                {items.length} item(s) · {selectedIds.size} selected
              </span>
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === items.length
                      ? new Set()
                      : new Set(items.map((it) => it.id)),
                  )
                }
                className="h-auto px-1 text-xs text-foreground"
              >
                <CheckSquare className="size-3" />
                {selectedIds.size === items.length && items.length > 0
                  ? "Clear selection"
                  : "Select all"}
              </Button>
              {selectedIds.size > 0 && (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  onClick={() => setDeleteItemTargets(Array.from(selectedIds))}
                  className="h-auto px-1 text-xs text-destructive"
                >
                  <Trash2 className="size-3" />
                  Remove selected
                </Button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {viewMode === "gallery" && (
                <>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="xs"
                          variant={qualityFilter !== "all" ? "secondary" : "outline"}
                          className="h-6 gap-1 px-2 text-[11px]"
                        />
                      }
                    >
                      <Filter className="size-3 opacity-75" />
                      <span>
                        {QUALITY_FILTER_OPTIONS.find((o) => o.value === qualityFilter)?.label ??
                          "All photos"}
                      </span>
                      <ChevronDown className="size-3 opacity-60" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6} className="w-48">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="text-[11px]">Filter photos</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={qualityFilter}
                          onValueChange={(v) => setQualityFilter(v)}
                        >
                          {QUALITY_FILTER_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem
                              key={opt.value}
                              value={opt.value}
                              className="text-xs"
                            >
                              {opt.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="xs"
                          variant={sortBy !== "default" ? "secondary" : "outline"}
                          className="h-6 gap-1 px-2 text-[11px]"
                        />
                      }
                    >
                      <ArrowUpDown className="size-3 opacity-75" />
                      <span>
                        {SORT_BY_OPTIONS.find((o) => o.value === sortBy)?.label ?? "Default order"}
                      </span>
                      <ChevronDown className="size-3 opacity-60" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6} className="w-48">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="text-[11px]">Sort gallery</DropdownMenuLabel>
                        <DropdownMenuRadioGroup value={sortBy} onValueChange={(v) => setSortBy(v)}>
                          {SORT_BY_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem
                              key={opt.value}
                              value={opt.value}
                              className="text-xs"
                            >
                              {opt.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </div>
          </div>

          {/* Main Viewport */}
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

      {/* Mobile Left Sidebar Sheet (<md) */}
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

      {/* Tablet / Narrow Right Inspector Sheet (<xl) */}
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

      {/* Create Dataset Modal */}
      <CreateDatasetDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={handleCreateDataset}
      />

      {/* Confirm Delete Dataset */}
      <AlertDialog
        open={Boolean(deleteDatasetTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteDatasetTarget(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete dataset?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove &ldquo;{deleteDatasetTarget?.name}&rdquo; and its curated
              items from LoRA Studio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void handleConfirmDeleteDataset()}
            >
              Delete Dataset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Delete Photos */}
      <AlertDialog
        open={Boolean(deleteItemTargets && deleteItemTargets.length > 0)}
        onOpenChange={(open) => {
          if (!open) setDeleteItemTargets(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {deleteItemTargets?.length ?? 0}{" "}
              {(deleteItemTargets?.length ?? 0) === 1 ? "image" : "images"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(deleteItemTargets?.length ?? 0) === 1
                ? "This image and its caption"
                : "These images and their captions"}{" "}
              will be removed from &ldquo;{activeDataset?.name}&rdquo;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void handleConfirmDeleteItems()}
            >
              Remove {(deleteItemTargets?.length ?? 0) === 1 ? "Image" : "Images"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Hidden file inputs for direct collection import (no empty dataset needed) */}
      <input
        ref={collectionArchiveInputRef}
        type="file"
        accept=".zip,.tar,.tar.gz,.tgz,.tar.bz2,.tbz2,.tar.xz,.txz,.tar.zst,.tzst"
        className="hidden"
        onChange={(e) => {
          void handleImportCollectionEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={collectionFolderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          void handleImportCollectionEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />

      {modalsHostNode}
    </div>
  );
}
