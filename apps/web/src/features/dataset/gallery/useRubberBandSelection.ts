import { useCallback, useEffect, useRef, useState } from "react";
import type { DatasetItem } from "@/lib/api";

export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface UseRubberBandSelectionParams {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
  items: DatasetItem[];
  columns: number;
  contentWidth: number;
  rowHeight: number;
  gridGap: number;
  selectedIds: Set<string>;
  onSetSelection: (ids: Set<string>, activeId: string | null) => void;
  onClearSelection?: () => void;
}

const DRAG_THRESHOLD_PX = 4;
const AUTOSCROLL_EDGE_PX = 36;
const AUTOSCROLL_SPEED_PX = 12;

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
}

/**
 * Marquee (rubber-band) selection for virtualized CSS grid galleries.
 * Starts only on left-button drags on empty canvas background so item clicks
 * and right-click context menus remain untouched.
 */
export function useRubberBandSelection({
  scrollRef,
  contentRef,
  items,
  columns,
  contentWidth,
  rowHeight,
  gridGap,
  selectedIds,
  onSetSelection,
  onClearSelection,
}: UseRubberBandSelectionParams) {
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const lastSelectionRef = useRef<Set<string>>(selectedIds);

  useEffect(() => {
    lastSelectionRef.current = selectedIds;
  }, [selectedIds]);

  const computeAndApplyHits = useCallback(
    (rect: MarqueeRect, baseIds: Set<string>) => {
      if (columns <= 0 || contentWidth <= 0 || rowHeight <= 0 || items.length === 0) return;
      const tileWidth = (contentWidth - gridGap * (columns - 1)) / columns;
      const tileHeight = Math.max(1, rowHeight - gridGap);
      if (tileWidth <= 0) return;

      const boxLeft = rect.left;
      const boxTop = rect.top;
      const boxRight = rect.left + rect.width;
      const boxBottom = rect.top + rect.height;

      const rowCount = Math.ceil(items.length / columns);
      const colStart = Math.max(0, Math.floor(boxLeft / (tileWidth + gridGap)));
      const colEnd = Math.min(columns - 1, Math.floor(boxRight / (tileWidth + gridGap)));
      const rowStart = Math.max(0, Math.floor(boxTop / rowHeight));
      const rowEnd = Math.min(rowCount - 1, Math.floor(boxBottom / rowHeight));

      const nextIds = new Set<string>(baseIds);
      let lastHitId: string | null = null;

      for (let r = rowStart; r <= rowEnd; r++) {
        const tileTop = r * rowHeight;
        const tileBottom = tileTop + tileHeight;
        if (tileBottom < boxTop || tileTop > boxBottom) continue;

        for (let c = colStart; c <= colEnd; c++) {
          const idx = r * columns + c;
          if (idx >= items.length) break;
          const tileLeft = c * (tileWidth + gridGap);
          const tileRight = tileLeft + tileWidth;
          if (tileRight < boxLeft || tileLeft > boxRight) continue;
          const id = items[idx].id;
          nextIds.add(id);
          lastHitId = id;
        }
      }

      if (!setsEqual(nextIds, lastSelectionRef.current)) {
        lastSelectionRef.current = nextIds;
        onSetSelection(nextIds, lastHitId);
      }
    },
    [columns, contentWidth, gridGap, items, onSetSelection, rowHeight],
  );

  const onCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const scrollEl = scrollRef.current;
      const contentEl = contentRef.current;
      if (!scrollEl || !contentEl) return;

      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("[data-gallery-item-id]") || target.closest("[data-gallery-interactive]"))
      ) {
        return;
      }

      // Ignore scrollbar clicks
      const scrollRect = scrollEl.getBoundingClientRect();
      if (e.clientX >= scrollRect.left + scrollEl.clientWidth) return;

      const contentRect = contentEl.getBoundingClientRect();
      const anchorX = e.clientX - contentRect.left;
      const anchorY = e.clientY - contentRect.top;
      const additive = e.ctrlKey || e.metaKey || e.shiftKey;
      const baseIds = additive ? new Set(lastSelectionRef.current) : new Set<string>();

      let isDragging = false;
      let latestClientX = e.clientX;
      let latestClientY = e.clientY;
      let rafId: number | null = null;

      const updateBox = () => {
        const currentContentRect = contentEl.getBoundingClientRect();
        const currX = Math.max(
          0,
          Math.min(currentContentRect.width, latestClientX - currentContentRect.left),
        );
        const currY = Math.max(
          0,
          Math.min(currentContentRect.height, latestClientY - currentContentRect.top),
        );

        const rect: MarqueeRect = {
          left: Math.min(anchorX, currX),
          top: Math.min(anchorY, currY),
          width: Math.abs(currX - anchorX),
          height: Math.abs(currY - anchorY),
        };
        setMarqueeRect(rect);
        computeAndApplyHits(rect, baseIds);
      };

      const stepAutoScroll = () => {
        const sr = scrollEl.getBoundingClientRect();
        let dy = 0;
        if (latestClientY < sr.top + AUTOSCROLL_EDGE_PX) {
          dy = -AUTOSCROLL_SPEED_PX;
        } else if (latestClientY > sr.bottom - AUTOSCROLL_EDGE_PX) {
          dy = AUTOSCROLL_SPEED_PX;
        }
        if (dy !== 0) {
          const prev = scrollEl.scrollTop;
          scrollEl.scrollTop += dy;
          if (scrollEl.scrollTop !== prev) {
            updateBox();
          }
          rafId = requestAnimationFrame(stepAutoScroll);
        } else {
          rafId = null;
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        latestClientX = moveEvent.clientX;
        latestClientY = moveEvent.clientY;
        if (!isDragging) {
          const dx = Math.abs(latestClientX - e.clientX);
          const dy = Math.abs(latestClientY - e.clientY);
          if (dx <= DRAG_THRESHOLD_PX && dy <= DRAG_THRESHOLD_PX) return;
          isDragging = true;
        }
        updateBox();
        if (rafId === null) {
          rafId = requestAnimationFrame(stepAutoScroll);
        }
      };

      const finish = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        if (rafId !== null) cancelAnimationFrame(rafId);
        setMarqueeRect(null);
        if (!isDragging && !additive) {
          onClearSelection?.();
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [computeAndApplyHits, contentRef, onClearSelection, scrollRef],
  );

  return { marqueeRect, onCanvasPointerDown };
}
