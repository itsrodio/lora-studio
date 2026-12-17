import type { DragEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { PendingImportSetup } from "@/features/dataset/EditDatasetDialog";
import { api, type CollectionImportResult, type ImportResult } from "@/lib/api";
import { extractDroppedFiles, isTauriRuntime, type UploadFileEntry } from "@/lib/file-drop";

interface UseDatasetImportParams {
  activeDatasetId: string | null;
  isActiveTab: boolean;
  isGalleryView: boolean;
  loadDatasets: () => Promise<void>;
  loadDatasetContents: (datasetId: string) => Promise<void>;
  navigateToDataset: (datasetId: string) => void;
  onRequireImportSetup: (setup: PendingImportSetup) => void;
}

/**
 * Handle image/archive/collection imports, hidden file input refs, HTML5 drag-drop, and Tauri OS drop events.
 */
export function useDatasetImport({
  activeDatasetId,
  isActiveTab,
  isGalleryView,
  loadDatasets,
  loadDatasetContents,
  navigateToDataset,
  onRequireImportSetup,
}: UseDatasetImportParams) {
  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const collectionArchiveInputRef = useRef<HTMLInputElement>(null);
  const collectionFolderInputRef = useRef<HTMLInputElement>(null);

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

  const finalizeCollectionImport = useCallback(
    async (res: CollectionImportResult) => {
      const needsSetup =
        Boolean(res.needs_metadata_setup) ||
        !res.from_manifest ||
        !res.dataset.trigger_word.trim() ||
        !res.dataset.name.trim();
      if (needsSetup) {
        onRequireImportSetup({
          dataset: res.dataset,
          importedCount: res.import_result.imported_count,
          inferredSource: res.inferred_source ?? "archive",
          fromManifest: Boolean(res.from_manifest),
        });
        return;
      }
      await loadDatasets();
      navigateToDataset(res.dataset.id);
      toast.success(
        `Imported "${res.dataset.name}" · ${res.import_result.imported_count} image(s) (manifest restored)`,
      );
    },
    [loadDatasets, navigateToDataset, onRequireImportSetup],
  );

  const handleImportCollectionEntries = useCallback(
    async (entries: UploadFileEntry[]) => {
      if (entries.length === 0) return;
      setImporting(true);
      try {
        const res = await api.importCollection(entries);
        await finalizeCollectionImport(res);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Collection import failed");
      } finally {
        setImporting(false);
      }
    },
    [finalizeCollectionImport],
  );

  const handleImportCollectionPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setImporting(true);
      try {
        const res = await api.importCollectionPaths(paths);
        await finalizeCollectionImport(res);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Collection import failed");
      } finally {
        setImporting(false);
      }
    },
    [finalizeCollectionImport],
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

  const dragHandlers = {
    onDragEnter: (e: DragEvent<HTMLElement>) => {
      if (isTauriRuntime()) return;
      if (!Array.from(e.dataTransfer.types).includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragging(true);
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (isTauriRuntime()) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (isTauriRuntime()) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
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
    },
  };

  return {
    importing,
    isDragging,
    fileInputRef,
    folderInputRef,
    collectionArchiveInputRef,
    collectionFolderInputRef,
    handleUploadEntries,
    handleImportCollectionEntries,
    dragHandlers,
  };
}
