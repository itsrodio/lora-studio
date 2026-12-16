import { EyeOff } from "lucide-react";
import type { PointerEvent, RefObject, WheelEvent } from "react";
import { Badge } from "@/components/ui/badge";
import type { DatasetItem } from "@/lib/api";

interface PhotoViewCanvasProps {
  stageViewportRef: RefObject<HTMLDivElement | null>;
  fittedDimensions: { width: number; height: number } | null;
  imageUrl: string;
  item: DatasetItem;
  zoom: number;
  pan: { x: number; y: number };
  showCropOverlay: boolean;
  onWheel: (e: WheelEvent<HTMLDivElement>) => void;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onDoubleClick: () => void;
}

export function PhotoViewCanvas({
  stageViewportRef,
  fittedDimensions,
  imageUrl,
  item,
  zoom,
  pan,
  showCropOverlay,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onDoubleClick,
}: PhotoViewCanvasProps) {
  return (
    <div
      ref={stageViewportRef}
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-zinc-950/85 p-4 select-none"
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
    >
      <div
        className={`relative overflow-hidden rounded shadow-2xl transition-transform duration-75 motion-reduce:transition-none ${
          zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
        }`}
        style={{
          width: fittedDimensions ? `${fittedDimensions.width}px` : undefined,
          height: fittedDimensions ? `${fittedDimensions.height}px` : undefined,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <img
          src={imageUrl}
          alt={item.filename}
          draggable={false}
          className={
            fittedDimensions
              ? "block size-full object-contain"
              : "block max-h-[65dvh] max-w-full object-contain"
          }
        />
        {item.crop && showCropOverlay && (
          <div
            style={{
              left: `${item.crop.x * 100}%`,
              top: `${item.crop.y * 100}%`,
              width: `${item.crop.width * 100}%`,
              height: `${item.crop.height * 100}%`,
            }}
            className="pointer-events-none absolute border-2 border-dashed border-primary/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
          >
            <Badge className="absolute right-1.5 bottom-1.5 h-4.5 border-0 bg-black/80 px-1.5 text-[10px] font-medium tabular-nums text-primary">
              Crop {Math.round(item.width * item.crop.width)}×
              {Math.round(item.height * item.crop.height)}
            </Badge>
          </div>
        )}
      </div>

      {item.status === "excluded" && (
        <Badge className="absolute top-3 left-3 border-0 bg-zinc-900/90 text-zinc-200">
          <EyeOff className="size-3" />
          Excluded from training
        </Badge>
      )}
    </div>
  );
}
