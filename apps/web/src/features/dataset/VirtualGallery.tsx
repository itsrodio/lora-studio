import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  BarChart3,
  CheckSquare,
  Copy,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileText,
  FlipHorizontal,
  FlipVertical,
  FolderOpen,
  ImagePlus,
  Maximize2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type DatasetItem, type ImageTransformRequest, resolveApiUrl } from "@/lib/api";

export type PhotoOpenMode = "view" | "crop";

interface VirtualGalleryProps {
  items: DatasetItem[];
  selectedIds: Set<string>;
  activeItemId: string | null;
  imageRevisions?: Record<string, number>;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: PhotoOpenMode) => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onTransformImage?: (itemId: string, req: ImageTransformRequest) => void;
  onAutotagItems?: (itemIds: string[]) => void;
  onAutoCropItems?: (itemIds: string[]) => void;
  onUpscaleItems?: (itemIds: string[]) => void;
  onExportDataset?: () => void;
  onDeleteItems?: (itemIds: string[]) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onRefresh?: () => void;
  onSwitchToBuckets?: () => void;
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
  onToggleExclude,
  onTransformImage,
  onAutotagItems,
  onAutoCropItems,
  onUpscaleItems,
  onExportDataset,
  onDeleteItems,
  onSelectAll,
  onClearSelection,
  onRefresh,
  onSwitchToBuckets,
  onPickFiles,
  onPickFolder,
  importing = false,
}: VirtualGalleryProps) {
  "use no memo";
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentWidth, setContentWidth] = useState(800);

  useEffect(() => {
    const el = contentRef.current ?? scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 0) setContentWidth(next);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [items.length]);

  const columns = useMemo(() => computeColumns(contentWidth), [contentWidth]);

  const estimatedRowHeight = useMemo(() => {
    const usableWidth = Math.max(160, contentWidth);
    const cardWidth = (usableWidth - GRID_GAP * (columns - 1)) / columns;
    return Math.ceil(cardWidth + CARD_FOOTER_HEIGHT + GRID_GAP);
  }, [contentWidth, columns]);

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

  const galleryBgMenuContent = (
    <ContextMenuContent className="w-52">
      {onPickFiles && (
        <ContextMenuItem disabled={importing} onClick={onPickFiles}>
          <FileArchive />
          Import Files &amp; Archives...
        </ContextMenuItem>
      )}
      {onPickFolder && (
        <ContextMenuItem disabled={importing} onClick={onPickFolder}>
          <FolderOpen />
          Import Folder...
        </ContextMenuItem>
      )}
      {(onPickFiles || onPickFolder) && <ContextMenuSeparator />}
      {onAutotagItems && (
        <ContextMenuItem disabled={items.length === 0} onClick={() => onAutotagItems([])}>
          <Sparkles />
          VLM Auto-Tag Dataset...
        </ContextMenuItem>
      )}
      {onExportDataset && (
        <ContextMenuItem disabled={items.length === 0} onClick={onExportDataset}>
          <Download />
          Export Dataset...
        </ContextMenuItem>
      )}
      {onSelectAll && (
        <ContextMenuItem
          disabled={items.length === 0 || selectedIds.size === items.length}
          onClick={onSelectAll}
        >
          <CheckSquare />
          Select All ({items.length})
        </ContextMenuItem>
      )}
      {onClearSelection && (
        <ContextMenuItem disabled={selectedIds.size === 0} onClick={onClearSelection}>
          <X />
          Clear Selection
        </ContextMenuItem>
      )}
      {(onSwitchToBuckets || onRefresh) && <ContextMenuSeparator />}
      {onSwitchToBuckets && (
        <ContextMenuItem onClick={onSwitchToBuckets}>
          <BarChart3 />
          Inspect Buckets View
        </ContextMenuItem>
      )}
      {onRefresh && (
        <ContextMenuItem onClick={onRefresh}>
          <RefreshCw />
          Refresh Dataset
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  );

  if (items.length === 0) {
    return (
      <ContextMenu>
        <ContextMenuTrigger className="block h-full p-3 sm:p-4">
          <Empty className="h-full min-h-72 border border-dashed border-border bg-card/30">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ImagePlus />
              </EmptyMedia>
              <EmptyTitle>Drop photos, folders, or archives here</EmptyTitle>
              <EmptyDescription>
                Supports images, entire folders, and <code>.zip</code> / <code>.tar.gz</code>{" "}
                archives. Sidecar <code>.txt</code> captions are matched automatically.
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
        </ContextMenuTrigger>
        {galleryBgMenuContent}
      </ContextMenu>
    );
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            ref={scrollRef}
            className="h-full overflow-y-auto overscroll-contain p-3 sm:p-4 [scrollbar-gutter:stable]"
          />
        }
      >
        <div
          ref={contentRef}
          className="relative w-full"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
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
                  const isMultiSelected = isSelected && selectedIds.size > 1;
                  const bulkTargetIds = isMultiSelected ? Array.from(selectedIds) : [item.id];

                  return (
                    <ContextMenu key={item.id}>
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
                              onCheckedChange={() =>
                                onSelect(item.id, { multi: true, range: false })
                              }
                              className="size-5 rounded-md border-[1.5px] border-white/85 bg-black/55 shadow-sm backdrop-blur-sm hover:border-white hover:bg-black/75 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/60 data-checked:border-primary data-checked:bg-primary data-checked:text-zinc-950 data-checked:shadow-md dark:bg-black/55 dark:hover:bg-black/75 dark:data-checked:border-primary dark:data-checked:bg-primary dark:data-checked:text-zinc-950"
                            />
                          </div>

                          {/* Badges */}
                          <div className="pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 flex flex-wrap items-center justify-between gap-1">
                            <Badge
                              className={`h-4.5 border-0 px-1.5 text-[10px] font-medium tabular-nums backdrop-blur-sm ${
                                item.is_low_res
                                  ? "bg-amber-500/90 text-zinc-950"
                                  : "bg-black/70 text-white"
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
                                    Estimated {item.crop_loss_pct}% area cropped for bucket{" "}
                                    {item.bucket_label}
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

                      <ContextMenuContent className="w-52">
                        <ContextMenuItem onClick={() => onOpenPhoto(item, "view")}>
                          <Maximize2 />
                          Open Photo Editor
                        </ContextMenuItem>
                        <ContextMenuItem onClick={() => onOpenPhoto(item, "crop")}>
                          <Crop />
                          {item.crop ? "Edit Crop in Editor" : "Crop in Editor"}
                        </ContextMenuItem>
                        {onAutotagItems && (
                          <ContextMenuItem onClick={() => onAutotagItems(bulkTargetIds)}>
                            <Sparkles />
                            {isMultiSelected
                              ? `VLM Auto-Tag (${bulkTargetIds.length} selected)`
                              : "VLM Auto-Tag Photo"}
                          </ContextMenuItem>
                        )}
                        {onAutoCropItems && (
                          <ContextMenuItem onClick={() => onAutoCropItems(bulkTargetIds)}>
                            <Crop />
                            {isMultiSelected
                              ? `Smart Auto-Crop (${bulkTargetIds.length} selected)`
                              : "Smart Auto-Crop Photo"}
                          </ContextMenuItem>
                        )}
                        {onUpscaleItems && (
                          <ContextMenuItem onClick={() => onUpscaleItems(bulkTargetIds)}>
                            <Maximize2 />
                            {isMultiSelected
                              ? `Upscale (${bulkTargetIds.length} selected)`
                              : "Upscale Photo"}
                          </ContextMenuItem>
                        )}
                        {onTransformImage && (
                          <>
                            <ContextMenuSeparator />
                            <ContextMenuSub>
                              <ContextMenuSubTrigger>
                                <RotateCw />
                                Transform Image
                              </ContextMenuSubTrigger>
                              <ContextMenuSubContent className="w-48">
                                <ContextMenuItem
                                  onClick={() =>
                                    onTransformImage(item.id, { operation: "rotate_ccw" })
                                  }
                                >
                                  <RotateCcw />
                                  Rotate 90° Left
                                </ContextMenuItem>
                                <ContextMenuItem
                                  onClick={() =>
                                    onTransformImage(item.id, { operation: "rotate_cw" })
                                  }
                                >
                                  <RotateCw />
                                  Rotate 90° Right
                                </ContextMenuItem>
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  onClick={() =>
                                    onTransformImage(item.id, { operation: "flip_horizontal" })
                                  }
                                >
                                  <FlipHorizontal />
                                  Flip Horizontal
                                </ContextMenuItem>
                                {item.has_original_backup && (
                                  <>
                                    <ContextMenuSeparator />
                                    <ContextMenuItem
                                      onClick={() =>
                                        onTransformImage(item.id, { operation: "revert_original" })
                                      }
                                    >
                                      <RotateCcw />
                                      Revert to Original
                                    </ContextMenuItem>
                                  </>
                                )}
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  onClick={() =>
                                    onTransformImage(item.id, { operation: "flip_vertical" })
                                  }
                                  className="text-amber-600 dark:text-amber-400"
                                >
                                  <FlipVertical />
                                  Flip Vertical (Caution)
                                </ContextMenuItem>
                              </ContextMenuSubContent>
                            </ContextMenuSub>
                          </>
                        )}
                        <ContextMenuSeparator />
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
                        <ContextMenuItem
                          onClick={() => {
                            void navigator.clipboard.writeText(item.filename);
                            toast.success("Filename copied");
                          }}
                        >
                          <FileText />
                          Copy Filename
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        {onToggleExclude && (
                          <ContextMenuItem onClick={() => onToggleExclude(item)}>
                            {item.status === "excluded" ? <Eye /> : <EyeOff />}
                            {item.status === "excluded"
                              ? "Include in Training"
                              : "Exclude from Training"}
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem
                          onClick={() => onSelect(item.id, { multi: true, range: false })}
                        >
                          <CheckSquare />
                          {isSelected ? "Deselect Photo" : "Add to Selection"}
                        </ContextMenuItem>
                        {onDeleteItems && (
                          <>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              variant="destructive"
                              onClick={() => onDeleteItems(bulkTargetIds)}
                            >
                              <Trash2 />
                              {isMultiSelected
                                ? `Remove ${bulkTargetIds.length} Selected...`
                                : "Remove Photo..."}
                            </ContextMenuItem>
                          </>
                        )}
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
              </div>
            );
          })}
        </div>
      </ContextMenuTrigger>
      {galleryBgMenuContent}
    </ContextMenu>
  );
}
