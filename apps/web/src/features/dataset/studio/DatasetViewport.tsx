import { lazy, Suspense } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { type PhotoOpenMode, VirtualGallery } from "@/features/dataset/VirtualGallery";
import type {
  GalleryAspectMode,
  GalleryDisplayMode,
} from "@/features/dataset/gallery/galleryTypes";
import type {
  BucketDistributionResponse,
  DatasetAnalyticsResponse,
  DatasetItem,
  DatasetSummary,
  ImageTransformRequest,
} from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";

const BucketVisualizer = lazy(() =>
  import("@/features/dataset/BucketVisualizer").then((m) => ({ default: m.BucketVisualizer })),
);
const VideoHealthView = lazy(() =>
  import("@/features/dataset/video/VideoHealthView").then((m) => ({ default: m.VideoHealthView })),
);

interface DatasetViewportProps {
  viewMode: DatasetViewMode;
  activeDataset: DatasetSummary | null;
  items: DatasetItem[];
  allItems: DatasetItem[];
  allItemsById: Map<string, DatasetItem>;
  onTrainDataset: (datasetId: string) => void;
  selectedIds: Set<string>;
  activeItemId: string | null;
  imageRevisions: Record<string, number>;
  buckets: BucketDistributionResponse | null;
  analytics: DatasetAnalyticsResponse | null;
  importing: boolean;
  loadingItems?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: PhotoOpenMode) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onSplitScenes?: (itemIds: string[]) => void;
  onResampleFps?: (itemIds: string[]) => void;
  onCaptionVideos?: (itemIds: string[]) => void;
  onToggleExclude: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
  onTransformImage: (id: string, req: ImageTransformRequest) => void;
  onAutotagItems: (ids: string[]) => void;
  onAutoCropItems: (ids: string[]) => void;
  onUpscaleItems: (ids: string[]) => void;
  onExportDataset: () => void;
  onDeleteItems: (ids: string[]) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onSetSelection?: (ids: Set<string>, activeId: string | null) => void;
  keyboardEnabled?: boolean;
  onRefresh: () => void;
  onSwitchToBuckets: () => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onOpenDuplicates: () => void;
  onOpenUpscaleLowRes: () => void;
  onOpenAutoCrop: () => void;
  onCleanVlmFiller: () => void;
  onRescanQuality: () => void;
  onFilterGallery: (filter: string) => void;
  tileSize: number;
  onTileSizeChange: (size: number) => void;
  displayMode: GalleryDisplayMode;
  aspectMode: GalleryAspectMode;
}

export function DatasetViewport({
  viewMode,
  activeDataset,
  items,
  allItems,
  allItemsById,
  onTrainDataset,
  selectedIds,
  activeItemId,
  imageRevisions,
  buckets,
  analytics,
  importing,
  loadingItems = false,
  hasActiveFilters = false,
  onClearFilters,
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
  onOpenDuplicates,
  onOpenUpscaleLowRes,
  onOpenAutoCrop,
  onCleanVlmFiller,
  onRescanQuality,
  onFilterGallery,
  tileSize,
  onTileSizeChange,
  displayMode,
  aspectMode,
}: DatasetViewportProps) {
  if (loadingItems && items.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <Spinner className="size-6 text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-hidden">
      {viewMode === "gallery" ? (
        <VirtualGallery
          modality={activeDataset?.modality ?? "image"}
          items={items}
          selectedIds={selectedIds}
          activeItemId={activeItemId}
          imageRevisions={imageRevisions}
          onSelect={onSelect}
          onOpenPhoto={onOpenPhoto}
          onExtractKeyframes={onExtractKeyframes}
          onSplitScenes={onSplitScenes}
          onResampleFps={onResampleFps}
          onCaptionVideos={onCaptionVideos}
          onToggleExclude={onToggleExclude}
          onToggleExcludeItems={onToggleExcludeItems}
          onTransformImage={onTransformImage}
          onAutotagItems={onAutotagItems}
          onAutoCropItems={onAutoCropItems}
          onUpscaleItems={onUpscaleItems}
          onExportDataset={onExportDataset}
          onDeleteItems={onDeleteItems}
          onSelectAll={onSelectAll}
          onClearSelection={onClearSelection}
          onSetSelection={onSetSelection}
          keyboardEnabled={keyboardEnabled}
          onRefresh={onRefresh}
          onSwitchToBuckets={onSwitchToBuckets}
          onPickFiles={onPickFiles}
          onPickFolder={onPickFolder}
          importing={importing}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={onClearFilters}
          tileSize={tileSize}
          onTileSizeChange={onTileSizeChange}
          displayMode={displayMode}
          aspectMode={aspectMode}
        />
      ) : (
        <ScrollArea className="h-full">
          <div className="p-3 sm:p-4">
            <Suspense
              fallback={
                <div className="flex h-48 items-center justify-center">
                  <Spinner className="size-6 text-primary" />
                </div>
              }
            >
              {activeDataset?.modality === "video" ? (
                <VideoHealthView
                  activeDataset={activeDataset}
                  allItems={allItems}
                  distribution={buckets}
                  analytics={analytics}
                  itemsById={allItemsById}
                  onTrainDataset={onTrainDataset}
                  onPlayVideo={(item) => onOpenPhoto(item, "view")}
                  onOpenVideoSplit={() => onSplitScenes?.([])}
                  onOpenVideoFps={() => onResampleFps?.([])}
                  onOpenVideoCaption={() => onCaptionVideos?.([])}
                  onCleanVlmFiller={onCleanVlmFiller}
                  onFilterGallery={onFilterGallery}
                />
              ) : (
                <BucketVisualizer
                  activeDataset={activeDataset}
                  allItems={allItems}
                  distribution={buckets}
                  analytics={analytics}
                  itemsById={allItemsById}
                  onTrainDataset={onTrainDataset}
                  onOpenPhotoView={(item) => onOpenPhoto(item, "view")}
                  onOpenPhotoCrop={(item) => onOpenPhoto(item, "crop")}
                  onUpscalePhoto={(itemId) => onUpscaleItems([itemId])}
                  onOpenAutotag={() => onAutotagItems([])}
                  onOpenDuplicates={onOpenDuplicates}
                  onOpenUpscaleLowRes={onOpenUpscaleLowRes}
                  onOpenAutoCrop={onOpenAutoCrop}
                  onCleanVlmFiller={onCleanVlmFiller}
                  onRescanQuality={onRescanQuality}
                  onFilterGallery={onFilterGallery}
                />
              )}
            </Suspense>
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
