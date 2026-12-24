import { cn } from "cn";
import { AlertTriangle, EyeOff } from "lucide-react";
import { getModalityTheme } from "@/lib/modality-theme";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type DatasetItem, type ImageTransformRequest, resolveApiUrl } from "@/lib/api";
import { GalleryItemFooter } from "./GalleryItemFooter";
import { GalleryPhotoContextMenu } from "./GalleryPhotoContextMenu";
import { GallerySelectionCheckbox } from "./GallerySelectionCheckbox";
import type { GalleryAspectMode, GalleryDisplayMode } from "./galleryTypes";

interface GalleryPhotoCardProps {
  item: DatasetItem;
  isSelected: boolean;
  isActive: boolean;
  isFocusable: boolean;
  colIndex: number;
  hasAnySelection: boolean;
  isMultiSelected: boolean;
  bulkTargetIds: string[];
  imageRevision: number;
  displayMode: GalleryDisplayMode;
  aspectMode: GalleryAspectMode;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: "view" | "crop") => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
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
  isFocusable,
  colIndex,
  hasAnySelection,
  isMultiSelected,
  bulkTargetIds,
  imageRevision,
  displayMode,
  aspectMode,
  onSelect,
  onOpenPhoto,
  onToggleExclude,
  onToggleExcludeItems,
  onTransformImage,
  onAutotagItems,
  onAutoCropItems,
  onUpscaleItems,
  onDeleteItems,
}: GalleryPhotoCardProps) {
  const highLoss = item.crop_loss_pct >= 15;
  const isExcluded = item.status === "excluded";
  const thumbSrc = `${resolveApiUrl(item.thumb_url)}${imageRevision > 0 ? `?v=${imageRevision}` : ""}`;

  const warnings: string[] = [];
  if (item.is_low_res) warnings.push(`Low resolution (${item.width}×${item.height})`);
  if (item.is_blurry) warnings.push(`Soft focus (score ${Math.round(item.blur_score ?? 0)})`);
  if (highLoss) {
    warnings.push(`${item.crop_loss_pct}% area cropped for bucket ${item.bucket_label}`);
  }

  const ringClass = isActive
    ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
    : isSelected
      ? "ring-2 ring-primary/70 ring-offset-2 ring-offset-background"
      : "ring-1 ring-inset ring-foreground/10 group-hover:ring-foreground/25";

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            role="gridcell"
            data-gallery-item-id={item.id}
            aria-colindex={colIndex}
            aria-selected={isSelected}
            tabIndex={isFocusable ? 0 : -1}
            onClick={(e) =>
              onSelect(item.id, {
                multi: e.ctrlKey || e.metaKey,
                range: e.shiftKey,
              })
            }
            onDoubleClick={() => onOpenPhoto(item)}
            className="group relative flex cursor-pointer flex-col outline-none select-none"
          />
        }
      >
        <div
          className={`relative w-full overflow-hidden rounded-md transition-[box-shadow,transform] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-primary group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background ${
            aspectMode === "fit" ? "bg-muted/45 dark:bg-zinc-900/75" : "bg-muted/35"
          } ${ringClass}`}
        >
          <AspectRatio ratio={1} className="relative w-full overflow-hidden">
            <img
              src={thumbSrc}
              alt={item.filename}
              loading="lazy"
              decoding="async"
              draggable={false}
              className={`block size-full transition-[transform,opacity,filter] duration-200 motion-reduce:transition-none ${
                aspectMode === "fit"
                  ? "object-contain p-1"
                  : "object-cover group-hover:scale-[1.02]"
              } ${isExcluded ? "opacity-40 grayscale group-hover:opacity-65" : ""}`}
            />

            <GallerySelectionCheckbox
              checked={isSelected}
              visible={isSelected || hasAnySelection}
              label={`Select ${item.filename}`}
              onToggle={() => onSelect(item.id, { multi: true, range: false })}
            />

            {/* Top-right: persistent only for critical/excluded state */}
            {isExcluded ? (
              <div
                title="Excluded from training"
                className="pointer-events-none absolute top-2 right-2 flex h-5 items-center gap-1 rounded-full bg-black/65 px-1.5 text-[10px] font-medium text-white/90 backdrop-blur-md"
              >
                <EyeOff className="size-3" aria-hidden="true" />
              </div>
            ) : warnings.length > 0 ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      data-gallery-interactive="true"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      aria-label={warnings.join(". ")}
                      className="absolute top-2 right-2 z-10 flex size-5 items-center justify-center rounded-full bg-black/55 text-amber-400 backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100"
                    >
                      <AlertTriangle className="size-3" aria-hidden="true" />
                    </span>
                  }
                />
                <TooltipContent className="space-y-0.5 text-xs">
                  {warnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </TooltipContent>
              </Tooltip>
            ) : null}

            {/* Hover-only metadata overlay */}
            <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] leading-none font-medium tabular-nums backdrop-blur-md ${
                  item.is_low_res ? "bg-amber-500/90 text-zinc-950" : "bg-black/65 text-white/90"
                }`}
              >
                {item.width}×{item.height}
              </span>
              <div className="flex items-center gap-1">
                {item.is_blurry && (
                  <span className="rounded bg-rose-500/90 px-1.5 py-0.5 text-[10px] leading-none font-medium text-white backdrop-blur-md">
                    Soft
                  </span>
                )}
                {item.crop && (
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] leading-none font-medium backdrop-blur-md",
                      getModalityTheme("image").solidBadgeClass,
                    )}
                  >
                    Cropped
                  </span>
                )}
                {highLoss && (
                  <span className="rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] leading-none font-medium text-zinc-950 tabular-nums backdrop-blur-md">
                    {item.crop_loss_pct}%
                  </span>
                )}
              </div>
            </div>
          </AspectRatio>
        </div>

        <GalleryItemFooter
          filename={item.filename}
          caption={item.caption}
          displayMode={displayMode}
          isSelected={isSelected}
          isActive={isActive}
          isExcluded={isExcluded}
        />
      </ContextMenuTrigger>

      <GalleryPhotoContextMenu
        item={item}
        isSelected={isSelected}
        isMultiSelected={isMultiSelected}
        bulkTargetIds={bulkTargetIds}
        onSelect={onSelect}
        onOpenPhoto={onOpenPhoto}
        onToggleExclude={onToggleExclude}
        onToggleExcludeItems={onToggleExcludeItems}
        onTransformImage={onTransformImage}
        onAutotagItems={onAutotagItems}
        onAutoCropItems={onAutoCropItems}
        onUpscaleItems={onUpscaleItems}
        onDeleteItems={onDeleteItems}
      />
    </ContextMenu>
  );
}
