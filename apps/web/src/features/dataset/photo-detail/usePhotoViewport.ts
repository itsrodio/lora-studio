import type { PointerEvent, WheelEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeFittedStageSize } from "@/features/dataset/photo-detail/photoCropGeometry";

interface UsePhotoViewportParams {
  itemSyncKey: string;
  imageWidth: number;
  imageHeight: number;
  toolMode: "view" | "crop" | "compare";
  showFilmstrip: boolean;
}

/**
 * Manage stage viewport sizing (ResizeObserver) plus view-mode zoom and pan interactions.
 */
export function usePhotoViewport({
  itemSyncKey,
  imageWidth,
  imageHeight,
  toolMode,
  showFilmstrip,
}: UsePhotoViewportParams) {
  const stageViewportRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [toolMode, showFilmstrip]);

  const fittedDimensions = useMemo(
    () => computeFittedStageSize(stageSize.width, stageSize.height, imageWidth, imageHeight),
    [stageSize.width, stageSize.height, imageWidth, imageHeight],
  );

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const [prevSyncKey, setPrevSyncKey] = useState(itemSyncKey);
  if (itemSyncKey !== prevSyncKey) {
    setPrevSyncKey(itemSyncKey);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  const panDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const adjustZoom = useCallback((delta: number) => {
    const next = Math.max(0.25, Math.min(4, Number((zoomRef.current + delta).toFixed(2))));
    zoomRef.current = next;
    setZoom(next);
    if (next <= 1) {
      setPan({ x: 0, y: 0 });
    }
  }, []);

  const zoomInStep = useCallback(() => {
    setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
  }, []);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const onStageWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
      adjustZoom(e.deltaY < 0 ? 0.15 : -0.15);
    },
    [adjustZoom],
  );

  const onStagePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || zoom <= 1) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    },
    [pan.x, pan.y, zoom],
  );

  const onStagePointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (!panDragRef.current) return;
    setPan({
      x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
      y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
    });
  }, []);

  const onStagePointerUp = useCallback(() => {
    panDragRef.current = null;
  }, []);

  const onStageDoubleClick = useCallback(() => {
    if (zoom === 1) {
      setZoom(2);
    } else {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [zoom]);

  return {
    stageViewportRef,
    fittedDimensions,
    zoom,
    setZoom,
    pan,
    setPan,
    adjustZoom,
    zoomInStep,
    resetZoom,
    onStageWheel,
    onStagePointerDown,
    onStagePointerMove,
    onStagePointerUp,
    onStageDoubleClick,
  };
}
