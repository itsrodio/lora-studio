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
import { toast } from "sonner";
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
import { type PhotoOpenMode, VirtualGallery } from "@/features/dataset/VirtualGallery";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useMediaQuery } from "@/hooks/use-mobile";
import {
  api,
  type BatchUndoStatus,
  type BucketDistributionResponse,
  type CropBox,
  type DatasetAnalyticsResponse,
  type DatasetItem,
  type DatasetSummary,
  type ImageTransformRequest,
  type ImportResult,
  resolveApiUrl,
  type TagFrequency,
  type TagFrequencyMode,
} from "@/lib/api";
import {
  ACCEPTED_MEDIA_TYPES,
  extractDroppedFiles,
  fromFileList,
  isTauriRuntime,
  type UploadFileEntry,
} from "@/lib/file-drop";
import { ACTIVE_JOBS_CHANGED_EVENT, notifyActiveJobsChanged } from "@/lib/jobs-events";
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import { readStoredEnum, UI_STORAGE_KEYS, writeStoredString } from "@/lib/ui-state";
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

const QUALITY_FILTER_OPTIONS = [
  { value: "all", label: "All photos" },
  { value: "untagged", label: "Untagged" },
  { value: "missing_trigger", label: "Missing trigger" },
  { value: "low_res", label: "Low-res" },
  { value: "blurry", label: "Soft / Blurry" },
  { value: "high_crop_loss", label: "High crop loss" },
  { value: "excluded", label: "Excluded" },
] as const;

