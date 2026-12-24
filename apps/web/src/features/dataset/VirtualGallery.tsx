import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import type { DatasetItem, ImageTransformRequest } from "@/lib/api";
import {
  GalleryBackgroundMenuContent,
  GalleryEmptyState,
  GalleryFilteredEmptyState,
} from "./gallery/GalleryBackgroundMenu";
import { GalleryPhotoCard } from "./gallery/GalleryPhotoCard";
import {
  GALLERY_TILE_SIZE_BOUNDS,
  type GalleryAspectMode,
  type GalleryDisplayMode,
  getGalleryFooterHeight,
} from "./gallery/galleryTypes";
import { useGalleryKeyboardNav } from "./gallery/useGalleryKeyboardNav";
import { useRubberBandSelection } from "./gallery/useRubberBandSelection";
import { VideoGalleryCard } from "./gallery/VideoGalleryCard";

export type PhotoOpenMode = "view" | "crop";

interface VirtualGalleryProps {
  modality?: "image" | "video";
  items: DatasetItem[];
  selectedIds: Set<string>;
  activeItemId: string | null;
  imageRevisions?: Record<string, number>;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: PhotoOpenMode) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onSplitScenes?: (itemIds: string[]) => void;
  onResampleFps?: (itemIds: string[]) => void;
  onCaptionVideos?: (itemIds: string[]) => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
  onTransformImage?: (itemId: string, req: ImageTransformRequest) => void;
  onAutotagItems?: (itemIds: string[]) => void;
  onAutoCropItems?: (itemIds: string[]) => void;
  onUpscaleItems?: (itemIds: string[]) => void;
  onExportDataset?: () => void;
  onDeleteItems?: (itemIds: string[]) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onSetSelection?: (ids: Set<string>, activeId: string | null) => void;
  keyboardEnabled?: boolean;
  onRefresh?: () => void;
  onSwitchToBuckets?: () => void;
  onPickFiles?: () => void;
  onPickFolder?: () => void;
  importing?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
  tileSize?: number;
  onTileSizeChange?: (size: number) => void;
  displayMode?: GalleryDisplayMode;
  aspectMode?: GalleryAspectMode;
}

const GRID_GAP = 14;

function computeColumns(width: number, modality: "image" | "video", tileSize: number): number {
  const maxCols = modality === "video" ? 6 : 10;
  if (width <= 0) return modality === "video" ? 2 : 3;
  if (width < 320) return 1;
  return Math.max(1, Math.min(maxCols, Math.round((width + GRID_GAP) / (tileSize + GRID_GAP))));
}

