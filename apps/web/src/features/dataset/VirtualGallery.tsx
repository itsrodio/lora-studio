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
import { getGalleryFooterHeight } from "./gallery/galleryTypes";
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
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}

const GRID_GAP = 14;
const CARD_FOOTER_HEIGHT = getGalleryFooterHeight("caption");

function computeColumns(width: number, modality: "image" | "video"): number {
  if (width <= 0) return modality === "video" ? 2 : 3;
  if (modality === "video") {
    if (width < 480) return 1;
    if (width < 760) return 2;
    return Math.max(2, Math.min(6, Math.floor((width + GRID_GAP) / 260)));
  }
  if (width < 380) return 1;
  if (width < 560) return 2;
  // Aim for ~190–230px cards, scaling smoothly up to 8 columns on ultrawide displays
  return Math.max(2, Math.min(8, Math.floor((width + GRID_GAP) / 205)));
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
  hasActiveFilters = false,
  onClearFilters,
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

  const columns = useMemo(() => computeColumns(contentWidth, modality), [contentWidth, modality]);

  const estimatedRowHeight = useMemo(() => {
    const usableWidth = Math.max(160, contentWidth);
    const cardWidth = (usableWidth - GRID_GAP * (columns - 1)) / columns;
    const mediaHeight = modality === "video" ? cardWidth * (9 / 16) : cardWidth;
    return Math.ceil(mediaHeight + CARD_FOOTER_HEIGHT + GRID_GAP);
  }, [contentWidth, columns, modality]);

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
                      displayMode="caption"
                      onSelect={onSelect}
                      onPlayVideo={(clip) => onOpenPhoto(clip, "view")}
                      onExtractKeyframes={onExtractKeyframes}
                      onSplitScenes={onSplitScenes}
                      onResampleFps={onResampleFps}
                      onCaptionVideos={onCaptionVideos}
                      onToggleExclude={onToggleExclude}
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
                      displayMode="caption"
                      aspectMode="square"
                      onSelect={onSelect}
                      onOpenPhoto={onOpenPhoto}
                      onToggleExclude={onToggleExclude}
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
        </div>
      </ContextMenuTrigger>
      <GalleryBackgroundMenuContent {...bgMenuProps} />
    </ContextMenu>
  );
}
