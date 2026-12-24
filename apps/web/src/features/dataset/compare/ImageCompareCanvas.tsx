import { MoveHorizontal } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { Badge } from "@/components/ui/badge";
import {
  DualSplitLoupe,
  type LoupeMagnification,
  SinglePaneLoupe,
} from "@/features/dataset/compare/ImageCompareLoupe";
import { computeFittedStageSize } from "@/features/dataset/photo-detail/photoCropGeometry";

export type CompareViewMode = "slider" | "side-by-side";

export interface CompareSource {
  id: string;
  label: string;
  sublabel?: string;
  url: string;
  width: number;
  height: number;
}

interface HoverMetrics {
  nx: number;
  ny: number;
  anchorX: number;
  anchorY: number;
  imgWidth: number;
  imgHeight: number;
  containerWidth: number;
  containerHeight: number;
}

interface ImageCompareCanvasProps {
  left: CompareSource;
  right: CompareSource;
  viewMode: CompareViewMode;
  loupeEnabled: boolean;
  loupeZoom: LoupeMagnification;
  zoom: number;
  pan: { x: number; y: number };
  onAdjustZoom: (delta: number) => void;
  onSetZoom?: (zoom: number) => void;
  onPanChange: (pan: { x: number; y: number }) => void;
  onResetZoom: () => void;
  /** Show the range control under the split image. Defaults to true. */
  showSliderControl?: boolean;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Side-by-side and split-slider comparison canvas with synchronized zoom, pan, and loupe.
 */
export function ImageCompareCanvas({
  left,
  right,
  viewMode,
  loupeEnabled,
  loupeZoom,
  zoom,
  pan,
  onAdjustZoom,
  onSetZoom,
  onPanChange,
  onResetZoom,
  showSliderControl = true,
}: ImageCompareCanvasProps) {
  const sliderInputId = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const splitBoxRef = useRef<HTMLDivElement>(null);
  const leftPaneOuterRef = useRef<HTMLDivElement>(null);
  const rightPaneOuterRef = useRef<HTMLDivElement>(null);
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);

  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [splitPct, setSplitPct] = useState(50);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [hoverMetrics, setHoverMetrics] = useState<HoverMetrics | null>(null);
  const [sidePaneOuterSize, setSidePaneOuterSize] = useState({ width: 0, height: 0 });

  const panDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setViewportSize({ width: rect.width, height: rect.height });
      const paneEl = leftPaneOuterRef.current;
      if (paneEl) {
        const paneRect = paneEl.getBoundingClientRect();
        setSidePaneOuterSize({ width: paneRect.width, height: paneRect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode]);

  const refWidth = Math.max(left.width, right.width, 1);
  const refHeight = Math.max(left.height, right.height, 1);

  const sliderDimensions = useMemo(
    () => computeFittedStageSize(viewportSize.width, viewportSize.height, refWidth, refHeight),
    [viewportSize.width, viewportSize.height, refWidth, refHeight],
  );

  const sidePaneDimensions = useMemo(
    () =>
      computeFittedStageSize(
        Math.max(0, (viewportSize.width - 12) / 2),
        viewportSize.height,
        refWidth,
        refHeight,
      ),
    [viewportSize.width, viewportSize.height, refWidth, refHeight],
  );

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const box = splitBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clamp01((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.round(pct * 2) / 2);
  }, []);

  const updateHoverMetrics = useCallback(
    (
      box: HTMLDivElement | null,
      outer: HTMLDivElement | null,
      clientX: number,
      clientY: number,
    ) => {
      if (!loupeEnabled || !box || !outer) {
        setHoverMetrics(null);
        return;
      }
      const boxRect = box.getBoundingClientRect();
      const outerRect = outer.getBoundingClientRect();
      if (
        boxRect.width <= 0 ||
        boxRect.height <= 0 ||
        outerRect.width <= 0 ||
        outerRect.height <= 0
      ) {
        return;
      }
      setHoverMetrics({
        nx: clamp01((clientX - boxRect.left) / boxRect.width),
        ny: clamp01((clientY - boxRect.top) / boxRect.height),
        anchorX: clientX - outerRect.left,
        anchorY: clientY - outerRect.top,
        imgWidth: boxRect.width,
        imgHeight: boxRect.height,
        containerWidth: outerRect.width,
        containerHeight: outerRect.height,
      });
    },
    [loupeEnabled],
  );

