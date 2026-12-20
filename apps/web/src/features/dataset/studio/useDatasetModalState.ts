import { useCallback, useEffect, useState } from "react";
import type { DatasetTaskAction } from "@/components/active-jobs/task-dock-helpers";
import type { PendingImportSetup } from "@/features/dataset/EditDatasetDialog";
import type { PhotoOpenMode } from "@/features/dataset/VirtualGallery";
import type { DatasetItem, DatasetSummary } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";

export type PendingDatasetModalKind =
  | "autotag"
  | "autocrop"
  | "upscale"
  | "video_split"
  | "video_fps"
  | "video_caption"
  | "export";

export interface PendingDatasetModalRequest {
  datasetId: string;
  modal: PendingDatasetModalKind;
  itemId?: string | null;
}

interface UseDatasetModalStateParams {
  activeDatasetId: string | null;
  routeItemId: string | null;
  loadedDatasetId: string | null;
  detailItem: DatasetItem | null;
  allItemsById: Map<string, DatasetItem>;
  pendingTaskAction?: DatasetTaskAction | null;
  onConsumeTaskAction?: () => void;
  applyLiveItemUpdate: (datasetId: string, updated: DatasetItem) => void;
  bumpImageRevision: (itemId: string) => void;
  loadDatasets: () => Promise<void>;
  loadDatasetContents: (datasetId: string) => Promise<void>;
}

/**
 * Manage dataset studio dialog visibility, target overrides, and modal completion callbacks.
 */
