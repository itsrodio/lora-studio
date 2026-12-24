import type { RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InspectorTab } from "@/features/dataset/DatasetInspector";
import {
  api,
  type BatchUndoStatus,
  type BucketDistributionResponse,
  type DatasetAnalyticsResponse,
  type DatasetItem,
  type DatasetSummary,
  type TagFrequency,
  type TagFrequencyMode,
} from "@/lib/api";
import { PROJECT_SUMMARY_CHANGED_EVENT } from "@/lib/jobs-events";
import type { DatasetViewMode, StudioRoute } from "@/lib/router";
import { UI_STORAGE_KEYS, writeStoredString } from "@/lib/ui-state";

interface UseDatasetDataParams {
  routeDatasetId: string | null;
  routeItemId: string | null;
  viewMode: DatasetViewMode;
  inspectorTab: InspectorTab;
  isActiveTab: boolean;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onPruneSelectionRef: RefObject<((validIds: Set<string>) => void) | null>;
}

/**
 * Manage dataset list, filtered items, deep-linked item fetch, metadata, filters, and storage sync.
 */
export function useDatasetData({
  routeDatasetId,
  routeItemId,
  viewMode,
  inspectorTab,
  isActiveTab,
  onNavigateRoute,
  onPruneSelectionRef,
}: UseDatasetDataParams) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);

  const [items, setItems] = useState<DatasetItem[]>([]);
  const [allItems, setAllItems] = useState<DatasetItem[]>([]);
  const [loadedDatasetId, setLoadedDatasetId] = useState<string | null>(null);
  const [loadedAllItemsDatasetId, setLoadedAllItemsDatasetId] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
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

  const [prevRouteDatasetId, setPrevRouteDatasetId] = useState<string | null>(routeDatasetId);
  if (routeDatasetId !== prevRouteDatasetId) {
    setPrevRouteDatasetId(routeDatasetId);
    setItems([]);
    setAllItems([]);
    setDirectItem(null);
    setTags([]);
    setBuckets(null);
    setAnalytics(null);
    setUndoStatus({ can_undo: false, label: "", affected_count: 0 });
    setLoadedDatasetId(null);
    setLoadedAllItemsDatasetId(null);
    setLoadingItems(Boolean(routeDatasetId));
    setSearch("");
    setDebouncedSearch("");
    setActiveTagFilter(null);
    setQualityFilter("all");
    setSortBy("default");
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === routeDatasetId) ?? null,
    [datasets, routeDatasetId],
  );

  const itemsById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const allItemsById = useMemo(() => new Map(allItems.map((it) => [it.id, it])), [allItems]);
  const itemsByIdRef = useRef<Map<string, DatasetItem>>(new Map());
  useEffect(() => {
    itemsByIdRef.current = itemsById;
  }, [itemsById]);

  const lastLiveDatasetSyncRef = useRef(0);
  const wasActiveTabRef = useRef(isActiveTab);

  const detailItem = useMemo(() => {
    if (!routeItemId) return null;
    return (
      itemsById.get(routeItemId) ??
      allItemsById.get(routeItemId) ??
      (directItem?.id === routeItemId ? directItem : null)
    );
  }, [routeItemId, itemsById, allItemsById, directItem]);

  const bumpImageRevision = useCallback((itemId: string) => {
    setImageRevisions((prev) => ({ ...prev, [itemId]: (prev[itemId] ?? 0) + 1 }));
  }, []);

  const replaceUpdatedItem = useCallback((updated: DatasetItem) => {
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setAllItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setDirectItem((prev) => (prev?.id === updated.id ? updated : prev));
  }, []);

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
      onNavigateRoute({ view: "projects" }, { replace: true });
    }
  }, [isActiveTab, datasetsLoaded, datasets, routeDatasetId, onNavigateRoute]);

  const itemsReqIdRef = useRef(0);
  const metaReqIdRef = useRef(0);
  const queryRef = useRef({
    debouncedSearch,
    activeTagFilter,
    qualityFilter,
    sortBy,
    tagMode,
    loadedAllItemsDatasetId,
  });
  useEffect(() => {
    queryRef.current = {
      debouncedSearch,
      activeTagFilter,
      qualityFilter,
      sortBy,
      tagMode,
      loadedAllItemsDatasetId,
    };
  });

  const loadDatasetItems = useCallback(
    async (datasetId: string) => {
      const reqId = ++itemsReqIdRef.current;
      const {
        debouncedSearch: qSearch,
        activeTagFilter: qTag,
        qualityFilter: qQuality,
        sortBy: qSort,
        loadedAllItemsDatasetId: cachedAllId,
      } = queryRef.current;
      const hasFilters = Boolean(qSearch.trim() || qTag || qQuality !== "all");
      if (cachedAllId !== datasetId) {
        setLoadingItems(true);
      }
      try {
        const itemList = await api.listItems(datasetId, {
          search: qSearch.trim() || undefined,
          tag: qTag ?? undefined,
          quality_filter: qQuality !== "all" ? qQuality : undefined,
          sort_by: qSort !== "default" ? qSort : undefined,
        });
        if (reqId !== itemsReqIdRef.current) return;
        setItems(itemList);
        if (!hasFilters) {
          setAllItems(itemList);
          setLoadedAllItemsDatasetId(datasetId);
          onPruneSelectionRef.current?.(new Set(itemList.map((it) => it.id)));
        } else if (cachedAllId !== datasetId) {
          const unfiltered = await api.listItems(datasetId);
          if (reqId !== itemsReqIdRef.current) return;
          setAllItems(unfiltered);
          setLoadedAllItemsDatasetId(datasetId);
        }
        setLoadedDatasetId(datasetId);
      } catch {
        // ignore transient error
      } finally {
        if (reqId === itemsReqIdRef.current) {
          setLoadingItems(false);
        }
      }
    },
    [onPruneSelectionRef],
  );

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
      const {
        debouncedSearch: qSearch,
        activeTagFilter: qTag,
        qualityFilter: qQuality,
      } = queryRef.current;
      const hasFilters = Boolean(qSearch.trim() || qTag || qQuality !== "all");
      await Promise.all([
        loadDatasetItems(datasetId),
        loadDatasetMeta(datasetId, queryRef.current.tagMode),
        hasFilters
          ? api
              .listItems(datasetId)
              .then((unfiltered) => {
                if (queryRef.current.loadedAllItemsDatasetId === datasetId) {
                  setAllItems(unfiltered);
                }
              })
              .catch(() => {})
          : Promise.resolve(),
      ]);
    },
    [loadDatasetItems, loadDatasetMeta],
  );

  // Fetch deep-linked photo directly if it isn't in the current items list yet
  useEffect(() => {
    if (!routeDatasetId || !routeItemId || itemsById.has(routeItemId)) {
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setLoadingDirectItem(true);
    });
    void api
      .getItem(routeDatasetId, routeItemId)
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
  }, [routeDatasetId, routeItemId, itemsById]);

  useEffect(() => {
    if (!isActiveTab) return;
    if (routeItemId && activeDataset && detailItem) {
      document.title = `${detailItem.filename} — ${activeDataset.name} — LoRA Studio`;
    } else if (activeDataset && viewMode === "buckets") {
      document.title = `${activeDataset.name} · Health — LoRA Studio`;
    } else if (activeDataset) {
      document.title = `${activeDataset.name} — LoRA Studio`;
    } else {
      document.title = "Dataset Studio — LoRA Studio";
    }
  }, [isActiveTab, routeItemId, activeDataset, detailItem, viewMode]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetId, routeDatasetId);
  }, [routeDatasetId]);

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

  useEffect(() => {
    const handleProjectSummaryChanged = () => {
      void loadDatasets();
    };
    window.addEventListener(PROJECT_SUMMARY_CHANGED_EVENT, handleProjectSummaryChanged);
    return () => {
      window.removeEventListener(PROJECT_SUMMARY_CHANGED_EVENT, handleProjectSummaryChanged);
    };
  }, [loadDatasets]);

  useEffect(() => {
    const wasActive = wasActiveTabRef.current;
    wasActiveTabRef.current = isActiveTab;
    if (!isActiveTab || wasActive) return;
    void loadDatasets();
  }, [isActiveTab, loadDatasets]);

  useEffect(() => {
    if (!routeDatasetId) return;
    const id = window.setTimeout(() => {
      void loadDatasetMeta(routeDatasetId, tagMode);
    }, 0);
    return () => window.clearTimeout(id);
  }, [routeDatasetId, tagMode, loadDatasetMeta]);

  useEffect(() => {
    if (!routeDatasetId) return;
    const id = window.setTimeout(() => {
      void loadDatasetItems(routeDatasetId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [routeDatasetId, debouncedSearch, activeTagFilter, qualityFilter, sortBy, loadDatasetItems]);

  const applyLiveItemUpdate = useCallback(
    (datasetId: string, updated: DatasetItem) => {
      const existing = itemsByIdRef.current.get(updated.id);
      const isTagged = updated.caption.trim() !== "" && updated.status !== "excluded";

      // Update ref synchronously so duplicate SSE events from modal + background stream don't double-count
      const nextMap = new Map(itemsByIdRef.current);
      nextMap.set(updated.id, updated);
      itemsByIdRef.current = nextMap;

      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setAllItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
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

  const resetFilters = useCallback((clearSearch = false) => {
    setActiveTagFilter(null);
    setQualityFilter("all");
    setSortBy("default");
    if (clearSearch) setSearch("");
  }, []);

  const clearDatasetContents = useCallback(() => {
    setItems([]);
    setAllItems([]);
    setDirectItem(null);
    setTags([]);
    setBuckets(null);
    setAnalytics(null);
    setUndoStatus({ can_undo: false, label: "", affected_count: 0 });
    setLoadedDatasetId(null);
    setLoadedAllItemsDatasetId(null);
    setLoadingItems(false);
  }, []);

  return {
    datasets,
    datasetsLoaded,
    activeDataset,
    items,
    allItems,
    itemsById,
    allItemsById,
    loadedDatasetId,
    loadingItems,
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
  };
}
