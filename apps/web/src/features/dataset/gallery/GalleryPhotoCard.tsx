import { AlertTriangle, EyeOff } from "lucide-react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type DatasetItem, type ImageTransformRequest, resolveApiUrl } from "@/lib/api";
import { GalleryPhotoContextMenu } from "./GalleryPhotoContextMenu";

interface GalleryPhotoCardProps {
  item: DatasetItem;
  isSelected: boolean;
  isActive: boolean;
  isMultiSelected: boolean;
  bulkTargetIds: string[];
  imageRevision: number;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: "view" | "crop") => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onTransformImage?: (itemId: string, req: ImageTransformRequest) => void;
  onAutotagItems?: (itemIds: string[]) => void;
  onAutoCropItems?: (itemIds: string[]) => void;
  onUpscaleItems?: (itemIds: string[]) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

export function GalleryPhotoCard({
  item,
  isSelected,
  isActive,
  isMultiSelected,
  bulkTargetIds,
  imageRevision,
  onSelect,
  onOpenPhoto,
  onToggleExclude,
  onTransformImage,
  onAutotagItems,
  onAutoCropItems,
  onUpscaleItems,
  onDeleteItems,
}: GalleryPhotoCardProps) {
  const highLoss = item.crop_loss_pct >= 15;
  const thumbSrc = `${resolveApiUrl(item.thumb_url)}${imageRevision > 0 ? `?v=${imageRevision}` : ""}`;

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Card
            size="sm"
            tabIndex={0}
            aria-selected={isSelected}
            onClick={(e) =>
              onSelect(item.id, {
                multi: e.ctrlKey || e.metaKey,
                range: e.shiftKey,
              })
            }
            onDoubleClick={() => onOpenPhoto(item)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onOpenPhoto(item);
              } else if (e.key === " ") {
                e.preventDefault();
                onSelect(item.id, { multi: true, range: false });
              }
            }}
            className={`group relative cursor-pointer gap-0 py-0 transition-[box-shadow,opacity,transform] duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
              isActive
                ? "ring-2 ring-primary shadow-sm"
                : isSelected
                  ? "ring-2 ring-primary/65"
                  : "ring-1 ring-border hover:ring-foreground/30"
            } ${item.status === "excluded" ? "opacity-50" : ""}`}
          />
        }
      >
        <AspectRatio ratio={1} className="relative w-full overflow-hidden bg-muted">
          <img
            src={thumbSrc}
            alt={item.filename}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="block size-full object-cover transition-transform duration-300 motion-reduce:transition-none group-hover:scale-[1.02]"
          />

          {/* Subtle scrim so badges stay legible over bright photos */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/55 via-black/15 to-transparent"
          />

          {/* Selection checkbox */}
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`absolute top-2 left-2 z-10 transition-opacity duration-150 ${
              isSelected
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
            }`}
          >
            <Checkbox
              aria-label={`Select ${item.filename}`}
              checked={isSelected}
              onCheckedChange={() => onSelect(item.id, { multi: true, range: false })}
              className="size-5 rounded-md border-[1.5px] border-white/85 bg-black/55 shadow-sm backdrop-blur-sm hover:border-white hover:bg-black/75 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/60 data-checked:border-primary data-checked:bg-primary data-checked:text-zinc-950 data-checked:shadow-md dark:bg-black/55 dark:hover:bg-black/75 dark:data-checked:border-primary dark:data-checked:bg-primary dark:data-checked:text-zinc-950"
            />
          </div>

          {/* Badges */}
          <div className="pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 flex flex-wrap items-center justify-between gap-1">
            <Badge
              className={`h-4.5 border-0 px-1.5 text-[10px] font-medium tabular-nums backdrop-blur-sm ${
                item.is_low_res ? "bg-amber-500/90 text-zinc-950" : "bg-black/70 text-white"
              }`}
            >
              {item.width}×{item.height}
            </Badge>
            <div className="flex items-center gap-1">
              {item.is_blurry && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Badge className="pointer-events-auto h-4.5 border-0 bg-rose-500/90 px-1.5 text-[10px] font-medium text-white" />
                    }
                  >
                    Soft
                  </TooltipTrigger>
                  <TooltipContent>
                    Low sharpness score ({Math.round(item.blur_score ?? 0)})
                  </TooltipContent>
                </Tooltip>
              )}
              {item.crop && (
                <Badge className="h-4.5 border-0 bg-primary/90 px-1.5 text-[10px] font-medium text-zinc-950">
                  Cropped
                </Badge>
              )}
              {highLoss && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Badge className="pointer-events-auto h-4.5 border-0 bg-amber-500/95 px-1.5 text-[10px] font-medium text-zinc-950" />
                    }
                  >
                    <AlertTriangle className="size-2.5" />
                    {item.crop_loss_pct}%
                  </TooltipTrigger>
                  <TooltipContent>
                    Estimated {item.crop_loss_pct}% area cropped for bucket {item.bucket_label}
                  </TooltipContent>
                </Tooltip>
              )}
              {item.status === "excluded" && (
                <Badge className="h-4.5 border-0 bg-zinc-900/90 px-1.5 text-[10px] text-zinc-300">
                  <EyeOff className="size-2.5" />
                </Badge>
              )}
            </div>
          </div>
        </AspectRatio>

        <div className="flex h-16 flex-col justify-between p-2">
          <div className="truncate text-xs font-medium" title={item.filename}>
            {item.filename}
          </div>
          <p
            className={`mt-0.5 line-clamp-2 text-[11px] leading-snug ${
              item.caption ? "text-muted-foreground" : "italic text-amber-500/80"
            }`}
          >
            {item.caption || "No caption yet"}
          </p>
        </div>
      </ContextMenuTrigger>

      <GalleryPhotoContextMenu
        item={item}
        isSelected={isSelected}
        isMultiSelected={isMultiSelected}
        bulkTargetIds={bulkTargetIds}
        onSelect={onSelect}
        onOpenPhoto={onOpenPhoto}
        onToggleExclude={onToggleExclude}
        onTransformImage={onTransformImage}
        onAutotagItems={onAutotagItems}
        onAutoCropItems={onAutoCropItems}
        onUpscaleItems={onUpscaleItems}
        onDeleteItems={onDeleteItems}
      />
    </ContextMenu>
  );
}
