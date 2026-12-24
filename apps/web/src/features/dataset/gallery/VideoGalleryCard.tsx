import { EyeOff, Scissors } from "lucide-react";
import { useState } from "react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFps } from "@/lib/format";
import { GalleryItemFooter } from "./GalleryItemFooter";
import { GallerySelectionCheckbox } from "./GallerySelectionCheckbox";
import type { GalleryDisplayMode } from "./galleryTypes";
import { GalleryVideoContextMenu } from "./GalleryVideoContextMenu";

const SPRITE_FRAMES = 10;

interface VideoGalleryCardProps {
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
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onPlayVideo: (item: DatasetItem) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onSplitScenes?: (itemIds: string[]) => void;
  onResampleFps?: (itemIds: string[]) => void;
  onCaptionVideos?: (itemIds: string[]) => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

export function VideoGalleryCard({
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
  onSelect,
  onPlayVideo,
  onExtractKeyframes,
  onSplitScenes,
  onResampleFps,
  onCaptionVideos,
  onToggleExclude,
  onToggleExcludeItems,
  onDeleteItems,
}: VideoGalleryCardProps) {
  const [hovered, setHovered] = useState(false);
  const [spriteRequested, setSpriteRequested] = useState(false);
  const [loadedSpriteUrl, setLoadedSpriteUrl] = useState<string | null>(null);
  const [scrubRatio, setScrubRatio] = useState(0);

  const isExcluded = item.status === "excluded";
  const revisionQuery = imageRevision > 0 ? `?v=${imageRevision}` : "";
  const thumbSrc = `${resolveApiUrl(item.thumb_url)}${revisionQuery}`;
  const spriteSrc = item.sprite_url ? `${resolveApiUrl(item.sprite_url)}${revisionQuery}` : null;
  const spriteLoaded = Boolean(spriteSrc && loadedSpriteUrl === spriteSrc);
  const durationSec = item.duration_sec ?? 0;
  const displayDurationSec = item.effective_duration_sec ?? item.duration_sec;
  const displayFrameCount = item.effective_frame_count ?? item.frame_count;
  const frameIdx = Math.min(SPRITE_FRAMES - 1, Math.floor(scrubRatio * SPRITE_FRAMES));
  const bgPosX = (frameIdx / Math.max(1, SPRITE_FRAMES - 1)) * 100;
  const showScrubOverlay = hovered && spriteLoaded && Boolean(spriteSrc);

  const metaParts = [`${item.width}×${item.height}`];
  if (item.fps !== null && item.fps !== undefined && item.fps > 0) {
    metaParts.push(formatFps(item.fps));
  }
  if (displayFrameCount !== null && displayFrameCount !== undefined && displayFrameCount > 0) {
    metaParts.push(`${displayFrameCount}f`);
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
            onDoubleClick={() => onPlayVideo(item)}
            className="group relative flex cursor-pointer flex-col outline-none select-none"
          />
        }
      >
        <div
          className={`relative w-full overflow-hidden rounded-md bg-muted/35 transition-[box-shadow,transform] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-primary group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background ${ringClass}`}
        >
          <AspectRatio
            ratio={16 / 9}
            className="relative w-full overflow-hidden"
            onPointerEnter={() => {
              setHovered(true);
              if (spriteSrc) setSpriteRequested(true);
            }}
            onPointerLeave={() => {
              setHovered(false);
              setScrubRatio(0);
            }}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const next = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setScrubRatio(next);
            }}
          >
            <img
              src={thumbSrc}
              alt={item.filename}
              loading="lazy"
              decoding="async"
              draggable={false}
              className={`block size-full object-cover transition-[opacity,filter] duration-200 motion-reduce:transition-none ${
                isExcluded ? "opacity-40 grayscale group-hover:opacity-65" : ""
              }`}
            />

            {spriteRequested && spriteSrc && !spriteLoaded && (
              <img
                key={spriteSrc}
                src={spriteSrc}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute size-px opacity-0"
                onLoad={() => setLoadedSpriteUrl(spriteSrc)}
              />
            )}

            {showScrubOverlay && spriteSrc && (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 bg-no-repeat transition-[opacity,filter] duration-150 ${
                  isExcluded ? "opacity-45 grayscale" : ""
                }`}
                style={{
                  backgroundImage: `url("${spriteSrc}")`,
                  backgroundSize: `${SPRITE_FRAMES * 100}% 100%`,
                  backgroundPosition: `${bgPosX}% 0%`,
                }}
              />
            )}

            <GallerySelectionCheckbox
              checked={isSelected}
              visible={isSelected || hasAnySelection}
              label={`Select ${item.filename}`}
              onToggle={() => onSelect(item.id, { multi: true, range: false })}
            />

            {isExcluded && (
              <div
                title="Excluded from training"
                className="pointer-events-none absolute top-2 right-2 flex h-5 items-center rounded-full bg-black/65 px-1.5 text-[10px] font-medium text-white/90 backdrop-blur-md"
              >
                <EyeOff className="size-3" aria-hidden="true" />
              </div>
            )}

            {/* Hover-only technical metadata pill (bottom-left) */}
            <div className="pointer-events-none absolute bottom-2 left-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <span
                className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] leading-none font-medium tabular-nums backdrop-blur-md ${
                  item.is_low_res ? "bg-black/70 text-amber-300" : "bg-black/65 text-white/90"
                }`}
              >
                {metaParts.join(" · ")}
              </span>
            </div>

            {/* Single calm persistent duration pill (bottom-right) */}
            <div className="pointer-events-none absolute right-2 bottom-2">
              <span
                title={
                  item.is_trimmed
                    ? `Trimmed from ${formatDurationSec(item.duration_sec)} to ${formatDurationSec(displayDurationSec)}`
                    : undefined
                }
                className="inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] leading-none font-medium text-white/95 tabular-nums backdrop-blur-md"
              >
                {item.is_trimmed && (
                  <Scissors className="size-2.5 text-white/80" aria-hidden="true" />
                )}
                {showScrubOverlay && durationSec > 0
                  ? formatDurationSec(scrubRatio * durationSec)
                  : formatDurationSec(displayDurationSec)}
              </span>
            </div>

            {/* Hover scrub progress line */}
            {hovered && spriteSrc && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/20"
              >
                <div
                  className="h-full bg-white/90"
                  style={{ width: `${Math.round(scrubRatio * 100)}%` }}
                />
              </div>
            )}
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

      <GalleryVideoContextMenu
        item={item}
        isSelected={isSelected}
        isMultiSelected={isMultiSelected}
        bulkTargetIds={bulkTargetIds}
        onSelect={onSelect}
        onPlayVideo={onPlayVideo}
        onExtractKeyframes={onExtractKeyframes}
        onSplitScenes={onSplitScenes}
        onResampleFps={onResampleFps}
        onCaptionVideos={onCaptionVideos}
        onToggleExclude={onToggleExclude}
        onToggleExcludeItems={onToggleExcludeItems}
        onDeleteItems={onDeleteItems}
      />
    </ContextMenu>
  );
}
