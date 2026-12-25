import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { TRANSFORM_SUCCESS_LABELS } from "@/features/dataset/studio/datasetStudioConstants";
import {
  api,
  type BucketDistributionResponse,
  type CropBox,
  type DatasetAnalyticsResponse,
  type DatasetItem,
  type DatasetSummary,
  type DatasetUpdate,
  type ImageTransformRequest,
  type TagFrequency,
  type TagFrequencyMode,
} from "@/lib/api";
import { notifyProjectSummaryChanged } from "@/lib/jobs-events";
import { projectRoute, type StudioRoute } from "@/lib/router";

interface UseDatasetMutationsParams {
  activeDatasetId: string | null;
  items: DatasetItem[];
  selectedIds: Set<string>;
  activeItemId: string | null;
  tagMode: TagFrequencyMode;
  deleteDatasetTarget: DatasetSummary | null;
  deleteItemTargets: string[] | null;
  setDeleteDatasetTarget: (target: DatasetSummary | null) => void;
  setDeleteItemTargets: (targets: string[] | null) => void;
  setSelectedIds: (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
  setActiveItemId: (id: string | null) => void;
  setTags: (tags: TagFrequency[]) => void;
  setBuckets: (buckets: BucketDistributionResponse | null) => void;
  setAnalytics: (analytics: DatasetAnalyticsResponse | null) => void;
  replaceUpdatedItem: (item: DatasetItem) => void;
  bumpImageRevision: (itemId: string) => void;
  clearDatasetContents: () => void;
  loadDatasets: () => Promise<void>;
  loadDatasetContents: (datasetId: string) => Promise<void>;
  navigateToDataset: (datasetId: string) => void;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
}

/**
 * Encapsulate dataset/item CRUD, transforms, caption editing, and batch cleanup API actions.
 */
export function useDatasetMutations({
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
}: UseDatasetMutationsParams) {
  const [pinningIds, setPinningIds] = useState<Set<string>>(() => new Set());
  const pinningIdsRef = useRef<Set<string>>(new Set());

  const handleTogglePinDataset = useCallback(
    async (dataset: DatasetSummary) => {
      if (pinningIdsRef.current.has(dataset.id)) return;
      pinningIdsRef.current.add(dataset.id);
      setPinningIds(new Set(pinningIdsRef.current));
      try {
        const updated = await api.updateDataset(dataset.id, { pinned: !dataset.pinned });
        await loadDatasets();
        notifyProjectSummaryChanged(dataset.id);
        toast.success(updated.pinned ? `Pinned "${updated.name}"` : `Unpinned "${updated.name}"`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to update project pin state");
      } finally {
        pinningIdsRef.current.delete(dataset.id);
        setPinningIds(new Set(pinningIdsRef.current));
      }
    },
    [loadDatasets],
  );

  const handleCreateDataset = async (payload: {
    name: string;
    trigger_word: string;
    target_resolution: number;
    description?: string;
    modality?: "image" | "video";
  }) => {
    try {
      const created = await api.createDataset({
        ...payload,
        description: payload.description ?? "",
        modality: payload.modality ?? "image",
      });
      await loadDatasets();
      navigateToDataset(created.id);
      toast.success(`Created dataset "${created.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create dataset");
      throw err;
    }
  };

  const handleCompleteImportSetup = async (
    datasetId: string,
    payload: DatasetUpdate,
    importedCount: number,
  ) => {
    try {
      const updated = await api.updateDataset(datasetId, payload);
      await loadDatasets();
      navigateToDataset(updated.id);
      toast.success(`Imported "${updated.name}" · ${importedCount} image(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save collection metadata");
      throw err;
    }
  };

  const handleDiscardImportSetup = async (datasetId: string) => {
    try {
      await api.deleteDataset(datasetId);
      await loadDatasets();
      toast.info("Discarded collection import");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to discard collection import");
      throw err;
    }
  };

  const handleUpdateDataset = async (datasetId: string, payload: DatasetUpdate) => {
    try {
      const updated = await api.updateDataset(datasetId, payload);
      await loadDatasets();
      if (datasetId === activeDatasetId) {
        await loadDatasetContents(datasetId);
      }
      toast.success(`Updated dataset "${updated.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update dataset");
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
        clearDatasetContents();
        onNavigateRoute({ view: "projects" }, { replace: true });
      }
      toast.success(`Deleted dataset "${name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete dataset");
    }
  };

  const handleSaveItemCaption = useCallback(
    async (itemId: string, caption: string): Promise<boolean> => {
      if (!activeDatasetId) return false;
      try {
        const updated = await api.updateItem(activeDatasetId, itemId, {
          caption,
          clear_crop: false,
          reset_trim: false,
        });
        replaceUpdatedItem(updated);
        void Promise.all([
          api.getDatasetTags(activeDatasetId, tagMode).then(setTags),
          api.getDatasetAnalytics(activeDatasetId).then(setAnalytics),
          loadDatasets(),
        ]).catch(() => {});
        toast.success("Caption saved");
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to save caption");
        return false;
      }
    },
    [activeDatasetId, loadDatasets, replaceUpdatedItem, setAnalytics, setTags, tagMode],
  );

  const handleToggleExclude = async (item: DatasetItem) => {
    if (!activeDatasetId) return;
    try {
      const nextStatus =
        item.status === "excluded" ? (item.caption ? "tagged" : "ready") : "excluded";
      const updated = await api.updateItem(activeDatasetId, item.id, {
        status: nextStatus,
        clear_crop: false,
        reset_trim: false,
      });
      replaceUpdatedItem(updated);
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

  const handleToggleExcludeItems = async (targetIds: string[]) => {
    if (!activeDatasetId || targetIds.length === 0) return;
    const targets = targetIds
      .map((id) => items.find((it) => it.id === id))
      .filter((it): it is DatasetItem => Boolean(it));
    if (targets.length === 0) return;
    if (targets.length === 1) {
      await handleToggleExclude(targets[0]);
      return;
    }

    const allExcluded = targets.every((it) => it.status === "excluded");
    try {
      if (!allExcluded) {
        await api.batchSetItemStatus(activeDatasetId, {
          item_ids: targets.map((it) => it.id),
          status: "excluded",
        });
        toast.success(`Excluded ${targets.length} item(s)`);
      } else {
        const taggedIds = targets.filter((it) => Boolean(it.caption)).map((it) => it.id);
        const readyIds = targets.filter((it) => !it.caption).map((it) => it.id);
        const calls: Promise<unknown>[] = [];
        if (taggedIds.length > 0) {
          calls.push(
            api.batchSetItemStatus(activeDatasetId, { item_ids: taggedIds, status: "tagged" }),
          );
        }
        if (readyIds.length > 0) {
          calls.push(
            api.batchSetItemStatus(activeDatasetId, { item_ids: readyIds, status: "ready" }),
          );
        }
        await Promise.all(calls);
        toast.success(`Included ${targets.length} item(s)`);
      }
      await Promise.all([loadDatasets(), loadDatasetContents(activeDatasetId)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update item status");
    }
  };

  const handleSaveCrop = async (itemId: string, crop: CropBox | null) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.updateItem(
        activeDatasetId,
        itemId,
        crop
          ? { crop, clear_crop: false, reset_trim: false }
          : { clear_crop: true, reset_trim: false },
      );
      replaceUpdatedItem(updated);
      void Promise.all([
        api.getDatasetBuckets(activeDatasetId).then(setBuckets),
        api.getDatasetAnalytics(activeDatasetId).then(setAnalytics),
      ]).catch(() => {});
      toast.success(crop ? "Crop frame saved" : "Crop cleared");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save crop frame");
    }
  };

  const handleSaveVideoTrim = async (itemId: string, startSec: number, endSec: number) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.updateItem(activeDatasetId, itemId, {
        trim_start_sec: startSec,
        trim_end_sec: endSec,
        clear_crop: false,
        reset_trim: false,
      });
      replaceUpdatedItem(updated);
      void api.getDatasetAnalytics(activeDatasetId).then(setAnalytics);
      toast.success("Trim range saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save trim range");
    }
  };

  const handleResetVideoTrim = async (itemId: string) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.updateItem(activeDatasetId, itemId, {
        reset_trim: true,
        clear_crop: false,
      });
      replaceUpdatedItem(updated);
      void api.getDatasetAnalytics(activeDatasetId).then(setAnalytics);
      toast.success("Trim range reset");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset trim range");
    }
  };

  const handleApplyVideoTrim = async (itemId: string, startSec: number, endSec: number) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.applyVideoTrim(activeDatasetId, itemId, {
        trim_start_sec: startSec,
        trim_end_sec: endSec,
      });
      replaceUpdatedItem(updated);
      bumpImageRevision(itemId);
      const dist = await api.getDatasetBuckets(activeDatasetId);
      setBuckets(dist);
      void api.getDatasetAnalytics(activeDatasetId).then(setAnalytics);
      toast.success("Clip trimmed permanently (original backed up)");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to apply video trim");
    }
  };

