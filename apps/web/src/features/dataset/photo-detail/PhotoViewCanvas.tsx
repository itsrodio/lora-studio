import { ChevronLeft, ChevronRight, EyeOff } from "lucide-react";
import type { PointerEvent, RefObject, WheelEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DatasetItem } from "@/lib/api";

interface PhotoViewCanvasProps {
  stageViewportRef: RefObject<HTMLDivElement | null>;
  fittedDimensions: { width: number; height: number } | null;
  imageUrl: string;
  item: DatasetItem;
  zoom: number;
  pan: { x: number; y: number };
  showCropOverlay: boolean;
  prevItemId?: string | null;
  nextItemId?: string | null;
  onSelectPhoto?: (itemId: string) => void;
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
  prevItemId,
  nextItemId,
  onSelectPhoto,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onDoubleClick,
}: PhotoViewCanvasProps) {
  return (
    <div
      ref={stageViewportRef}
      className="group/stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/55 p-4 select-none dark:bg-zinc-950/85"
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div
        onDoubleClick={onDoubleClick}
        className={`relative overflow-hidden rounded shadow-lg ring-1 ring-border/50 transition-transform duration-75 motion-reduce:transition-none dark:shadow-2xl dark:ring-white/10 ${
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

      {onSelectPhoto && prevItemId && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          aria-label="Previous photo"
          title="Previous photo (←)"
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => onSelectPhoto(prevItemId)}
          className="absolute inset-y-0 left-3 z-10 my-auto size-9 rounded-lg border border-border/60 bg-background/75 text-foreground opacity-75 shadow-md backdrop-blur-md transition-[opacity,background-color,border-color] duration-150 group-hover/stage:opacity-100 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary active:border-primary/60 active:bg-primary/20"
        >
          <ChevronLeft className="size-5" />
        </Button>
      )}

      {onSelectPhoto && nextItemId && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          aria-label="Next photo"
          title="Next photo (→)"
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => onSelectPhoto(nextItemId)}
          className="absolute inset-y-0 right-3 z-10 my-auto size-9 rounded-lg border border-border/60 bg-background/75 text-foreground opacity-75 shadow-md backdrop-blur-md transition-[opacity,background-color,border-color] duration-150 group-hover/stage:opacity-100 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary active:border-primary/60 active:bg-primary/20"
        >
          <ChevronRight className="size-5" />
        </Button>
      )}

      {item.status === "excluded" && (
        <Badge className="absolute top-3 left-3 border-0 bg-zinc-900/90 text-zinc-200">
          <EyeOff className="size-3" />
          Excluded from training
        </Badge>
      )}
    </div>
  );
}
