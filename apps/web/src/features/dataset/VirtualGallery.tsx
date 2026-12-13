import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  Crop,
  EyeOff,
  FileArchive,
  FolderOpen,
  ImagePlus,
  Maximize2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";

interface VirtualGalleryProps {
  items: DatasetItem[];
  selectedIds: Set<string>;
  activeItemId: string | null;
  imageRevisions?: Record<string, number>;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem) => void;
  onOpenCropper: (item: DatasetItem) => void;
  onPickFiles?: () => void;
  onPickFolder?: () => void;
  importing?: boolean;
}

const GRID_GAP = 12;
const CARD_FOOTER_HEIGHT = 64;

function computeColumns(width: number): number {
  if (width <= 0) return 3;
  if (width < 380) return 1;
  if (width < 560) return 2;
  // Aim for ~190–230px cards, scaling smoothly up to 8 columns on ultrawide displays
  return Math.max(2, Math.min(8, Math.floor((width + GRID_GAP) / 205)));
}

export function VirtualGallery({
  items,
  selectedIds,
  activeItemId,
  imageRevisions,
  onSelect,
  onOpenPhoto,
  onOpenCropper,
  onPickFiles,
  onPickFolder,
  importing = false,
}: VirtualGalleryProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(800);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      // clientWidth excludes scrollbar width
      const next = el.clientWidth;
      if (next > 0) setContainerWidth(next);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [items.length]);

  const columns = useMemo(() => computeColumns(containerWidth), [containerWidth]);

  const estimatedRowHeight = useMemo(() => {
    const usableWidth = Math.max(160, containerWidth - 8); // account for right padding
    const cardWidth = (usableWidth - GRID_GAP * (columns - 1)) / columns;
    return Math.ceil(cardWidth + CARD_FOOTER_HEIGHT + GRID_GAP);
  }, [containerWidth, columns]);

  const rowCount = Math.ceil(items.length / columns);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  // Re-measure virtual rows whenever container width or column count changes
  useEffect(() => {
    virtualizer.measure();
  }, [columns, estimatedRowHeight, virtualizer]);

  if (items.length === 0) {
    return (
      <Empty className="h-full min-h-72 border border-dashed border-border bg-card/30">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ImagePlus />
          </EmptyMedia>
          <EmptyTitle>Drop photos, folders, or archives here</EmptyTitle>
          <EmptyDescription>
            Supports images, entire folders, and <code>.zip</code> / <code>.tar.gz</code> archives.
            Sidecar <code>.txt</code> captions are matched automatically.
          </EmptyDescription>
        </EmptyHeader>
        {(onPickFiles || onPickFolder) && (
          <EmptyContent>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onPickFiles && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={importing}
                  onClick={onPickFiles}
                >
                  <FileArchive className="size-3.5" />
                  Select Files / Archives
                </Button>
              )}
              {onPickFolder && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={importing}
                  onClick={onPickFolder}
                >
                  <FolderOpen className="size-3.5" />
                  Select Folder
                </Button>
              )}
            </div>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="h-full overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
    >
      <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const startIdx = virtualRow.index * columns;
          const rowItems = items.slice(startIdx, startIdx + columns);
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 grid w-full gap-3 pb-3"
              style={{
                transform: `translateY(${virtualRow.start}px)`,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {rowItems.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const isActive = activeItemId === item.id;
                const highLoss = item.crop_loss_pct >= 15;
                const rev = imageRevisions?.[item.id] ?? 0;
                const thumbSrc = `${resolveApiUrl(item.thumb_url)}${rev > 0 ? `?v=${rev}` : ""}`;

                return (
                  <Card
                    key={item.id}
                    size="sm"
                    onClick={(e) =>
                      onSelect(item.id, {
                        multi: e.ctrlKey || e.metaKey,
                        range: e.shiftKey,
                      })
                    }
                    onDoubleClick={() => onOpenPhoto(item)}
                    className={`group relative cursor-pointer gap-0 py-0 transition ${
                      isActive
                        ? "ring-2 ring-primary"
                        : isSelected
                          ? "ring-2 ring-sky-500"
                          : "hover:ring-foreground/30"
                    } ${item.status === "excluded" ? "opacity-50" : ""}`}
                  >
                    <AspectRatio ratio={1} className="relative w-full overflow-hidden bg-muted">
                      <img
                        src={thumbSrc}
                        alt={item.filename}
                        loading="lazy"
                        decoding="async"
                        className="block size-full object-cover transition duration-300 group-hover:scale-[1.02]"
                      />

                      {/* Selection checkbox */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`absolute top-2 left-2 transition ${
                          isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <Checkbox
                          aria-label={`Select ${item.filename}`}
                          checked={isSelected}
                          onCheckedChange={() => onSelect(item.id, { multi: true, range: false })}
                          className="border-white/70 bg-black/50 data-checked:border-sky-500 data-checked:bg-sky-500 data-checked:text-white"
                        />
                      </div>

                      {/* Quick action buttons: Open Photo Studio & Quick Crop */}
                      <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Open ${item.filename}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPhoto(item);
                                }}
                                className="bg-black/60 text-white hover:bg-black/80 hover:text-white"
                              />
                            }
                          >
                            <Maximize2 className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipContent>Open photo editor</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Crop ${item.filename}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenCropper(item);
                                }}
                                className="bg-black/60 text-white hover:bg-black/80 hover:text-white"
                              />
                            }
                          >
                            <Crop className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipContent>Quick crop frame</TooltipContent>
                        </Tooltip>
                      </div>

                      {/* Badges */}
                      <div className="absolute right-1.5 bottom-1.5 left-1.5 flex flex-wrap items-center justify-between gap-1">
                        <Badge className="h-4.5 bg-black/70 px-1.5 text-[10px] text-white backdrop-blur-sm">
                          {item.width}×{item.height}
                        </Badge>
                        <div className="flex items-center gap-1">
                          {item.crop && (
                            <Badge className="h-4.5 bg-sky-600/90 px-1.5 text-[10px] text-white">
                              Cropped
                            </Badge>
                          )}
                          {highLoss && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Badge className="h-4.5 bg-amber-500/90 px-1.5 text-[10px] text-black" />
                                }
                              >
                                <AlertTriangle className="size-2.5" />
                                {item.crop_loss_pct}%
                              </TooltipTrigger>
                              <TooltipContent>
                                Estimated {item.crop_loss_pct}% area cropped for bucket{" "}
                                {item.bucket_label}
                              </TooltipContent>
                            </Tooltip>
                          )}
                          {item.status === "excluded" && (
                            <Badge className="h-4.5 bg-zinc-900/90 px-1.5 text-[10px] text-zinc-300">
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
                  </Card>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