  const handleRevertVideoOriginal = async (itemId: string) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.revertVideoOriginal(activeDatasetId, itemId);
      replaceUpdatedItem(updated);
      bumpImageRevision(itemId);
      const dist = await api.getDatasetBuckets(activeDatasetId);
      setBuckets(dist);
      void api.getDatasetAnalytics(activeDatasetId).then(setAnalytics);
      toast.success("Reverted to original clip");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revert video clip");
    }
  };

  const handleTransformImage = async (itemId: string, req: ImageTransformRequest) => {
    if (!activeDatasetId) return;
    try {
      const updated = await api.transformItem(activeDatasetId, itemId, req);
      replaceUpdatedItem(updated);
      bumpImageRevision(itemId);
      const dist = await api.getDatasetBuckets(activeDatasetId);
      setBuckets(dist);
      toast.success(TRANSFORM_SUCCESS_LABELS[req.operation]);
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
    const deletedItem = idx >= 0 ? items[idx] : null;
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
      toast.success(
        deletedItem?.media_type === "video"
          ? "Removed clip from dataset"
          : "Removed photo from dataset",
      );
      onNavigateRoute(
        nextPhoto
          ? projectRoute(activeDatasetId, "data", { itemId: nextPhoto.id })
          : projectRoute(activeDatasetId, "data"),
        { replace: true },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove image");
    }
  };

  return {
    pinningIds,
    handleTogglePinDataset,
    handleCreateDataset,
    handleUpdateDataset,
    handleCompleteImportSetup,
    handleDiscardImportSetup,
    handleConfirmDeleteDataset,
    handleSaveItemCaption,
    handleToggleExclude,
    handleToggleExcludeItems,
    handleSaveCrop,
    handleSaveVideoTrim,
    handleResetVideoTrim,
    handleApplyVideoTrim,
    handleRevertVideoOriginal,
    handleTransformImage,
    handleBatchTrigger,
    handleBatchReplace,
    handleBatchClean,
    handleUndoBatch,
    handleRescanQuality,
    handleConfirmDeleteItems,
    handleDeleteSinglePhoto,
  };
}