export function VirtualGallery({
  modality = "image",
  items,
  selectedIds,
  activeItemId,
  imageRevisions,
  onSelect,
  onOpenPhoto,
  onExtractKeyframes,
  onSplitScenes,
  onResampleFps,
  onCaptionVideos,
  onToggleExclude,
  onToggleExcludeItems,
  onTransformImage,
  onAutotagItems,
  onAutoCropItems,
  onUpscaleItems,
  onExportDataset,
  onDeleteItems,
  onSelectAll,
  onClearSelection,
  onSetSelection,
  keyboardEnabled = true,
  onRefresh,
  onSwitchToBuckets,
  onPickFiles,
  onPickFolder,
  importing = false,
  hasActiveFilters = false,
  onClearFilters,
  tileSize,
  onTileSizeChange,
  displayMode = "caption",
  aspectMode = "square",
}: VirtualGalleryProps) {
  "use no memo";
  const bounds = GALLERY_TILE_SIZE_BOUNDS[modality];
  const resolvedTileSize = tileSize ?? bounds.default;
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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onTileSizeChange) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? bounds.step : -bounds.step;
      const next = Math.max(bounds.min, Math.min(bounds.max, resolvedTileSize + delta));
      if (next !== resolvedTileSize) onTileSizeChange(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [bounds.max, bounds.min, bounds.step, onTileSizeChange, resolvedTileSize]);

  const columns = useMemo(
    () => computeColumns(contentWidth, modality, resolvedTileSize),
    [contentWidth, modality, resolvedTileSize],
  );

  const footerHeight = getGalleryFooterHeight(displayMode);

  const estimatedRowHeight = useMemo(() => {
    const usableWidth = Math.max(160, contentWidth);
    const cardWidth = (usableWidth - GRID_GAP * (columns - 1)) / columns;
    const mediaHeight = modality === "video" ? cardWidth * (9 / 16) : cardWidth;
    return Math.ceil(mediaHeight + footerHeight + GRID_GAP);
  }, [contentWidth, columns, modality, footerHeight]);

  const rowCount = Math.ceil(items.length / columns);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  // Re-measure virtual rows whenever container width, column count, or layout mode changes
  useEffect(() => {
    virtualizer.measure();
  }, [columns, estimatedRowHeight, displayMode, aspectMode, virtualizer]);

  useGalleryKeyboardNav({
    enabled: keyboardEnabled,
    modality,
    items,
    columns,
    selectedIds,
    activeItemId,
    scrollRef,
    scrollToRow: (rowIndex) => virtualizer.scrollToIndex(rowIndex, { align: "auto" }),
    onSelect,
    onOpenPhoto,
    onToggleExclude,
    onToggleExcludeItems,
    onDeleteItems,
  });

  const { marqueeRect, onCanvasPointerDown } = useRubberBandSelection({
    scrollRef,
    contentRef,
    items,
    columns,
    contentWidth,
    rowHeight: estimatedRowHeight,
    gridGap: GRID_GAP,
    selectedIds,
    onSetSelection: (ids, activeId) => {
      onSetSelection?.(ids, activeId);
    },
    onClearSelection,
  });

  const bgMenuProps = {
    modality,
    itemsCount: items.length,
    selectedCount: selectedIds.size,
    importing,
    onPickFiles,
    onPickFolder,
    onAutotagItems,
    onExportDataset,
    onSelectAll,
    onClearSelection,
    onSwitchToBuckets,
    onRefresh,
  };

  if (items.length === 0) {
    if (hasActiveFilters) {
      return <GalleryFilteredEmptyState {...bgMenuProps} onClearFilters={onClearFilters} />;
    }
    return <GalleryEmptyState {...bgMenuProps} />;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            ref={scrollRef}
            onPointerDown={onCanvasPointerDown}
            className="h-full overflow-y-auto overscroll-contain p-3 sm:p-4 [scrollbar-gutter:stable]"
          />
        }
      >
        <div
          ref={contentRef}
          role="grid"
          aria-label={modality === "video" ? "Video clips gallery" : "Dataset images gallery"}
          aria-multiselectable="true"
          aria-rowcount={rowCount}
          aria-colcount={columns}
          className="relative w-full"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const startIdx = virtualRow.index * columns;
            const rowItems = items.slice(startIdx, startIdx + columns);
            return (
              <div
                key={virtualRow.key}
                role="row"
                aria-rowindex={virtualRow.index + 1}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 grid w-full gap-3.5 pb-3.5"
                style={{
                  transform: `translateY(${virtualRow.start}px)`,
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                }}
              >
                {rowItems.map((item, idxInRow) => {
                  const isSelected = selectedIds.has(item.id);
                  const isMultiSelected = isSelected && selectedIds.size > 1;
                  const bulkTargetIds = isMultiSelected ? Array.from(selectedIds) : [item.id];
                  const isFocusable = activeItemId
                    ? activeItemId === item.id
                    : startIdx + idxInRow === 0;
                  return item.media_type === "video" ? (
                    <VideoGalleryCard
                      key={item.id}
                      item={item}
                      isSelected={isSelected}
                      isActive={activeItemId === item.id}
                      isFocusable={isFocusable}
                      colIndex={idxInRow + 1}
                      hasAnySelection={selectedIds.size > 0}
                      isMultiSelected={isMultiSelected}
                      bulkTargetIds={bulkTargetIds}
                      imageRevision={imageRevisions?.[item.id] ?? 0}
                      displayMode={displayMode}
                      onSelect={onSelect}
                      onPlayVideo={(clip) => onOpenPhoto(clip, "view")}
                      onExtractKeyframes={onExtractKeyframes}
                      onSplitScenes={onSplitScenes}
                      onResampleFps={onResampleFps}
                      onCaptionVideos={onCaptionVideos}
                      onToggleExclude={onToggleExclude}
                      onToggleExcludeItems={onToggleExcludeItems}
                      onDeleteItems={onDeleteItems}
                    />
                  ) : (
                    <GalleryPhotoCard
                      key={item.id}
                      item={item}
                      isSelected={isSelected}
                      isActive={activeItemId === item.id}
                      isFocusable={isFocusable}
                      colIndex={idxInRow + 1}
                      hasAnySelection={selectedIds.size > 0}
                      isMultiSelected={isMultiSelected}
                      bulkTargetIds={bulkTargetIds}
                      imageRevision={imageRevisions?.[item.id] ?? 0}
                      displayMode={displayMode}
                      aspectMode={aspectMode}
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
                  );
                })}
              </div>
            );
          })}
          {marqueeRect && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-20 rounded-xs border border-primary/80 bg-primary/15"
              style={{
                left: `${marqueeRect.left}px`,
                top: `${marqueeRect.top}px`,
                width: `${marqueeRect.width}px`,
                height: `${marqueeRect.height}px`,
              }}
            />
          )}
        </div>
      </ContextMenuTrigger>
      <GalleryBackgroundMenuContent {...bgMenuProps} />
    </ContextMenu>
  );
}
