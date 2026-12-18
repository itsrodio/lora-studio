import { useCallback, useEffect, useRef, useState } from "react";
import type { DatasetItem } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";
import { UI_STORAGE_KEYS, writeStoredString } from "@/lib/ui-state";

interface UseDatasetSelectionParams {
  activeDatasetId: string | null;
  items: DatasetItem[];
  isActiveTab: boolean;
  isGalleryView: boolean;
  viewMode: DatasetViewMode;
  hasBlockingModal: boolean;
  onSingleSelect?: () => void;
}

/**
 * Manage single/multi/range gallery selection, localStorage persistence, and Ctrl+A / Esc shortcuts.
 */
export function useDatasetSelection({
  activeDatasetId,
  items,
  isActiveTab,
  isGalleryView,
  viewMode,
  hasBlockingModal,
  onSingleSelect,
}: UseDatasetSelectionParams) {
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [prevDatasetId, setPrevDatasetId] = useState<string | null>(activeDatasetId);
  const lastClickedRef = useRef<string | null>(null);

  if (activeDatasetId !== prevDatasetId) {
    setPrevDatasetId(activeDatasetId);
    setActiveItemId(null);
    setSelectedIds(new Set());
  }

  useEffect(() => {
    lastClickedRef.current = null;
  }, [activeDatasetId]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.datasetItemId, activeItemId);
  }, [activeItemId]);

  useEffect(() => {
    if (!isActiveTab || !isGalleryView || !activeDatasetId || viewMode !== "gallery") return;
    if (hasBlockingModal) return;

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
    hasBlockingModal,
    isActiveTab,
    isGalleryView,
    items,
    selectedIds.size,
    viewMode,
  ]);

  const pruneSelection = useCallback((validIds: Set<string>) => {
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
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setActiveItemId(null);
  }, []);

  const handleSelect = useCallback(
    (itemId: string, opts: { multi: boolean; range: boolean }) => {
      if (opts.range && lastClickedRef.current) {
        const idxA = items.findIndex((i) => i.id === lastClickedRef.current);
        const idxB = items.findIndex((i) => i.id === itemId);
        if (idxA !== -1 && idxB !== -1) {
          const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = start; i <= end; i++) {
              next.add(items[i].id);
            }
            return next;
          });
          setActiveItemId(itemId);
          return;
        }
      }

      if (opts.multi) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(itemId)) next.delete(itemId);
          else next.add(itemId);
          return next;
        });
        setActiveItemId(itemId);
        lastClickedRef.current = itemId;
        return;
      }

      setSelectedIds(new Set([itemId]));
      setActiveItemId(itemId);
      lastClickedRef.current = itemId;
      onSingleSelect?.();
    },
    [items, onSingleSelect],
  );

  return {
    activeItemId,
    setActiveItemId,
    selectedIds,
    setSelectedIds,
    pruneSelection,
    clearSelection,
    handleSelect,
  };
}