const SORT_BY_OPTIONS = [
  { value: "default", label: "Default order" },
  { value: "resolution_asc", label: "Lowest resolution" },
  { value: "resolution_desc", label: "Highest resolution" },
  { value: "sharpness_asc", label: "Blurriest first" },
  { value: "sharpness_desc", label: "Sharpest first" },
  { value: "crop_loss_desc", label: "Highest crop loss" },
  { value: "filename", label: "Filename A→Z" },
] as const;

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

  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);
  const activeDatasetId = routeDatasetId;
  const viewMode: DatasetViewMode = routeViewMode;

  const [items, setItems] = useState<DatasetItem[]>([]);
  const [directItem, setDirectItem] = useState<DatasetItem | null>(null);
  const [loadingDirectItem, setLoadingDirectItem] = useState(false);
  const [tags, setTags] = useState<TagFrequency[]>([]);
  const [tagMode, setTagMode] = useState<TagFrequencyMode>("tags");
  const [buckets, setBuckets] = useState<BucketDistributionResponse | null>(null);
  const [analytics, setAnalytics] = useState<DatasetAnalyticsResponse | null>(null);
  const [undoStatus, setUndoStatus] = useState<BatchUndoStatus>({
    can_undo: false,
    label: "",
    affected_count: 0,
  });
  const [imageRevisions, setImageRevisions] = useState<Record<string, number>>({});

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [qualityFilter, setQualityFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<string>("default");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(() =>
    readStoredEnum(UI_STORAGE_KEYS.datasetInspectorTab, ["item", "batch", "tags"] as const, "item"),
  );

  // Mobile sheet toggles (<md for left sidebar, <xl for right inspector)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);

  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedRef = useRef<string | null>(null);

  // Modals & confirmations
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteDatasetTarget, setDeleteDatasetTarget] = useState<DatasetSummary | null>(null);
  const [deleteItemTargets, setDeleteItemTargets] = useState<string[] | null>(null);

  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const [photoInitialToolMode, setPhotoInitialToolMode] = useState<PhotoOpenMode>("view");
  const [exportOpen, setExportOpen] = useState(false);
  const [autotagOpen, setAutotagOpen] = useState(false);
  const [autotagOverrideIds, setAutotagOverrideIds] = useState<string[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [autoCropOpen, setAutoCropOpen] = useState(false);
  const [autoCropOverrideIds, setAutoCropOverrideIds] = useState<string[] | null>(null);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [upscaleOverrideIds, setUpscaleOverrideIds] = useState<string[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const collectionArchiveInputRef = useRef<HTMLInputElement>(null);
  const collectionFolderInputRef = useRef<HTMLInputElement>(null);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? null,
    [datasets, activeDatasetId],
  );

  const isGalleryView = !routeItemId;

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

  const itemsById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const itemsByIdRef = useRef<Map<string, DatasetItem>>(new Map());
  useEffect(() => {
    itemsByIdRef.current = itemsById;
  }, [itemsById]);
  const lastLiveDatasetSyncRef = useRef(0);
  const activeItem = activeItemId ? (itemsById.get(activeItemId) ?? null) : null;

  const detailItem = useMemo(() => {
    if (!routeItemId) return null;
    return itemsById.get(routeItemId) ?? (directItem?.id === routeItemId ? directItem : null);
  }, [routeItemId, itemsById, directItem]);

  const loadDatasets = useCallback(async () => {
    try {
      const list = await api.listDatasets();
      setDatasets(list);
      setDatasetsLoaded(true);
    } catch {
      // handled by global connection status
    }
  }, []);

  // Only reset URL to /datasets if the currently requested datasetId no longer exists
  useEffect(() => {
    if (!isActiveTab || !datasetsLoaded || routeDatasetId === null) return;
    const exists = datasets.some((d) => d.id === routeDatasetId);
    if (!exists) {
      onNavigateRoute(
        { tab: "datasets", datasetId: null, itemId: null, view: "gallery" },
        { replace: true },
      );
    }
  }, [isActiveTab, datasetsLoaded, datasets, routeDatasetId, onNavigateRoute]);

  const itemsReqIdRef = useRef(0);
  const metaReqIdRef = useRef(0);
  const queryRef = useRef({ debouncedSearch, activeTagFilter, qualityFilter, sortBy, tagMode });
  useEffect(() => {
    queryRef.current = { debouncedSearch, activeTagFilter, qualityFilter, sortBy, tagMode };
  });

  const loadDatasetItems = useCallback(async (datasetId: string) => {
    const reqId = ++itemsReqIdRef.current;
    const {
      debouncedSearch: qSearch,
      activeTagFilter: qTag,
      qualityFilter: qQuality,
      sortBy: qSort,
    } = queryRef.current;
    try {
      const itemList = await api.listItems(datasetId, {
        search: qSearch.trim() || undefined,
        tag: qTag ?? undefined,
        quality_filter: qQuality !== "all" ? qQuality : undefined,
        sort_by: qSort !== "default" ? qSort : undefined,
      });
      if (reqId !== itemsReqIdRef.current) return;
      setItems(itemList);
      if (!qSearch.trim() && !qTag && qQuality === "all") {
        const validIds = new Set(itemList.map((it) => it.id));
        setActiveItemId((prev) => (prev && validIds.has(prev) ? prev : null));
        setSelectedIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set<string>();
          let changed = false;
          for (const id of prev) {
            if (validIds.has(id)) next.add(id);
            else changed = true;
          }
          return changed ? next : prev;
        });
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const loadDatasetMeta = useCallback(async (datasetId: string, mode: TagFrequencyMode) => {
    const reqId = ++metaReqIdRef.current;
    try {
      const [tagList, bucketDist, analyticsData, undoState] = await Promise.all([
        api.getDatasetTags(datasetId, mode),
        api.getDatasetBuckets(datasetId),
        api.getDatasetAnalytics(datasetId),
        api.getBatchUndoStatus(datasetId),
      ]);
      if (reqId !== metaReqIdRef.current) return;
      setTags(tagList);
      setBuckets(bucketDist);
      setAnalytics(analyticsData);
      setUndoStatus(undoState);
    } catch {
      // ignore transient error
    }
  }, []);

  const loadDatasetContents = useCallback(
    async (datasetId: string) => {
      await Promise.all([
        loadDatasetItems(datasetId),
        loadDatasetMeta(datasetId, queryRef.current.tagMode),
      ]);
    },
    [loadDatasetItems, loadDatasetMeta],
  );

  // Fetch deep-linked photo directly if it isn't in the current items list yet
  useEffect(() => {
    if (!activeDatasetId || !routeItemId || itemsById.has(routeItemId)) {
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setLoadingDirectItem(true);
    });
    void api
      .getItem(activeDatasetId, routeItemId)
      .then((fetched) => {
        if (!cancelled) setDirectItem(fetched);
      })
      .catch(() => {
        if (!cancelled) setDirectItem(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDirectItem(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDatasetId, routeItemId, itemsById]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetId, activeDatasetId);
  }, [activeDatasetId]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetItemId, activeItemId);
  }, [activeItemId]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetViewMode, viewMode);
  }, [viewMode]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetInspectorTab, inspectorTab);
  }, [inspectorTab]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDatasets();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadDatasets]);

  // Fetch dataset metadata (tags/buckets/analytics/undo) when dataset or tagMode changes
  useEffect(() => {
    if (!activeDatasetId) return;
    const id = window.setTimeout(() => {
      void loadDatasetMeta(activeDatasetId, tagMode);
    }, 0);
    return () => window.clearTimeout(id);
  }, [activeDatasetId, tagMode, loadDatasetMeta]);

  // Fetch filtered items list when dataset or search/filter/sort changes (debounced)
  useEffect(() => {
    if (!activeDatasetId) return;
    const id = window.setTimeout(() => {
      void loadDatasetItems(activeDatasetId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [activeDatasetId, debouncedSearch, activeTagFilter, qualityFilter, sortBy, loadDatasetItems]);

  const applyLiveItemUpdate = useCallback(
    (datasetId: string, updated: DatasetItem) => {
      const existing = itemsByIdRef.current.get(updated.id);
      const isTagged = updated.caption.trim() !== "" && updated.status !== "excluded";

      // Update ref synchronously so duplicate SSE events from modal + background stream don't double-count
      const nextMap = new Map(itemsByIdRef.current);
      nextMap.set(updated.id, updated);
      itemsByIdRef.current = nextMap;

      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));

      if (existing) {
        const wasTagged = existing.caption.trim() !== "" && existing.status !== "excluded";
        const delta = (isTagged ? 1 : 0) - (wasTagged ? 1 : 0);
        if (delta !== 0) {
          setDatasets((prev) =>
            prev.map((ds) =>
              ds.id === datasetId
                ? {
                    ...ds,
                    tagged_count: Math.max(0, Math.min(ds.item_count, ds.tagged_count + delta)),
                  }
                : ds,
            ),
          );
        }
      } else {
        const now = Date.now();
        if (now - lastLiveDatasetSyncRef.current >= 1200) {
          lastLiveDatasetSyncRef.current = now;
          void loadDatasets();
        }
      }
    },
    [loadDatasets],
  );

  // Keep live background auto-tag, auto-crop, and upscale updates synchronized in the gallery
  useEffect(() => {
    if (!activeDatasetId || !isActiveTab) return;
    let active = true;
    const streams: Record<"autotag" | "autocrop" | "upscale", EventSource | null> = {
      autotag: null,
      autocrop: null,
      upscale: null,
    };

    const attachKind = (kind: "autotag" | "autocrop" | "upscale", st: { status?: string }) => {
      if (!active || st.status !== "running" || streams[kind]) return;
      const es = new EventSource(resolveApiUrl(`/api/datasets/${activeDatasetId}/${kind}/stream`));
      streams[kind] = es;
      es.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as {
            type: string;
            status?: { status?: string };
            item?: DatasetItem | null;
          };
          if (parsed.type === "item" && parsed.item) {
            applyLiveItemUpdate(activeDatasetId, parsed.item);
            if (kind === "upscale") {
              const updatedId = parsed.item.id;
              setImageRevisions((prev) => ({ ...prev, [updatedId]: (prev[updatedId] ?? 0) + 1 }));
            }
          }
          if (
            parsed.type === "done" ||
            parsed.type === "error" ||
            parsed.status?.status === "completed" ||
            parsed.status?.status === "cancelled" ||
            parsed.status?.status === "failed"
          ) {
            es.close();
            streams[kind] = null;
            notifyActiveJobsChanged();
            void loadDatasets();
            void loadDatasetContents(activeDatasetId);
          }
        } catch {
          // ignore keepalive
        }
      };
      es.onerror = () => {
        es.close();
        streams[kind] = null;
      };
    };

    const pollRunning = () => {
      if (!streams.autotag) {
        void api
          .getAutotagStatus(activeDatasetId)
          .then((st) => attachKind("autotag", st))
          .catch(() => {});
      }
      if (!streams.autocrop) {
        void api
          .getAutoCropStatus(activeDatasetId)
          .then((st) => attachKind("autocrop", st))
          .catch(() => {});
      }
      if (!streams.upscale) {
        void api
          .getUpscaleStatus(activeDatasetId)
          .then((st) => attachKind("upscale", st))
          .catch(() => {});
      }
    };

    pollRunning();
    const timer = window.setInterval(pollRunning, 3000);
    window.addEventListener(ACTIVE_JOBS_CHANGED_EVENT, pollRunning);

    return () => {
      active = false;
      streams.autotag?.close();
      streams.autocrop?.close();
      streams.upscale?.close();
      window.clearInterval(timer);
      window.removeEventListener(ACTIVE_JOBS_CHANGED_EVENT, pollRunning);
    };
  }, [activeDatasetId, isActiveTab, applyLiveItemUpdate, loadDatasets, loadDatasetContents]);

  const navigateToDataset = useCallback(
    (datasetId: string, nextView: DatasetViewMode = "gallery") => {
      setSelectedIds(new Set());
      setActiveItemId(null);
      setActiveTagFilter(null);
      setQualityFilter("all");
      setSortBy("default");
      setMobileSidebarOpen(false);
      onNavigateRoute({ tab: "datasets", datasetId, itemId: null, view: nextView });
    },
    [onNavigateRoute],
  );

  const closeDataset = useCallback(() => {
    setItems([]);
    setTags([]);
    setBuckets(null);
    setAnalytics(null);
    setUndoStatus({ can_undo: false, label: "", affected_count: 0 });
    setSelectedIds(new Set());
    setActiveItemId(null);
    setActiveTagFilter(null);
    setQualityFilter("all");
    setSortBy("default");
    setSearch("");
    setInspectorSheetOpen(false);
    onNavigateRoute({ tab: "datasets", datasetId: null, itemId: null, view: "gallery" });
  }, [onNavigateRoute]);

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
    [activeDatasetId, onNavigateRoute],
  );

  // Gallery keyboard shortcuts: Ctrl/Cmd+A selects all, Esc clears selection
  useEffect(() => {
    if (!isActiveTab || !isGalleryView || !activeDatasetId || viewMode !== "gallery") return;
    if (
      createOpen ||
      exportOpen ||
      autotagOpen ||
      duplicatesOpen ||
      autoCropOpen ||
      upscaleOpen ||
      deleteDatasetTarget ||
      deleteItemTargets
    ) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (isEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        if (items.length === 0) return;
        e.preventDefault();
        setSelectedIds(new Set(items.map((it) => it.id)));
      } else if (e.key === "Escape" && selectedIds.size > 0) {
        e.preventDefault();
        setSelectedIds(new Set());
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeDatasetId,
    autoCropOpen,
    autotagOpen,
    createOpen,
    deleteDatasetTarget,
    deleteItemTargets,
    duplicatesOpen,
    exportOpen,
    isActiveTab,
    isGalleryView,
    items,
    selectedIds.size,
    upscaleOpen,
    viewMode,
  ]);

  const handleSelect = (itemId: string, opts: { multi: boolean; range: boolean }) => {
    if (opts.range && lastClickedRef.current) {
      const idxA = items.findIndex((i) => i.id === lastClickedRef.current);
      const idxB = items.findIndex((i) => i.id === itemId);
      if (idxA !== -1 && idxB !== -1) {
        const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const next = new Set(selectedIds);
        for (let i = start; i <= end; i++) {
          next.add(items[i].id);
        }
        setSelectedIds(next);
        setActiveItemId(itemId);
        return;
      }
    }

    if (opts.multi) {
      const next = new Set(selectedIds);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      setSelectedIds(next);
      setActiveItemId(itemId);
      lastClickedRef.current = itemId;
      return;
    }

    setSelectedIds(new Set([itemId]));
    setActiveItemId(itemId);
    lastClickedRef.current = itemId;
    setInspectorTab("item");
  };

  const handleCreateDataset = async (payload: {
    name: string;
    trigger_word: string;
    target_resolution: number;
  }) => {
    try {
      const created = await api.createDataset({
        ...payload,
        description: "",
      });
      await loadDatasets();
      navigateToDataset(created.id);
      toast.success(`Created dataset "${created.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create dataset");
      throw err;
    }
  };

  const handleConfirmDeleteDataset = async () => {
    if (!deleteDatasetTarget) return;
    const id = deleteDatasetTarget.id;
    const name = deleteDatasetTarget.name;
    setDeleteDatasetTarget(null);
    try {
      await api.deleteDataset(id);
      setSelectedIds(new Set());
      setActiveItemId(null);
      await loadDatasets();
      if (activeDatasetId === id) {
        setItems([]);
        setTags([]);
        setBuckets(null);
        onNavigateRoute(
          {
            tab: "datasets",
            datasetId: null,
            itemId: null,
            view: "gallery",
          },
          { replace: true },
        );
      }
      toast.success(`Deleted dataset "${name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete dataset");
    }
  };

  const reportImportResult = useCallback((res: ImportResult) => {
    const errors = res.errors ?? [];
    if (res.imported_count > 0) {
      const skippedSuffix = res.skipped_count > 0 ? ` (${res.skipped_count} skipped)` : "";
      toast.success(`Imported ${res.imported_count} image(s)${skippedSuffix}`);
    } else if (errors.length === 0) {
      toast.info("No new supported images found");
    }
    if (errors.length > 0) {
      const extra = errors.length > 1 ? ` (+${errors.length - 1} more)` : "";
      toast.warning(`${errors[0]}${extra}`);
    }
  }, []);

  const handleImportPaths = useCallback(
    async (paths: string[]) => {
      if (!activeDatasetId || paths.length === 0) return;
      setImporting(true);
      try {
        const res = await api.importPaths(activeDatasetId, paths, true);
        await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
        reportImportResult(res);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Import failed");
      } finally {
        setImporting(false);
      }
    },
    [activeDatasetId, loadDatasets, loadDatasetContents, reportImportResult],
  );

  const handleUploadEntries = useCallback(
    async (entries: UploadFileEntry[]) => {
      if (!activeDatasetId || entries.length === 0) return;
      setImporting(true);
      try {
        const res = await api.uploadImages(activeDatasetId, entries);
        await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
        reportImportResult(res);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setImporting(false);
      }
    },
    [activeDatasetId, loadDatasets, loadDatasetContents, reportImportResult],
  );

  const handleImportCollectionEntries = useCallback(
    async (entries: UploadFileEntry[]) => {
      if (entries.length === 0) return;
      setImporting(true);
      try {
        const res = await api.importCollection(entries);
        await loadDatasets();
        navigateToDataset(res.dataset.id);
        const sourceTag = res.from_manifest ? " (manifest restored)" : "";
        toast.success(
          `Imported "${res.dataset.name}" · ${res.import_result.imported_count} image(s)${sourceTag}`,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Collection import failed");
      } finally {
        setImporting(false);
      }
    },
    [loadDatasets, navigateToDataset],
  );

  const handleImportCollectionPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setImporting(true);
      try {
        const res = await api.importCollectionPaths(paths);
        await loadDatasets();
        navigateToDataset(res.dataset.id);
        const sourceTag = res.from_manifest ? " (manifest restored)" : "";
        toast.success(
          `Imported "${res.dataset.name}" · ${res.import_result.imported_count} image(s)${sourceTag}`,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Collection import failed");
      } finally {
        setImporting(false);
      }
    },
    [loadDatasets, navigateToDataset],
  );

  // Native Tauri OS drag-and-drop (handles files, folders, and archives directly from disk)
  useEffect(() => {
    if (!isTauriRuntime() || !isActiveTab || !isGalleryView) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (cancelled) return;
          const { type } = event.payload;
          if (type === "enter" || type === "over") {
            setIsDragging(true);
          } else if (type === "leave") {
            setIsDragging(false);
          } else if (type === "drop") {
            setIsDragging(false);
            if (event.payload.paths.length > 0) {
              if (activeDatasetId) {
                void handleImportPaths(event.payload.paths);
              } else {
                void handleImportCollectionPaths(event.payload.paths);
              }
            }
          }
        }),
      )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      setIsDragging(false);
      unlisten?.();
    };
  }, [activeDatasetId, isActiveTab, isGalleryView, handleImportPaths, handleImportCollectionPaths]);

  const handleSaveItemCaption = useCallback(
    async (itemId: string, caption: string) => {
      if (!activeDatasetId) return;
      try {
        const updated = await api.updateItem(activeDatasetId, itemId, {
          caption,
          clear_crop: false,
        });
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
        setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
        void Promise.all([
          api.getDatasetTags(activeDatasetId, tagMode).then(setTags),
          api.getDatasetAnalytics(activeDatasetId).then(setAnalytics),
          loadDatasets(),
        ]).catch(() => {});
        toast.success("Caption saved");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to save caption");
      }
    },
    [activeDatasetId, loadDatasets, tagMode],
  );

  const handleToggleExclude = async (item: DatasetItem) => {
    if (!activeDatasetId) return;
    try {
      const nextStatus =
        item.status === "excluded" ? (item.caption ? "tagged" : "ready") : "excluded";
      const updated = await api.updateItem(activeDatasetId, item.id, {
        status: nextStatus,
        clear_crop: false,
      });
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
      void Promise.all([
        loadDatasets(),
        api.getDatasetTags(activeDatasetId, tagMode).then(setTags),
        api.getDatasetBuckets(activeDatasetId).then(setBuckets),
        api.getDatasetAnalytics(activeDatasetId).then(setAnalytics),
      ]).catch(() => {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update image status");
    }
  };

  const handleSaveCrop = async (itemId: string, crop: CropBox | null) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.updateItem(
        activeDatasetId,
        itemId,
        crop ? { crop, clear_crop: false } : { clear_crop: true },
      );
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
      void Promise.all([
        api.getDatasetBuckets(activeDatasetId).then(setBuckets),
        api.getDatasetAnalytics(activeDatasetId).then(setAnalytics),
      ]).catch(() => {});
      toast.success(crop ? "Crop frame saved" : "Crop cleared");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save crop frame");
    }
  };

  const handleTransformImage = async (itemId: string, req: ImageTransformRequest) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.transformItem(activeDatasetId, itemId, req);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
      setImageRevisions((prev) => ({ ...prev, [itemId]: (prev[itemId] ?? 0) + 1 }));
      const dist = await api.getDatasetBuckets(activeDatasetId);
      setBuckets(dist);
      const labelMap: Record<ImageTransformRequest["operation"], string> = {
        rotate_cw: "Rotated 90° clockwise",
        rotate_ccw: "Rotated 90° counter-clockwise",
        flip_horizontal: "Flipped horizontally",
        flip_vertical: "Flipped vertically",
        apply_crop: "Image cropped permanently (original backed up)",
        revert_original: "Reverted to original image",
      };
      toast.success(labelMap[req.operation]);
      void api.getDatasetAnalytics(activeDatasetId).then(setAnalytics);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Image transform failed");
    }
  };

  const handleBatchTrigger = async (
    action: "prepend" | "append" | "remove",
    triggerWord: string,
    separator: string,
  ) => {
    if (!activeDatasetId || !triggerWord.trim()) return;
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    try {
      const res = await api.batchTriggerWord(activeDatasetId, {
        action,
        trigger_word: triggerWord.trim(),
        separator,
        item_ids: targetIds,
      });
      await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
      toast.success(`Updated ${res.updated_count} caption(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update trigger word");
    }
  };

  const handleBatchReplace = async (
    find: string,
    replace: string,
    opts: { caseSensitive: boolean; useRegex: boolean; dryRun?: boolean },
  ) => {
    if (!activeDatasetId || !find) return undefined;
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    try {
      const res = await api.batchFindReplace(activeDatasetId, {
        find,
        replace,
        case_sensitive: opts.caseSensitive,
        use_regex: opts.useRegex,
        dry_run: opts.dryRun ?? false,
        item_ids: targetIds,
      });
      if (!opts.dryRun) {
        await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
        toast.success(`Replaced text in ${res.updated_count} caption(s)`);
      }
      return {
        matched_count: res.matched_count ?? res.updated_count,
        preview_samples: res.preview_samples ?? [],
      };
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Find & replace failed");
      return undefined;
    }
  };

  const handleBatchClean = async (opts: {
    useDefaultBlacklist: boolean;
    customPhrases: string[];
    deduplicateTags: boolean;
    dryRun?: boolean;
  }) => {
    if (!activeDatasetId) return undefined;
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    try {
      const res = await api.batchCleanCaptions(activeDatasetId, {
        use_default_blacklist: opts.useDefaultBlacklist,
        custom_phrases: opts.customPhrases,
        deduplicate_tags: opts.deduplicateTags,
        normalize_whitespace: true,
        dry_run: opts.dryRun ?? false,
        item_ids: targetIds,
      });
      if (!opts.dryRun) {
        await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
        toast.success(`Cleaned ${res.updated_count} caption(s)`);
      }
      return {
        matched_count: res.matched_count ?? res.updated_count,
        preview_samples: res.preview_samples ?? [],
      };
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Caption cleanup failed");
      return undefined;
    }
  };

  const handleUndoBatch = async () => {
    if (!activeDatasetId) return;
    try {
      const res = await api.undoBatchCaptions(activeDatasetId);
      await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
      toast.success(`Reverted ${res.updated_count} caption(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to undo batch edit");
    }
  };

  const handleRescanQuality = async () => {
    if (!activeDatasetId) return;
    try {
      const res = await api.analyzeDatasetQuality(activeDatasetId, true);
      await loadDatasetContents(activeDatasetId);
      toast.success(`Analyzed ${res.analyzed_count} image(s) for sharpness & duplicates`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Quality scan failed");
    }
  };

  const handleConfirmDeleteItems = async () => {
    if (!activeDatasetId || !deleteItemTargets || deleteItemTargets.length === 0) return;
    const ids = deleteItemTargets;
    const idSet = new Set(ids);
    setDeleteItemTargets(null);
    try {
      const res = await api.deleteItems(activeDatasetId, ids);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (activeItemId && idSet.has(activeItemId)) {
        setActiveItemId(null);
      }
      await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
      toast.success(`Removed ${res.updated_count} image(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove images");
    }
  };

  const handleDeleteSinglePhoto = async (itemId: string) => {
    if (!activeDatasetId) return;
    const idx = items.findIndex((it) => it.id === itemId);
    const nextPhoto = items[idx + 1] ?? items[idx - 1] ?? null;
    try {
      await api.deleteItems(activeDatasetId, [itemId]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
      if (activeItemId === itemId) setActiveItemId(null);
      await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
      toast.success("Removed image from dataset");
      if (nextPhoto) {
        onNavigateRoute(
          {
            tab: "datasets",
            datasetId: activeDatasetId,
            itemId: nextPhoto.id,
            view: "gallery",
          },
          { replace: true },
        );
      } else {
        onNavigateRoute(
          { tab: "datasets", datasetId: activeDatasetId, itemId: null, view: "gallery" },
          { replace: true },
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove image");
    }
  };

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
      setImageRevisions((prev) => ({
        ...prev,
        [updated.id]: (prev[updated.id] ?? 0) + 1,
      }));
    },
    [activeDatasetId, applyLiveItemUpdate],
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
      onDragEnter={(e) => {
        if (isTauriRuntime()) return;
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        void extractDroppedFiles(e.dataTransfer).then((entries) => {
          if (entries.length > 0) {
            if (activeDatasetId) {
              void handleUploadEntries(entries);
            } else {
              void handleImportCollectionEntries(entries);
            }
          }
        });
      }}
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