export function useDatasetModalState({
  activeDatasetId,
  routeItemId,
  loadedDatasetId,
  detailItem,
  allItemsById,
  pendingTaskAction,
  onConsumeTaskAction,
  applyLiveItemUpdate,
  bumpImageRevision,
  loadDatasets,
  loadDatasetContents,
}: UseDatasetModalStateParams) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editDatasetTarget, setEditDatasetTarget] = useState<DatasetSummary | null>(null);
  const [pendingImportSetup, setPendingImportSetup] = useState<PendingImportSetup | null>(null);
  const [deleteDatasetTarget, setDeleteDatasetTarget] = useState<DatasetSummary | null>(null);
  const [deleteItemTargets, setDeleteItemTargets] = useState<string[] | null>(null);

  const [photoInitialToolMode, setPhotoInitialToolMode] = useState<PhotoOpenMode>("view");
  const [photoReturnView, setPhotoReturnView] = useState<DatasetViewMode>("gallery");
  const [pendingDatasetModal, setPendingDatasetModal] = useState<PendingDatasetModalRequest | null>(
    null,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [autotagOpen, setAutotagOpen] = useState(false);
  const [autotagOverrideIds, setAutotagOverrideIds] = useState<string[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [autoCropOpen, setAutoCropOpen] = useState(false);
  const [autoCropOverrideIds, setAutoCropOverrideIds] = useState<string[] | null>(null);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [upscaleOverrideIds, setUpscaleOverrideIds] = useState<string[] | null>(null);
  const [videoSplitOpen, setVideoSplitOpen] = useState(false);
  const [videoSplitOverrideIds, setVideoSplitOverrideIds] = useState<string[] | null>(null);
  const [videoFpsOpen, setVideoFpsOpen] = useState(false);
  const [videoFpsOverrideIds, setVideoFpsOverrideIds] = useState<string[] | null>(null);
  const [videoCaptionOpen, setVideoCaptionOpen] = useState(false);
  const [videoCaptionOverrideIds, setVideoCaptionOverrideIds] = useState<string[] | null>(null);

  // Reset initial tool mode when leaving photo detail route (e.g., via browser Back)
  const [prevRouteItemId, setPrevRouteItemId] = useState<string | null>(routeItemId);
  if (routeItemId !== prevRouteItemId) {
    setPrevRouteItemId(routeItemId);
    if (routeItemId === null) {
      setPhotoInitialToolMode("view");
    }
  }

  const hasBlockingModal = Boolean(
    createOpen ||
    editDatasetTarget ||
    pendingImportSetup ||
    exportOpen ||
    autotagOpen ||
    duplicatesOpen ||
    autoCropOpen ||
    upscaleOpen ||
    videoSplitOpen ||
    videoFpsOpen ||
    videoCaptionOpen ||
    deleteDatasetTarget ||
    deleteItemTargets,
  );

  const openAutotag = useCallback((overrideIds: string[] | null = null) => {
    setAutotagOverrideIds(overrideIds);
    setAutotagOpen(true);
  }, []);

  const closeAutotag = useCallback(() => {
    setAutotagOpen(false);
    setAutotagOverrideIds(null);
  }, []);

  const openAutoCrop = useCallback((overrideIds: string[] | null = null) => {
    setAutoCropOverrideIds(overrideIds);
    setAutoCropOpen(true);
  }, []);

  const closeAutoCrop = useCallback(() => {
    setAutoCropOpen(false);
    setAutoCropOverrideIds(null);
  }, []);

  const openUpscale = useCallback((overrideIds: string[] | null = null) => {
    setUpscaleOverrideIds(overrideIds);
    setUpscaleOpen(true);
  }, []);

  const closeUpscale = useCallback(() => {
    setUpscaleOpen(false);
    setUpscaleOverrideIds(null);
  }, []);

  const openVideoSplit = useCallback((overrideIds: string[] | null = null) => {
    setVideoSplitOverrideIds(overrideIds);
    setVideoSplitOpen(true);
  }, []);

  const closeVideoSplit = useCallback(() => {
    setVideoSplitOpen(false);
    setVideoSplitOverrideIds(null);
  }, []);

  const openVideoFps = useCallback((overrideIds: string[] | null = null) => {
    setVideoFpsOverrideIds(overrideIds);
    setVideoFpsOpen(true);
  }, []);

  const closeVideoFps = useCallback(() => {
    setVideoFpsOpen(false);
    setVideoFpsOverrideIds(null);
  }, []);

  const openVideoCaption = useCallback((overrideIds: string[] | null = null) => {
    setVideoCaptionOverrideIds(overrideIds);
    setVideoCaptionOpen(true);
  }, []);

  const closeVideoCaption = useCallback(() => {
    setVideoCaptionOpen(false);
    setVideoCaptionOverrideIds(null);
  }, []);

  const requestDatasetModal = useCallback((req: PendingDatasetModalRequest) => {
    setPendingDatasetModal(req);
  }, []);

  useEffect(() => {
    if (!pendingTaskAction) return;
    const timer = window.setTimeout(() => {
      setPendingDatasetModal({
        datasetId: pendingTaskAction.datasetId,
        modal: pendingTaskAction.modal,
        itemId: pendingTaskAction.itemId,
      });
      onConsumeTaskAction?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingTaskAction, onConsumeTaskAction]);

  useEffect(() => {
    if (!pendingDatasetModal || pendingDatasetModal.datasetId !== activeDatasetId) return;

    const targetItemId = pendingDatasetModal.itemId;
    if (pendingDatasetModal.modal === "upscale" && targetItemId) {
      const hasItem = allItemsById.has(targetItemId) || detailItem?.id === targetItemId;
      if (!hasItem) return;
      const timer = window.setTimeout(() => {
        setPendingDatasetModal(null);
        openUpscale([targetItemId]);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    if (loadedDatasetId !== activeDatasetId) return;
    const modalKind = pendingDatasetModal.modal;
    const timer = window.setTimeout(() => {
      setPendingDatasetModal(null);
      if (modalKind === "export") {
        setExportOpen(true);
      } else if (modalKind === "autotag") {
        openAutotag(null);
      } else if (modalKind === "autocrop") {
        openAutoCrop(null);
      } else if (modalKind === "upscale") {
        openUpscale(null);
      } else if (modalKind === "video_split") {
        openVideoSplit(null);
      } else if (modalKind === "video_fps") {
        openVideoFps(null);
      } else if (modalKind === "video_caption") {
        openVideoCaption(null);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    activeDatasetId,
    allItemsById,
    detailItem?.id,
    loadedDatasetId,
    openAutoCrop,
    openAutotag,
    openUpscale,
    openVideoCaption,
    openVideoFps,
    openVideoSplit,
    pendingDatasetModal,
  ]);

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

  return {
    createOpen,
    setCreateOpen,
    editDatasetTarget,
    setEditDatasetTarget,
    pendingImportSetup,
    setPendingImportSetup,
    deleteDatasetTarget,
    setDeleteDatasetTarget,
    deleteItemTargets,
    setDeleteItemTargets,
    photoInitialToolMode,
    setPhotoInitialToolMode,
    photoReturnView,
    setPhotoReturnView,
    requestDatasetModal,
    exportOpen,
    setExportOpen,
    autotagOpen,
    autotagOverrideIds,
    openAutotag,
    closeAutotag,
    duplicatesOpen,
    setDuplicatesOpen,
    autoCropOpen,
    autoCropOverrideIds,
    openAutoCrop,
    closeAutoCrop,
    upscaleOpen,
    upscaleOverrideIds,
    openUpscale,
    closeUpscale,
    videoSplitOpen,
    videoSplitOverrideIds,
    openVideoSplit,
    closeVideoSplit,
    videoFpsOpen,
    videoFpsOverrideIds,
    openVideoFps,
    closeVideoFps,
    videoCaptionOpen,
    videoCaptionOverrideIds,
    openVideoCaption,
    closeVideoCaption,
    hasBlockingModal,
    handleModalItemUpdated,
    handleUpscaleModalItemUpdated,
    handleModalCompletedWithDatasets,
    handleModalCompletedContentsOnly,
  };
}
