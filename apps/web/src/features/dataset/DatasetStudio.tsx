import {
  BarChart3,
  CheckSquare,
  ChevronDown,
  Crop,
  Eye,
  EyeOff,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Grid2X2,
  Maximize2,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AutotagModal } from "@/features/dataset/AutotagModal";
import { BucketVisualizer } from "@/features/dataset/BucketVisualizer";
import { CropperModal } from "@/features/dataset/CropperModal";
import { PhotoDetailView } from "@/features/dataset/PhotoDetailView";
import { VirtualGallery } from "@/features/dataset/VirtualGallery";
import {
  type AutotagJobStatus,
  api,
  type BucketDistributionResponse,
  type CropBox,
  type DatasetItem,
  type DatasetSummary,
  type ImageTransformRequest,
  type ImportResult,
  resolveApiUrl,
  type TagFrequency,
} from "@/lib/api";
import {
  ACCEPTED_MEDIA_TYPES,
  extractDroppedFiles,
  fromFileList,
  isTauriRuntime,
  type UploadFileEntry,
} from "@/lib/file-drop";
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import {
  readStoredEnum,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredString,
} from "@/lib/ui-state";

interface DatasetStudioProps {
  routeDatasetId: string | null;
  routeItemId: string | null;
  routeViewMode: DatasetViewMode;
  isActiveTab: boolean;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onTrainDataset: (datasetId: string) => void;
  onOpenSettings?: () => void;
}

const RESOLUTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "512", label: "512px" },
  { value: "768", label: "768px" },
  { value: "1024", label: "1024px (SDXL / Flux)" },
];

