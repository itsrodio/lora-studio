import {
  Copy,
  Eye,
  EyeOff,
  Film,
  Gauge,
  Images,
  Play,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFps } from "@/lib/format";

const SPRITE_FRAMES = 10;

interface VideoGalleryCardProps {
  item: DatasetItem;
  isSelected: boolean;
  isActive: boolean;
  isMultiSelected: boolean;
  bulkTargetIds: string[];
  imageRevision: number;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onPlayVideo: (item: DatasetItem) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onSplitScenes?: (itemIds: string[]) => void;
  onResampleFps?: (itemIds: string[]) => void;
  onCaptionVideos?: (itemIds: string[]) => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

export function VideoGalleryCard({
  item,
  isSelected,
  isActive,
  isMultiSelected,
  bulkTargetIds,
  imageRevision,
  onSelect,
  onPlayVideo,
  onExtractKeyframes,
  onSplitScenes,
  onResampleFps,
  onCaptionVideos,
  onToggleExclude,
  onDeleteItems,
}: VideoGalleryCardProps) {
  const [hovered, setHovered] = useState(false);
  const [spriteRequested, setSpriteRequested] = useState(false);
  const [loadedSpriteUrl, setLoadedSpriteUrl] = useState<string | null>(null);
  const [scrubRatio, setScrubRatio] = useState(0);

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
            onDoubleClick={() => onPlayVideo(item)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onPlayVideo(item);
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
        <AspectRatio
          ratio={16 / 9}
          className="relative w-full overflow-hidden bg-muted"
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
            className="block size-full object-cover"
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
              className="pointer-events-none absolute inset-0 bg-no-repeat"
              style={{
                backgroundImage: `url("${spriteSrc}")`,
                backgroundSize: `${SPRITE_FRAMES * 100}% 100%`,
                backgroundPosition: `${bgPosX}% 0%`,
              }}
            />
          )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/70 via-black/25 to-transparent"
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

          {/* Top-right duration / scrub timestamp */}
          <div className="pointer-events-none absolute top-2 right-2">
            <Badge
              title={
                item.is_trimmed
                  ? `Trimmed from ${formatDurationSec(item.duration_sec)} to ${formatDurationSec(displayDurationSec)}`
                  : undefined
              }
              className="h-4.5 gap-1 border-0 bg-black/75 px-1.5 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm"
            >
              {item.is_trimmed ? (
                <Scissors className="size-2.5 text-violet-300" aria-hidden="true" />
              ) : (
                <Film className="size-2.5" aria-hidden="true" />
              )}
              {showScrubOverlay && durationSec > 0
                ? formatDurationSec(scrubRatio * durationSec)
                : formatDurationSec(displayDurationSec)}
            </Badge>
          </div>

          {/* Bottom metadata badges */}
          <div className="pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 flex flex-wrap items-center justify-between gap-1">
            <Badge
              className={`h-4.5 border-0 px-1.5 text-[10px] font-medium tabular-nums backdrop-blur-sm ${
                item.is_low_res ? "bg-amber-500/90 text-zinc-950" : "bg-black/70 text-white"
              }`}
            >
              {item.width}×{item.height}
            </Badge>
            <div className="flex items-center gap-1">
              {item.fps !== null && item.fps !== undefined && item.fps > 0 && (
                <Badge className="h-4.5 border-0 bg-black/70 px-1.5 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm">
                  {formatFps(item.fps)}
                </Badge>
              )}
              {displayFrameCount !== null &&
                displayFrameCount !== undefined &&
                displayFrameCount > 0 && (
                  <Badge className="h-4.5 border-0 bg-violet-600/85 px-1.5 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm">
                    {displayFrameCount}f
                  </Badge>
                )}
              {item.status === "excluded" && (
                <Badge className="h-4.5 border-0 bg-zinc-900/90 px-1.5 text-[10px] text-zinc-300">
                  <EyeOff className="size-2.5" />
                </Badge>
              )}
            </div>
          </div>

          {/* Hover scrub progress line */}
          {hovered && spriteSrc && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/25"
            >
              <div
                className="h-full bg-violet-400"
                style={{ width: `${Math.round(scrubRatio * 100)}%` }}
              />
            </div>
          )}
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

      <ContextMenuContent className="w-52">
        <ContextMenuItem onClick={() => onPlayVideo(item)}>
          <Play />
          Play Clip
        </ContextMenuItem>
        {onExtractKeyframes && (
          <ContextMenuItem onClick={() => onExtractKeyframes(item)}>
            <Images />
            Extract Keyframes...
          </ContextMenuItem>
        )}
        {(onSplitScenes || onResampleFps || onCaptionVideos) && <ContextMenuSeparator />}
        {onSplitScenes && (
          <ContextMenuItem onClick={() => onSplitScenes(bulkTargetIds)}>
            <Scissors />
            {isMultiSelected ? `Scene Split (${bulkTargetIds.length})...` : "Scene Split..."}
          </ContextMenuItem>
        )}
        {onResampleFps && (
          <ContextMenuItem onClick={() => onResampleFps(bulkTargetIds)}>
            <Gauge />
            {isMultiSelected ? `Resample FPS (${bulkTargetIds.length})...` : "Resample FPS..."}
          </ContextMenuItem>
        )}
        {onCaptionVideos && (
          <ContextMenuItem onClick={() => onCaptionVideos(bulkTargetIds)}>
            <Sparkles />
            {isMultiSelected ? `Video Caption (${bulkTargetIds.length})...` : "Video Caption..."}
          </ContextMenuItem>
        )}
        <ContextMenuItem
          disabled={!item.caption.trim()}
          onClick={() => {
            void navigator.clipboard.writeText(item.caption);
            toast.success("Caption copied");
          }}
        >
          <Copy />
          Copy Caption
        </ContextMenuItem>
        {onToggleExclude && (
          <ContextMenuItem onClick={() => onToggleExclude(item)}>
            {item.status === "excluded" ? <Eye /> : <EyeOff />}
            {item.status === "excluded" ? "Include in Training" : "Exclude from Training"}
          </ContextMenuItem>
        )}
        {onDeleteItems && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onClick={() => onDeleteItems(bulkTargetIds)}>
              <Trash2 />
              {isMultiSelected ? `Remove ${bulkTargetIds.length} Clips...` : "Remove Clip..."}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
