import { useCallback, useState } from "react";
import type { PendingImportSetup } from "@/features/dataset/EditDatasetDialog";
import type { PhotoOpenMode } from "@/features/dataset/VirtualGallery";
import type { DatasetItem, DatasetSummary } from "@/lib/api";

interface UseDatasetModalStateParams {
  activeDatasetId: string | null;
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
  const [exportOpen, setExportOpen] = useState(false);
  const [autotagOpen, setAutotagOpen] = useState(false);
  const [autotagOverrideIds, setAutotagOverrideIds] = useState<string[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [autoCropOpen, setAutoCropOpen] = useState(false);
  const [autoCropOverrideIds, setAutoCropOverrideIds] = useState<string[] | null>(null);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [upscaleOverrideIds, setUpscaleOverrideIds] = useState<string[] | null>(null);

  const hasBlockingModal = Boolean(
    createOpen ||
    editDatasetTarget ||
    pendingImportSetup ||
    exportOpen ||
    autotagOpen ||
    duplicatesOpen ||
    autoCropOpen ||
    upscaleOpen ||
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
    hasBlockingModal,
    handleModalItemUpdated,
    handleUpscaleModalItemUpdated,
    handleModalCompletedWithDatasets,
    handleModalCompletedContentsOnly,
  };
}