export function DatasetStudio({
  routeDatasetId,
  routeItemId,
  routeViewMode,
  isActiveTab,
  onNavigateRoute,
  onTrainDataset,
  onOpenSettings,
}: DatasetStudioProps) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);
  const [fallbackDatasetId, setFallbackDatasetId] = useState<string | null>(() =>
    readStoredString(UI_STORAGE_KEYS.datasetId),
  );
  const activeDatasetId = routeDatasetId ?? fallbackDatasetId;
  const viewMode: DatasetViewMode = routeViewMode;

  const [items, setItems] = useState<DatasetItem[]>([]);
  const [directItem, setDirectItem] = useState<DatasetItem | null>(null);
  const [loadingDirectItem, setLoadingDirectItem] = useState(false);
  const [tags, setTags] = useState<TagFrequency[]>([]);
  const [buckets, setBuckets] = useState<BucketDistributionResponse | null>(null);
  const [imageRevisions, setImageRevisions] = useState<Record<string, number>>({});

  const [search, setSearch] = useState("");
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"item" | "batch" | "tags">(() =>
    readStoredEnum(UI_STORAGE_KEYS.datasetInspectorTab, ["item", "batch", "tags"] as const, "item"),
  );

  // Responsive sidebar visibility
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [inspectorOpenDesktop, setInspectorOpenDesktop] = useState(true);
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false);

  const [activeItemId, setActiveItemId] = useState<string | null>(() =>
    readStoredString(UI_STORAGE_KEYS.datasetItemId),
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    const initial = readStoredString(UI_STORAGE_KEYS.datasetItemId);
    return initial ? new Set([initial]) : new Set();
  });
  const lastClickedRef = useRef<string | null>(null);

  // Caption draft for active item in sidebar inspector
  const [captionDraft, setCaptionDraft] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);

  // Batch controls
  const [batchTrigger, setBatchTrigger] = useState("");
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTrigger, setNewTrigger] = useState("");
  const [newRes, setNewRes] = useState(1024);

  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const [cropperItem, setCropperItem] = useState<DatasetItem | null>(null);
  const [autotagOpen, setAutotagOpen] = useState(false);
  const [autotagOverrideIds, setAutotagOverrideIds] = useState<string[] | null>(null);
  const [autotagStatus, setAutotagStatus] = useState<AutotagJobStatus | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? null,
    [datasets, activeDatasetId],
  );

  const itemsById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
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
      setFallbackDatasetId((prev) => {
        if (prev && list.some((d) => d.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch {
      // handled by global connection status
    }
  }, []);

  // Synchronize URL with available datasets when on the Datasets tab
  useEffect(() => {
    if (!isActiveTab || !datasetsLoaded) return;
    if (datasets.length === 0) {
      if (routeDatasetId !== null || routeItemId !== null) {
        onNavigateRoute(
          { tab: "datasets", datasetId: null, itemId: null, view: "gallery" },
          { replace: true },
        );
      }
      return;
    }

    const routeValid = routeDatasetId !== null && datasets.some((d) => d.id === routeDatasetId);
    if (!routeValid) {
      const stored = readStoredString(UI_STORAGE_KEYS.datasetId);
      const nextId = stored && datasets.some((d) => d.id === stored) ? stored : datasets[0].id;
      onNavigateRoute(
        { tab: "datasets", datasetId: nextId, itemId: null, view: routeViewMode },
        { replace: true },
      );
    }
  }, [
    isActiveTab,
    datasetsLoaded,
    datasets,
    routeDatasetId,
    routeItemId,
    routeViewMode,
    onNavigateRoute,
  ]);

  // Keep fallbackDatasetId aligned with routeDatasetId
  useEffect(() => {
    if (routeDatasetId) {
      setFallbackDatasetId(routeDatasetId);
    }
  }, [routeDatasetId]);

  const loadDatasetContents = useCallback(
    async (datasetId: string) => {
      try {
        const [itemList, tagList, bucketDist] = await Promise.all([
          api.listItems(datasetId, {
            search: search.trim() || undefined,
            tag: activeTagFilter ?? undefined,
          }),
          api.getDatasetTags(datasetId),
          api.getDatasetBuckets(datasetId),
        ]);
        setItems(itemList);
        setTags(tagList);
        setBuckets(bucketDist);
        if (!search.trim() && !activeTagFilter) {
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
    },
    [search, activeTagFilter],
  );

  // Fetch deep-linked photo directly if it isn't in the current items list yet
  useEffect(() => {
    if (!activeDatasetId || !routeItemId) {
      setDirectItem(null);
      setLoadingDirectItem(false);
      return;
    }
    if (itemsById.has(routeItemId)) {
      setDirectItem(itemsById.get(routeItemId) ?? null);
      setLoadingDirectItem(false);
      return;
    }
    let cancelled = false;
    setLoadingDirectItem(true);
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
    void loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (!activeDatasetId) {
      setItems([]);
      setTags([]);
      setBuckets(null);
      setAutotagStatus(null);
      return;
    }
    void loadDatasetContents(activeDatasetId);
  }, [activeDatasetId, loadDatasetContents]);

  // Keep live background auto-tag status synchronized even when modal is closed or after refresh
  useEffect(() => {
    if (!activeDatasetId) return;
    let active = true;
    let es: EventSource | null = null;

    const attachIfRunning = (st: AutotagJobStatus) => {
      if (!active) return;
      setAutotagStatus(st.status === "idle" ? null : st);
      if (st.status !== "running" || es) return;

      es = new EventSource(resolveApiUrl(`/api/datasets/${activeDatasetId}/autotag/stream`));
      es.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as {
            type: string;
            status?: AutotagJobStatus;
            item?: DatasetItem | null;
          };
          if (parsed.status) {
            setAutotagStatus(parsed.status);
          }
          if (parsed.type === "item" && parsed.item) {
            const updated = parsed.item;
            setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
            setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
          }
          if (
            parsed.type === "done" ||
            parsed.type === "error" ||
            parsed.status?.status === "completed" ||
            parsed.status?.status === "cancelled" ||
            parsed.status?.status === "failed"
          ) {
            es?.close();
            es = null;
            void loadDatasets();
            void loadDatasetContents(activeDatasetId);
          }
        } catch {
          // ignore keepalive
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
      };
    };

    void api
      .getAutotagStatus(activeDatasetId)
      .then(attachIfRunning)
      .catch(() => {});

    const timer = window.setInterval(() => {
      if (!es) {
        void api
          .getAutotagStatus(activeDatasetId)
          .then(attachIfRunning)
          .catch(() => {});
      }
    }, 3000);

    return () => {
      active = false;
      es?.close();
      window.clearInterval(timer);
    };
  }, [activeDatasetId, loadDatasets, loadDatasetContents]);

  useEffect(() => {
    if (activeDataset) {
      setBatchTrigger(activeDataset.trigger_word);
    }
  }, [activeDataset]);

  useEffect(() => {
    setCaptionDraft(activeItem?.caption ?? "");
  }, [activeItem?.id, activeItem?.caption]);

  const navigateToDataset = useCallback(
    (datasetId: string, nextView: DatasetViewMode = "gallery") => {
      setSelectedIds(new Set());
      setActiveItemId(null);
      setActiveTagFilter(null);
      onNavigateRoute({ tab: "datasets", datasetId, itemId: null, view: nextView });
    },
    [onNavigateRoute],
  );

  const navigateToPhoto = useCallback(
    (itemId: string) => {
      if (!activeDatasetId) return;
      setActiveItemId(itemId);
      setSelectedIds(new Set([itemId]));
      onNavigateRoute({
        tab: "datasets",
        datasetId: activeDatasetId,
        itemId,
        view: "gallery",
      });
    },
    [activeDatasetId, onNavigateRoute],
  );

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

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = await api.createDataset({
      name: newName.trim(),
      description: "",
      trigger_word: newTrigger.trim(),
      target_resolution: newRes,
    });
    setNewName("");
    setNewTrigger("");
    setCreateOpen(false);
    await loadDatasets();
    navigateToDataset(created.id);
    toast.success(`Created dataset "${created.name}"`);
  };

  const handleDeleteDataset = async (id: string) => {
    await api.deleteDataset(id);
    setSelectedIds(new Set());
    setActiveItemId(null);
    const remaining = datasets.filter((d) => d.id !== id);
    await loadDatasets();
    if (activeDatasetId === id) {
      onNavigateRoute(
        {
          tab: "datasets",
          datasetId: remaining[0]?.id ?? null,
          itemId: null,
          view: "gallery",
        },
        { replace: true },
      );
    }
    toast.success("Dataset deleted");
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

  // Native Tauri OS drag-and-drop (handles files, folders, and archives directly from disk)
  useEffect(() => {
    if (!activeDatasetId || !isTauriRuntime()) return;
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
              void handleImportPaths(event.payload.paths);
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
  }, [activeDatasetId, handleImportPaths]);

  const handleSaveItemCaption = useCallback(
    async (itemId: string, caption: string) => {
      if (!activeDatasetId) return;
      const updated = await api.updateItem(activeDatasetId, itemId, {
        caption,
        clear_crop: false,
      });
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
      const nextTags = await api.getDatasetTags(activeDatasetId);
      setTags(nextTags);
      void loadDatasets();
      toast.success("Caption saved");
    },
    [activeDatasetId, loadDatasets],
  );

  const handleSaveSidebarCaption = async () => {
    if (!activeItem) return;
    setSavingCaption(true);
    try {
      await handleSaveItemCaption(activeItem.id, captionDraft);
    } finally {
      setSavingCaption(false);
    }
  };

  const handleToggleExclude = async (item: DatasetItem) => {
    if (!activeDatasetId) return;
    const nextStatus =
      item.status === "excluded" ? (item.caption ? "tagged" : "ready") : "excluded";
    const updated = await api.updateItem(activeDatasetId, item.id, {
      status: nextStatus,
      clear_crop: false,
    });
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
    void Promise.all([loadDatasets(), api.getDatasetBuckets(activeDatasetId).then(setBuckets)]);
  };

  const handleSaveCrop = async (itemId: string, crop: CropBox | null) => {
    if (!activeDatasetId) return;
    const updated = await api.updateItem(
      activeDatasetId,
      itemId,
      crop ? { crop, clear_crop: false } : { clear_crop: true },
    );
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
    const dist = await api.getDatasetBuckets(activeDatasetId);
    setBuckets(dist);
    toast.success(crop ? "Crop frame saved" : "Crop cleared");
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
        apply_crop: "Image cropped permanently",
      };
      toast.success(labelMap[req.operation]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Image transform failed");
    }
  };

  const handleBatchTrigger = async (action: "prepend" | "append" | "remove") => {
    if (!activeDatasetId || !batchTrigger.trim()) return;
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    const res = await api.batchTriggerWord(activeDatasetId, {
      action,
      trigger_word: batchTrigger.trim(),
      separator: ", ",
      item_ids: targetIds,
    });
    await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
    toast.success(`Updated ${res.updated_count} caption(s)`);
  };

  const handleBatchReplace = async () => {
    if (!activeDatasetId || !findText) return;
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    const res = await api.batchFindReplace(activeDatasetId, {
      find: findText,
      replace: replaceText,
      case_sensitive: caseSensitive,
      item_ids: targetIds,
    });
    await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
    toast.success(`Replaced text in ${res.updated_count} caption(s)`);
  };

  const handleDeleteSelected = async () => {
    if (!activeDatasetId || selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const res = await api.deleteItems(activeDatasetId, ids);
    setSelectedIds(new Set());
    if (activeItemId && selectedIds.has(activeItemId)) {
      setActiveItemId(null);
    }
    await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
    toast.success(`Removed ${res.updated_count} image(s)`);
  };

  const handleDeleteSinglePhoto = async (itemId: string) => {
    if (!activeDatasetId) return;
    const idx = items.findIndex((it) => it.id === itemId);
    const nextPhoto = items[idx + 1] ?? items[idx - 1] ?? null;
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
  };

  // Shared Inspector Panel Content (rendered inline on xl+ or in slide-over drawer on <xl)
  const inspectorContent = activeDataset ? (
    <Tabs
      value={inspectorTab}
      onValueChange={(v) => setInspectorTab(v as "item" | "batch" | "tags")}
      className="flex min-h-0 flex-1 flex-col gap-0"
    >
      <div className="flex items-center border-b border-border">
        <TabsList
          variant="line"
          className="grid h-auto flex-1 grid-cols-3 rounded-none border-0 p-0"
        >
          <TabsTrigger value="item" className="rounded-none py-2.5 text-xs">
            Inspector
          </TabsTrigger>
          <TabsTrigger value="batch" className="rounded-none py-2.5 text-xs">
            Batch Edit
          </TabsTrigger>
          <TabsTrigger value="tags" className="rounded-none py-2.5 text-xs">
            Tags ({tags.length})
          </TabsTrigger>
        </TabsList>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Close inspector"
          onClick={() => setInspectorDrawerOpen(false)}
          className="mr-1.5 xl:hidden"
        >
          <X className="size-3.5" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-gutter:stable]">
        <TabsContent value="item">
          {!activeItem ? (
            <p className="text-xs text-muted-foreground">
              Click an image to inspect it, or double-click any photo to open the full photo editor
              with crop, rotate, flip, and tag tools. Hold Ctrl/Shift for multi-selection.
            </p>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => navigateToPhoto(activeItem.id)}
                className="group relative block w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-muted"
              >
                <img
                  src={`${resolveApiUrl(activeItem.thumb_url)}${
                    (imageRevisions[activeItem.id] ?? 0) > 0
                      ? `?v=${imageRevisions[activeItem.id]}`
                      : ""
                  }`}
                  alt={activeItem.filename}
                  className="max-h-48 w-full object-contain transition group-hover:scale-[1.02]"
                />
                <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition group-hover:opacity-100">
                  <Maximize2 className="size-3" />
                  Open Editor
                </span>
              </button>

              <div className="space-y-1 text-xs">
                <div className="truncate font-semibold" title={activeItem.filename}>
                  {activeItem.filename}
                </div>
                <div className="text-muted-foreground">
                  {activeItem.width}×{activeItem.height} · Bucket {activeItem.bucket_label}
                </div>
                <div className="text-muted-foreground">
                  Estimated crop loss:{" "}
                  <span
                    className={
                      activeItem.crop_loss_pct >= 15
                        ? "font-medium text-amber-500 dark:text-amber-400"
                        : "text-foreground"
                    }
                  >
                    {activeItem.crop_loss_pct}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="col-span-2"
                  onClick={() => navigateToPhoto(activeItem.id)}
                >
                  <Maximize2 className="size-3" />
                  Open Photo Editor
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setCropperItem(activeItem)}
                >
                  <Crop className="size-3" />
                  {activeItem.crop ? "Edit Crop" : "Crop Frame"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void handleToggleExclude(activeItem)}
                >
                  {activeItem.status === "excluded" ? (
                    <>
                      <Eye className="size-3" /> Include
                    </>
                  ) : (
                    <>
                      <EyeOff className="size-3" /> Exclude
                    </>
                  )}
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="item-caption" className="text-xs">
                  Caption / Tags
                </Label>
                <Textarea
                  id="item-caption"
                  rows={6}
                  value={captionDraft}
                  onChange={(e) => setCaptionDraft(e.target.value)}
                  placeholder="ohwx person, studio portrait, natural light..."
                  className="text-xs leading-relaxed"
                />
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  onClick={() => void handleSaveSidebarCaption()}
                  disabled={savingCaption || captionDraft === activeItem.caption}
                >
                  {savingCaption ? "Saving..." : "Save Caption"}
                </Button>
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="batch" className="space-y-5">
          <Card size="sm" className="bg-background/50">
            <CardContent className="text-xs text-muted-foreground">
              Scope:{" "}
              <span className="font-medium text-foreground">
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected image(s)`
                  : `All ${items.length} image(s) in dataset`}
              </span>
            </CardContent>
          </Card>

          {/* Trigger Word Batch */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Trigger Word Operations
            </h3>
            <Input
              type="text"
              value={batchTrigger}
              onChange={(e) => setBatchTrigger(e.target.value)}
              placeholder="e.g. ohwx woman"
              className="h-8 text-xs"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void handleBatchTrigger("prepend")}
              >
                Prepend
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void handleBatchTrigger("append")}
              >
                Append
              </Button>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                onClick={() => void handleBatchTrigger("remove")}
              >
                Remove
              </Button>
            </div>
          </div>

          <Separator />

          {/* Find & Replace */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Find &amp; Replace
            </h3>
            <Input
              type="text"
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder="Find text or tag..."
              className="h-8 text-xs"
            />
            <Input
              type="text"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="Replace with (leave empty to strip)"
              className="h-8 text-xs"
            />
            <Label
              htmlFor="batch-case-sensitive"
              className="cursor-pointer text-xs font-normal text-muted-foreground"
            >
              <Checkbox
                id="batch-case-sensitive"
                checked={caseSensitive}
                onCheckedChange={(checked) => setCaseSensitive(checked === true)}
              />
              Case sensitive
            </Label>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="w-full"
              disabled={!findText}
              onClick={() => void handleBatchReplace()}
            >
              Apply Find &amp; Replace
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="tags" className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Frequency dictionary across active captions. Click any tag to filter the gallery.
          </p>
          {tags.length === 0 ? (
            <Empty className="p-4">
              <EmptyHeader>
                <EmptyDescription className="text-xs italic">No tags indexed yet.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {tags.map((entry) => {
                const active = activeTagFilter === entry.tag;
                return (
                  <Badge
                    key={entry.tag}
                    variant={active ? "default" : "outline"}
                    render={
                      <button
                        type="button"
                        onClick={() => setActiveTagFilter(active ? null : entry.tag)}
                      />
                    }
                    className={`h-6 cursor-pointer gap-1.5 px-2.5 text-xs ${
                      active
                        ? "border-sky-500 bg-sky-500/20 text-sky-600 dark:text-sky-300"
                        : "hover:bg-muted"
                    }`}
                  >
                    <Tag className="size-3 opacity-60" />
                    <span className="max-w-36 truncate">{entry.tag}</span>
                    <span className="tabular-nums text-[10px] opacity-70">{entry.count}</span>
                  </Badge>
                );
              })}
            </div>
          )}
        </TabsContent>
      </div>
    </Tabs>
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
          <PhotoDetailView
            dataset={activeDataset}
            item={detailItem}
            items={items}
            datasetTags={tags}
            imageRevision={imageRevisions[detailItem.id] ?? 0}
            onBack={() =>
              onNavigateRoute({
                tab: "datasets",
                datasetId: activeDataset.id,
                itemId: null,
                view: "gallery",
              })
            }
            onSelectPhoto={navigateToPhoto}
            onSaveCaption={handleSaveItemCaption}
            onSaveCrop={handleSaveCrop}
            onTransformImage={handleTransformImage}
            onToggleExclude={handleToggleExclude}
            onDeletePhoto={handleDeleteSinglePhoto}
            onOpenAutotagSingle={(id) => {
              setAutotagOverrideIds([id]);
              setAutotagOpen(true);
            }}
          />
        )}

        <AutotagModal
          key={`${activeDataset.id}-detail`}
          open={autotagOpen}
          datasetId={activeDataset.id}
          defaultTriggerWord={activeDataset.trigger_word}
          selectedIds={autotagOverrideIds ?? [routeItemId]}
          onClose={() => {
            setAutotagOpen(false);
            setAutotagOverrideIds(null);
          }}
          onOpenSettings={onOpenSettings}
          onItemUpdated={(updated) => {
            setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
            setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
          }}
          onCompleted={() => {
            void loadDatasets();
            void loadDatasetContents(activeDataset.id);
          }}
        />
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-row overflow-hidden">
      {/* Left Dataset Selector Sidebar (md+ screens, collapsible) */}
      {leftSidebarOpen && (
        <aside className="hidden min-h-0 w-52 shrink-0 flex-col border-r border-border bg-card/40 md:flex lg:w-60 xl:w-64">
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <h2 className="text-sm font-semibold">Datasets</h2>
            <Button type="button" size="xs" onClick={() => setCreateOpen(true)}>
              <Plus className="size-3.5" />
              New
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
            <div className="space-y-1">
              {datasets.length === 0 ? (
                <Empty className="p-4">
                  <EmptyHeader>
                    <EmptyDescription className="text-xs">
                      Create your first dataset to start curating photos and captions.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                datasets.map((ds) => {
                  const active = ds.id === activeDatasetId;
                  return (
                    <div
                      key={ds.id}
                      onClick={() => navigateToDataset(ds.id)}
                      className={`group flex cursor-pointer items-start justify-between rounded-lg border p-2.5 transition ${
                        active
                          ? "border-primary/50 bg-accent text-accent-foreground"
                          : "border-transparent hover:bg-muted/50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{ds.name}</div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {ds.item_count} img · {ds.tagged_count} tagged · {ds.target_resolution}px
                        </div>
                        {ds.trigger_word && (
                          <Badge variant="secondary" className="mt-1 h-4.5 px-1.5 text-[10px]">
                            {ds.trigger_word}
                          </Badge>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete ${ds.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteDataset(ds.id);
                        }}
                        className="text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Main Gallery / Buckets Area */}
      <section
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        onDragEnter={(e) => {
          if (!activeDatasetId || isTauriRuntime()) return;
          if (!Array.from(e.dataTransfer.types).includes("Files")) return;
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(e) => {
          if (!activeDatasetId || isTauriRuntime()) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!activeDatasetId || isTauriRuntime()) return;
          e.preventDefault();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) {
            setIsDragging(false);
          }
        }}
        onDrop={(e) => {
          if (!activeDatasetId || isTauriRuntime()) return;
          e.preventDefault();
          dragDepthRef.current = 0;
          setIsDragging(false);
          void extractDroppedFiles(e.dataTransfer).then((entries) => {
            if (entries.length > 0) {
              void handleUploadEntries(entries);
            }
          });
        }}
      >
        {activeDataset && isDragging && (
          <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-background/90 p-6 text-center backdrop-blur-sm">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Upload className="size-6" />
            </div>
            <div className="text-sm font-semibold">Drop to import into {activeDataset.name}</div>
            <p className="max-w-sm text-xs text-muted-foreground">
              Photos, folders, or archives (.zip, .tar.gz) · sidecar .txt captions are imported
              automatically
            </p>
          </div>
        )}

        {/* Compact Mobile Dataset Switcher (< md screens) */}
        <div className="flex items-center justify-between gap-2 border-b border-border bg-card/40 px-3 py-2 md:hidden">
          {datasets.length > 0 ? (
            <Select
              value={activeDatasetId ?? ""}
              onValueChange={(next) => {
                if (next) navigateToDataset(next);
              }}
            >
              <SelectTrigger className="h-8 flex-1 text-xs">
                <SelectValue>
                  {activeDataset
                    ? `${activeDataset.name} (${activeDataset.item_count})`
                    : "Select dataset"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {datasets.map((ds) => (
                  <SelectItem key={ds.id} value={ds.id}>
                    {ds.name} ({ds.item_count} img)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-xs font-medium text-muted-foreground">No datasets</span>
          )}
          <Button type="button" size="xs" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" />
            New
          </Button>
        </div>

        {!activeDataset ? (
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
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" />
                Create Dataset
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            {/* Top Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background/80 px-3 py-2 sm:px-4">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={leftSidebarOpen ? "secondary" : "ghost"}
                        aria-label="Toggle datasets sidebar"
                        onClick={() => setLeftSidebarOpen((v) => !v)}
                        className="hidden md:inline-flex"
                      />
                    }
                  >
                    <PanelLeft className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>
                    {leftSidebarOpen ? "Hide datasets sidebar" : "Show datasets sidebar"}
                  </TooltipContent>
                </Tooltip>

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button type="button" size="sm" variant="outline" disabled={importing} />
                    }
                  >
                    {importing ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
                    {importing ? "Importing..." : "Import"}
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
                  onClick={() => {
                    setAutotagOverrideIds(null);
                    setAutotagOpen(true);
                  }}
                >
                  <Sparkles className="size-3.5" />
                  <span className="hidden sm:inline">VLM Auto-Tag</span>
                  <span className="sm:hidden">Auto-Tag</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onTrainDataset(activeDataset.id)}
                  disabled={activeDataset.item_count === 0}
                >
                  Train LoRA →
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter captions..."
                    className="h-7 w-36 pl-8 text-xs sm:w-44"
                  />
                </div>

                {activeTagFilter && (
                  <Badge
                    variant="secondary"
                    render={<button type="button" onClick={() => setActiveTagFilter(null)} />}
                    className="cursor-pointer bg-sky-500/15 text-sky-500 hover:bg-sky-500/25 dark:text-sky-400"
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
                    <span className="hidden sm:inline">Gallery</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="buckets" className="text-xs">
                    <BarChart3 className="size-3.5" />
                    <span className="hidden sm:inline">Buckets</span>
                  </ToggleGroupItem>
                </ToggleGroup>

                {/* Inspector toggle: drawer on <xl, inline sidebar toggle on xl+ */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={inspectorDrawerOpen ? "secondary" : "outline"}
                        aria-label="Open inspector panel"
                        onClick={() => setInspectorDrawerOpen((v) => !v)}
                        className="xl:hidden"
                      />
                    }
                  >
                    <PanelRight className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Toggle Inspector / Batch / Tags</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={inspectorOpenDesktop ? "secondary" : "ghost"}
                        aria-label="Toggle inspector sidebar"
                        onClick={() => setInspectorOpenDesktop((v) => !v)}
                        className="hidden xl:inline-flex"
                      />
                    }
                  >
                    <PanelRight className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>
                    {inspectorOpenDesktop ? "Hide inspector sidebar" : "Show inspector sidebar"}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>

            {/* Sub-bar: selection status */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 py-1 text-xs text-muted-foreground sm:px-4">
              <div className="flex flex-wrap items-center gap-2">
                <span>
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
                    onClick={() => void handleDeleteSelected()}
                    className="h-auto px-1 text-xs text-destructive"
                  >
                    <Trash2 className="size-3" />
                    Remove selected
                  </Button>
                )}
              </div>
              <span className="hidden text-[11px] text-muted-foreground/80 sm:inline">
                Double-click any photo to open editor
              </span>
            </div>

            {/* Persistent Auto-Tagging Live Banner */}
            {autotagStatus && autotagStatus.status === "running" && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Spinner className="size-3.5 shrink-0 text-sky-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-sky-700 dark:text-sky-200">
                        VLM Auto-Tagging ({autotagStatus.model ?? "worker"}):{" "}
                        {autotagStatus.message || "Running..."}
                      </span>
                      <span className="shrink-0 tabular-nums text-sky-600 dark:text-sky-300">
                        {autotagStatus.processed} / {autotagStatus.total} (
                        {autotagStatus.total > 0
                          ? Math.round((autotagStatus.processed / autotagStatus.total) * 100)
                          : 0}
                        %)
                      </span>
                    </div>
                    <Progress
                      value={
                        autotagStatus.total > 0
                          ? Math.round((autotagStatus.processed / autotagStatus.total) * 100)
                          : 5
                      }
                      className="[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-sky-500"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setAutotagOverrideIds(null);
                      setAutotagOpen(true);
                    }}
                  >
                    Details
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    onClick={() => {
                      if (!activeDatasetId) return;
                      void api.stopAutotag(activeDatasetId).then((st) => {
                        setAutotagStatus(st);
                        toast.info("Auto-tagging stopped & VRAM released");
                      });
                    }}
                  >
                    <Square className="size-3" />
                    Stop & Release VRAM
                  </Button>
                </div>
              </div>
            )}

            {/* Main Viewport */}
            <div className="min-h-0 flex-1 overflow-hidden p-3 sm:p-4">
              {viewMode === "gallery" ? (
                <VirtualGallery
                  items={items}
                  selectedIds={selectedIds}
                  activeItemId={activeItemId}
                  imageRevisions={imageRevisions}
                  onSelect={handleSelect}
                  onOpenPhoto={(item) => navigateToPhoto(item.id)}
                  onOpenCropper={setCropperItem}
                  onPickFiles={() => fileInputRef.current?.click()}
                  onPickFolder={() => folderInputRef.current?.click()}
                  importing={importing}
                />
              ) : (
                <div className="h-full overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]">
                  <BucketVisualizer
                    distribution={buckets}
                    itemsById={itemsById}
                    onOpenCropper={setCropperItem}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Right Inspector & Batch Tools (inline on xl+ when open) */}
      {activeDataset && inspectorOpenDesktop && (
        <aside className="hidden min-h-0 w-72 shrink-0 flex-col border-l border-border bg-card/40 xl:flex 2xl:w-80">
          {inspectorContent}
        </aside>
      )}

      {/* Right Inspector Slide-Over Drawer (<xl screens) */}
      {activeDataset && inspectorDrawerOpen && (
        <div className="absolute inset-0 z-30 flex justify-end xl:hidden">
          <div
            className="flex-1 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setInspectorDrawerOpen(false)}
          />
          <aside className="flex h-full min-h-0 w-80 max-w-[90vw] shrink-0 flex-col border-l border-border bg-card shadow-2xl">
            {inspectorContent}
          </aside>
        </div>
      )}

      {/* Create Dataset Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>New Dataset Project</DialogTitle>
            <DialogDescription>
              Create a SQLite-backed dataset for Photo LoRA curation.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateDataset(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-dataset-name" className="text-xs text-muted-foreground">
                Dataset Name
              </Label>
              <Input
                id="new-dataset-name"
                type="text"
                required
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Portrait Style v1"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-dataset-trigger" className="text-xs text-muted-foreground">
                  Trigger Word (optional)
                </Label>
                <Input
                  id="new-dataset-trigger"
                  type="text"
                  value={newTrigger}
                  onChange={(e) => setNewTrigger(e.target.value)}
                  placeholder="e.g. ohwx person"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-dataset-res" className="text-xs text-muted-foreground">
                  Target Base Resolution
                </Label>
                <Select
                  value={String(newRes)}
                  onValueChange={(v) => {
                    if (v) setNewRes(Number(v));
                  }}
                >
                  <SelectTrigger id="new-dataset-res" className="w-full">
                    <SelectValue>
                      {RESOLUTION_OPTIONS.find((o) => o.value === String(newRes))?.label ??
                        `${newRes}px`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {RESOLUTION_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Create Dataset
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cropper Modal */}
      <CropperModal
        key={cropperItem?.id ?? "none"}
        item={cropperItem}
        onClose={() => setCropperItem(null)}
        onSave={handleSaveCrop}
      />

      {/* VLM Auto-Tag Modal */}
      {activeDataset && (
        <AutotagModal
          key={activeDataset.id}
          open={autotagOpen}
          datasetId={activeDataset.id}
          defaultTriggerWord={activeDataset.trigger_word}
          selectedIds={autotagOverrideIds ?? Array.from(selectedIds)}
          onClose={() => {
            setAutotagOpen(false);
            setAutotagOverrideIds(null);
          }}
          onOpenSettings={onOpenSettings}
          onItemUpdated={(updated) => {
            setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
            setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
          }}
          onCompleted={() => {
            void loadDatasets();
            void loadDatasetContents(activeDataset.id);
          }}
        />
      )}
    </div>
  );
}
