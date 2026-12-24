import { useEffect } from "react";
import type { DatasetItem } from "@/lib/api";

interface UseGalleryKeyboardNavParams {
  enabled: boolean;
  modality: "image" | "video";
  items: DatasetItem[];
  columns: number;
  selectedIds: Set<string>;
  activeItemId: string | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  scrollToRow: (rowIndex: number) => void;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: "view" | "crop") => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

function isEditableOrSliderTarget(event: KeyboardEvent): boolean {
  const raw = event.composedPath()[0];
  if (!(raw instanceof HTMLElement)) return false;
  if (raw.tagName === "TEXTAREA" || raw.tagName === "INPUT" || raw.isContentEditable) {
    return true;
  }
  return raw.matches(':read-write, select, input[type="range"], [role="slider"]');
}

function isGalleryItemOrCanvasFocus(
  target: EventTarget | null,
  scrollEl: HTMLDivElement | null,
): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target === document.body || target === document.documentElement) return true;
  if (target.hasAttribute("data-gallery-item-id")) return true;
  if (scrollEl && target === scrollEl) return true;
  return false;
}

/**
 * Spatial keyboard navigation and action shortcuts for the virtualized media gallery.
 * Preserves native viewport scrolling at grid boundaries (does not preventDefault when no target).
 */
export function useGalleryKeyboardNav({
  enabled,
  modality,
  items,
  columns,
  selectedIds,
  activeItemId,
  scrollRef,
  scrollToRow,
  onSelect,
  onOpenPhoto,
  onToggleExclude,
  onToggleExcludeItems,
  onDeleteItems,
}: UseGalleryKeyboardNavParams) {
  useEffect(() => {
    if (!enabled || items.length === 0) return;

    const focusItem = (itemId: string) => {
      requestAnimationFrame(() => {
        const container = scrollRef.current;
        if (!container) return;
        const el = container.querySelector<HTMLElement>(
          `[data-gallery-item-id="${CSS.escape(itemId)}"]`,
        );
        el?.focus({ preventScroll: true });
      });
    };

    const moveToIndex = (nextIdx: number, shiftKey: boolean) => {
      const nextItem = items[nextIdx];
      if (!nextItem) return;
      onSelect(nextItem.id, { multi: false, range: shiftKey });
      scrollToRow(Math.floor(nextIdx / columns));
      focusItem(nextItem.id);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isEditableOrSliderTarget(e)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const currentIdx = activeItemId ? items.findIndex((i) => i.id === activeItemId) : -1;
      const activeItem = currentIdx >= 0 ? items[currentIdx] : null;
      const key = e.key;

      // Directional navigation
      if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
        if (!isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;

        if (currentIdx === -1) {
          e.preventDefault();
          moveToIndex(0, e.shiftKey);
          return;
        }

        let nextIdx: number | null = null;
        if (key === "ArrowLeft") nextIdx = currentIdx > 0 ? currentIdx - 1 : null;
        else if (key === "ArrowRight")
          nextIdx = currentIdx < items.length - 1 ? currentIdx + 1 : null;
        else if (key === "ArrowUp")
          nextIdx = currentIdx - columns >= 0 ? currentIdx - columns : null;
        else if (key === "ArrowDown")
          nextIdx = currentIdx + columns < items.length ? currentIdx + columns : null;

        // Preserve native scrolling at grid boundaries
        if (nextIdx === null) return;

        e.preventDefault();
        moveToIndex(nextIdx, e.shiftKey);
        return;
      }

      if (key === "Home" || key === "End") {
        if (!isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;
        const targetIdx = key === "Home" ? 0 : items.length - 1;
        e.preventDefault();
        moveToIndex(targetIdx, e.shiftKey);
        return;
      }

      // Action shortcuts
      if (key === "Enter") {
        if (!activeItem || !isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;
        e.preventDefault();
        onOpenPhoto(activeItem, "view");
        return;
      }

      if (key === " ") {
        if (!activeItem || !isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;
        e.preventDefault();
        onSelect(activeItem.id, { multi: true, range: false });
        return;
      }

      const lower = key.toLowerCase();
      if (lower === "c" && modality === "image" && activeItem) {
        if (!isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;
        e.preventDefault();
        onOpenPhoto(activeItem, "crop");
        return;
      }

      if (lower === "e") {
        const targetIds =
          selectedIds.size > 0 ? Array.from(selectedIds) : activeItem ? [activeItem.id] : [];
        if (targetIds.length === 0) return;
        if (!onToggleExcludeItems && !onToggleExclude) return;
        e.preventDefault();
        if (targetIds.length > 1 && onToggleExcludeItems) {
          onToggleExcludeItems(targetIds);
        } else if (activeItem && targetIds[0] === activeItem.id && onToggleExclude) {
          onToggleExclude(activeItem);
        } else if (onToggleExcludeItems) {
          onToggleExcludeItems(targetIds);
        } else if (onToggleExclude) {
          const item = items.find((i) => i.id === targetIds[0]);
          if (item) onToggleExclude(item);
        }
        return;
      }

      if ((key === "Delete" || key === "Backspace") && onDeleteItems) {
        const targetIds =
          selectedIds.size > 0 ? Array.from(selectedIds) : activeItem ? [activeItem.id] : [];
        if (targetIds.length === 0) return;
        if (!isGalleryItemOrCanvasFocus(e.target, scrollRef.current)) return;
        e.preventDefault();
        onDeleteItems(targetIds);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeItemId,
    columns,
    enabled,
    items,
    modality,
    onDeleteItems,
    onOpenPhoto,
    onSelect,
    onToggleExclude,
    onToggleExcludeItems,
    scrollRef,
    scrollToRow,
    selectedIds,
  ]);
}