  const handleWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
      onAdjustZoom(e.deltaY < 0 ? 0.15 : -0.15);
    },
    [onAdjustZoom],
  );

  const handleDoubleClick = useCallback(() => {
    if (zoom === 1 && onSetZoom) {
      onSetZoom(2);
    } else if (zoom === 1) {
      onAdjustZoom(1);
    } else {
      onResetZoom();
    }
  }, [onAdjustZoom, onResetZoom, onSetZoom, zoom]);

  const startPanDrag = useCallback(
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

  const movePanDrag = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!panDragRef.current) return;
      onPanChange({
        x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
        y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
      });
    },
    [onPanChange],
  );

  const endPanDrag = useCallback(() => {
    panDragRef.current = null;
  }, []);

  const handleSliderKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
      e.stopPropagation();
    }
  }, []);

  const handleDividerKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSplitPct((v) => Math.max(0, Math.round((v - 5) * 2) / 2));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setSplitPct((v) => Math.min(100, Math.round((v + 5) * 2) / 2));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSplitPct(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setSplitPct(100);
    }
  }, []);

  if (viewMode === "side-by-side") {
    return (
      <div
        ref={viewportRef}
        className="relative grid min-h-0 flex-1 grid-cols-2 gap-3 overflow-hidden bg-muted/55 p-4 select-none dark:bg-zinc-950/90"
        onWheel={handleWheel}
        onPointerMove={movePanDrag}
        onPointerUp={endPanDrag}
        onPointerCancel={endPanDrag}
        onPointerLeave={() => setHoverMetrics(null)}
        onDoubleClick={handleDoubleClick}
      >
        {[
          { key: "left", source: left, ref: leftPaneRef, outerRef: leftPaneOuterRef },
          { key: "right", source: right, ref: rightPaneRef, outerRef: rightPaneOuterRef },
        ].map(({ key, source, ref, outerRef }) => {
          const outerW = hoverMetrics?.containerWidth ?? sidePaneOuterSize.width;
          const outerH = hoverMetrics?.containerHeight ?? sidePaneOuterSize.height;
          const loupeImgW = hoverMetrics?.imgWidth ?? (sidePaneDimensions?.width ?? 0) * zoom;
          const loupeImgH = hoverMetrics?.imgHeight ?? (sidePaneDimensions?.height ?? 0) * zoom;
          const syncedAnchorX = hoverMetrics
            ? outerW / 2 + pan.x + (hoverMetrics.nx - 0.5) * loupeImgW
            : 0;
          const syncedAnchorY = hoverMetrics
            ? outerH / 2 + pan.y + (hoverMetrics.ny - 0.5) * loupeImgH
            : 0;

          return (
            <div
              key={key}
              ref={outerRef}
              className="relative flex min-h-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-muted/40 dark:border-white/10 dark:bg-zinc-950/70"
              onPointerDown={startPanDrag}
            >
              <div
                ref={ref}
                onPointerMove={(e) =>
                  updateHoverMetrics(ref.current, outerRef.current, e.clientX, e.clientY)
                }
                className={`relative overflow-hidden rounded shadow-lg ring-1 ring-border/50 transition-transform duration-75 motion-reduce:transition-none dark:shadow-2xl dark:ring-white/10 ${
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"
                }`}
                style={{
                  width: sidePaneDimensions ? `${sidePaneDimensions.width}px` : undefined,
                  height: sidePaneDimensions ? `${sidePaneDimensions.height}px` : undefined,
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
              >
                <img
                  src={source.url}
                  alt={source.label}
                  draggable={false}
                  className="block size-full object-contain"
                />
              </div>

              {loupeEnabled &&
                hoverMetrics &&
                outerW > 0 &&
                outerH > 0 &&
                loupeImgW > 0 &&
                loupeImgH > 0 && (
                  <SinglePaneLoupe
                    src={source.url}
                    containerWidth={outerW}
                    containerHeight={outerH}
                    anchorX={syncedAnchorX}
                    anchorY={syncedAnchorY}
                    imgWidth={loupeImgW}
                    imgHeight={loupeImgH}
                    nx={hoverMetrics.nx}
                    ny={hoverMetrics.ny}
                    loupeZoom={loupeZoom}
                  />
                )}

              <Badge className="pointer-events-none absolute top-2.5 left-2.5 border border-white/15 bg-black/75 text-[11px] font-medium text-white backdrop-blur-xs">
                <span>{source.label}</span>
                {source.sublabel && (
                  <span className="ml-1.5 text-[10px] text-zinc-300 tabular-nums">
                    {source.sublabel}
                  </span>
                )}
              </Badge>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/55 p-4 select-none dark:bg-zinc-950/90"
      onWheel={handleWheel}
      onPointerDown={startPanDrag}
      onPointerMove={movePanDrag}
      onPointerUp={() => {
        endPanDrag();
        setDraggingSplit(false);
      }}
      onPointerCancel={() => {
        endPanDrag();
        setDraggingSplit(false);
      }}
      onPointerLeave={() => setHoverMetrics(null)}
      onDoubleClick={handleDoubleClick}
    >
      <div
        ref={splitBoxRef}
        onPointerDown={(e) => {
          if (e.button !== 0 || zoom > 1) return;
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDraggingSplit(true);
          updateSplitFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingSplit) {
            updateSplitFromClientX(e.clientX);
          }
          updateHoverMetrics(splitBoxRef.current, viewportRef.current, e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (!draggingSplit) return;
          e.stopPropagation();
          setDraggingSplit(false);
        }}
        onLostPointerCapture={() => setDraggingSplit(false)}
        className={`relative overflow-hidden rounded shadow-lg ring-1 ring-border/50 transition-transform duration-75 motion-reduce:transition-none dark:shadow-2xl dark:ring-white/10 ${
          zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-ew-resize"
        }`}
        style={{
          width: sliderDimensions ? `${sliderDimensions.width}px` : undefined,
          height: sliderDimensions ? `${sliderDimensions.height}px` : undefined,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <img
          src={left.url}
          alt={left.label}
          draggable={false}
          className="block size-full object-contain"
        />
        <img
          src={right.url}
          alt={right.label}
          draggable={false}
          className="pointer-events-none absolute inset-0 block size-full object-contain"
          style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-white/95 shadow-[0_0_8px_rgba(0,0,0,0.85)]"
          style={{ left: `${splitPct}%` }}
        />

        <button
          type="button"
          aria-label="Drag comparison divider. Use arrow keys to adjust."
          onKeyDown={handleDividerKeyDown}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraggingSplit(true);
            updateSplitFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingSplit) return;
            e.stopPropagation();
            updateSplitFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            if (!draggingSplit) return;
            e.stopPropagation();
            setDraggingSplit(false);
          }}
          onLostPointerCapture={() => setDraggingSplit(false)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setSplitPct(50);
          }}
          className={`absolute top-1/2 z-20 flex size-8 -translate-x-1/2 -translate-y-1/2 touch-pan-y items-center justify-center rounded-full border border-white/80 bg-zinc-950/90 text-white shadow-lg transition-transform select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
            draggingSplit ? "scale-110 cursor-grabbing" : "cursor-grab hover:scale-105"
          }`}
          style={{ left: `${splitPct}%`, WebkitUserSelect: "none" }}
        >
          <MoveHorizontal className="size-4" />
        </button>
      </div>

      {loupeEnabled && hoverMetrics && (
        <DualSplitLoupe
          left={{ label: left.label, url: left.url }}
          right={{ label: right.label, url: right.url }}
          containerWidth={hoverMetrics.containerWidth}
          containerHeight={hoverMetrics.containerHeight}
          anchorX={hoverMetrics.anchorX}
          anchorY={hoverMetrics.anchorY}
          imgWidth={hoverMetrics.imgWidth}
          imgHeight={hoverMetrics.imgHeight}
          nx={hoverMetrics.nx}
          ny={hoverMetrics.ny}
          loupeZoom={loupeZoom}
        />
      )}

      <Badge className="pointer-events-none absolute top-3 left-3 border border-white/15 bg-black/75 text-[11px] font-medium text-white backdrop-blur-xs">
        <span>{left.label}</span>
        {left.sublabel && (
          <span className="ml-1.5 text-[10px] text-zinc-300 tabular-nums">{left.sublabel}</span>
        )}
      </Badge>

      <Badge className="pointer-events-none absolute top-3 right-3 border border-white/15 bg-black/75 text-[11px] font-medium text-white backdrop-blur-xs">
        <span>{right.label}</span>
        {right.sublabel && (
          <span className="ml-1.5 text-[10px] text-zinc-300 tabular-nums">{right.sublabel}</span>
        )}
      </Badge>

      {showSliderControl && (
        <div className="absolute bottom-3 left-1/2 z-20 flex w-64 max-w-[80%] -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-black/75 px-3 py-1 backdrop-blur-xs">
          <label htmlFor={sliderInputId} className="sr-only">
            Comparison split position
          </label>
          <input
            id={sliderInputId}
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={splitPct}
            aria-valuetext={`${Math.round(splitPct)}% ${left.label}, ${Math.round(100 - splitPct)}% ${right.label}`}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            onKeyDown={handleSliderKeyDown}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="h-1.5 w-full cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          />
          <span className="w-9 shrink-0 text-right text-[10px] font-medium tabular-nums text-zinc-200">
            {Math.round(splitPct)}%
          </span>
        </div>
      )}
    </div>
  );
}
