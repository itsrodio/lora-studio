import { Check, Scissors, Undo2 } from "lucide-react";
import type { PointerEvent, RefObject } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ResizeHandle } from "@/features/dataset/photo-detail/photoCropGeometry";
import type { CropBox, DatasetItem } from "@/lib/api";

interface PhotoCropCanvasProps {
  stageViewportRef: RefObject<HTMLDivElement | null>;
  cropStageRef: RefObject<HTMLDivElement | null>;
  fittedDimensions: { width: number; height: number } | null;
  imageUrl: string;
  item: DatasetItem;
  crop: CropBox;
  cropPxW: number;
  cropPxH: number;
  savingCrop: boolean;
  transforming: boolean;
  onStartCropMove: (e: PointerEvent<HTMLDivElement>) => void;
  onStartCropResize: (handle: ResizeHandle, e: PointerEvent<HTMLDivElement>) => void;
  onCropPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onCropPointerUp: () => void;
  onClearCropFrame: () => Promise<void>;
  onRequestApplyCrop: () => void;
  onSaveCropFrame: () => Promise<void>;
}

export function PhotoCropCanvas({
  stageViewportRef,
  cropStageRef,
  fittedDimensions,
  imageUrl,
  item,
  crop,
  cropPxW,
  cropPxH,
  savingCrop,
  transforming,
  onStartCropMove,
  onStartCropResize,
  onCropPointerMove,
  onCropPointerUp,
  onClearCropFrame,
  onRequestApplyCrop,
  onSaveCropFrame,
}: PhotoCropCanvasProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/55 dark:bg-zinc-950/90">
      <div
        ref={stageViewportRef}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
      >
        <div
          ref={cropStageRef}
          className="relative select-none"
          style={
            fittedDimensions
              ? {
                  width: `${fittedDimensions.width}px`,
                  height: `${fittedDimensions.height}px`,
                }
              : undefined
          }
        >
          <img
            src={imageUrl}
            alt={item.filename}
            draggable={false}
            className={
              fittedDimensions
                ? "block size-full rounded-xs object-contain"
                : "block max-h-[58dvh] max-w-full rounded-xs object-contain"
            }
          />

          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xs">
            <div
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
              }}
              className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]"
            />
          </div>

          <div
            onPointerDown={onStartCropMove}
            onPointerMove={onCropPointerMove}
            onPointerUp={onCropPointerUp}
            onPointerCancel={onCropPointerUp}
            style={{
              left: `${crop.x * 100}%`,
              top: `${crop.y * 100}%`,
              width: `${crop.width * 100}%`,
              height: `${crop.height * 100}%`,
            }}
            className="absolute cursor-grab border-2 border-primary active:cursor-grabbing"
          >
            <div className="pointer-events-none grid size-full grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }).map((_, idx) => (
                <div key={idx} className="border border-white/20" />
              ))}
            </div>

            {(["nw", "ne", "sw", "se"] as const).map((handle) => {
              const posClass =
                handle === "nw"
                  ? "-top-3 -left-3 cursor-nwse-resize"
                  : handle === "ne"
                    ? "-top-3 -right-3 cursor-nesw-resize"
                    : handle === "sw"
                      ? "-bottom-3 -left-3 cursor-nesw-resize"
                      : "-bottom-3 -right-3 cursor-nwse-resize";
              return (
                <div
                  key={handle}
                  onPointerDown={(e) => onStartCropResize(handle, e)}
                  onPointerMove={onCropPointerMove}
                  onPointerUp={onCropPointerUp}
                  onPointerCancel={onCropPointerUp}
                  className={`absolute flex size-6 items-center justify-center ${posClass}`}
                >
                  <span className="size-3 rounded-[3px] border border-zinc-950 bg-primary shadow-sm" />
                </div>
              );
            })}

            {(["n", "s", "w", "e"] as const).map((handle) => {
              const isHorizontal = handle === "n" || handle === "s";
              const posClass =
                handle === "n"
                  ? "-top-3 left-1/2 -translate-x-1/2 cursor-ns-resize"
                  : handle === "s"
                    ? "-bottom-3 left-1/2 -translate-x-1/2 cursor-ns-resize"
                    : handle === "w"
                      ? "top-1/2 -left-3 -translate-y-1/2 cursor-ew-resize"
                      : "top-1/2 -right-3 -translate-y-1/2 cursor-ew-resize";
              return (
                <div
                  key={handle}
                  onPointerDown={(e) => onStartCropResize(handle, e)}
                  onPointerMove={onCropPointerMove}
                  onPointerUp={onCropPointerUp}
                  onPointerCancel={onCropPointerUp}
                  className={`absolute flex size-6 items-center justify-center ${posClass}`}
                >
                  <span
                    className={`rounded-full border border-zinc-950 bg-primary shadow-sm ${
                      isHorizontal ? "h-1.5 w-5" : "h-5 w-1.5"
                    }`}
                  />
                </div>
              );
            })}

            <Badge className="pointer-events-none absolute right-1.5 bottom-1.5 h-4.5 border-0 bg-black/80 px-1.5 text-[10px] font-medium tabular-nums text-primary backdrop-blur-xs">
              {cropPxW}×{cropPxH}px ({crop.aspect_label ?? "Free"})
            </Badge>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card/80 px-3 py-2">
        <div className="text-xs tabular-nums text-muted-foreground">
          {item.width}×{item.height} →{" "}
          <span className="font-medium text-foreground">
            {cropPxW}×{cropPxH}px
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {item.crop && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={savingCrop || transforming}
              onClick={() => void onClearCropFrame()}
            >
              <Undo2 className="size-3" />
              Clear Frame
            </Button>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={savingCrop || transforming}
                  onClick={onRequestApplyCrop}
                />
              }
            >
              <Scissors className="size-3" />
              Crop Image File...
            </TooltipTrigger>
            <TooltipContent>
              Permanently overwrite the image file on disk with this crop
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  disabled={savingCrop || transforming}
                  onClick={() => void onSaveCropFrame()}
                />
              }
            >
              <Check className="size-3" />
              {savingCrop ? "Saving..." : "Save Crop Frame"}
            </TooltipTrigger>
            <TooltipContent>
              Non-destructive crop used by VLM Auto-Tag, Buckets, Export, and Training
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
