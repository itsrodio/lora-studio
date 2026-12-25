import { lazy, type ReactNode, Suspense } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import type { PhotoOpenMode } from "@/features/dataset/VirtualGallery";
import type {
  CropBox,
  DatasetItem,
  DatasetSummary,
  ImageTransformRequest,
  TagFrequency,
} from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";

const PhotoDetailView = lazy(() =>
  import("@/features/dataset/PhotoDetailView").then((m) => ({ default: m.PhotoDetailView })),
);
const VideoDetailView = lazy(() =>
  import("@/features/dataset/video-detail/VideoDetailView").then((m) => ({
    default: m.VideoDetailView,
  })),
);

interface DatasetPhotoRouteViewProps {
  dataset: DatasetSummary;
  detailItem: DatasetItem | null;
  loadingDirectItem: boolean;
  items: DatasetItem[];
  tags: TagFrequency[];
  imageRevisions: Record<string, number>;
  isActiveTab: boolean;
  isExternalModalOpen?: boolean;
  initialToolMode: PhotoOpenMode;
  returnView: DatasetViewMode;
  onBack: () => void;
  onSelectPhoto: (id: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean>;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onTransformImage: (itemId: string, req: ImageTransformRequest) => Promise<void>;
  onSaveVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetVideoTrim: (itemId: string) => Promise<void>;
  onApplyVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertVideoOriginal: (itemId: string) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onOpenAutotagSingle: (itemId: string) => void;
  onOpenAutoCropSingle: (itemId: string) => void;
  onOpenUpscaleSingle: (itemId: string) => void;
  onExtractKeyframes: (item: DatasetItem) => void;
  onOpenVideoSplitSingle: (itemId: string) => void;
  onOpenVideoFpsSingle: (itemId: string) => void;
  onOpenVideoCaptionSingle: (itemId: string) => void;
  modalsHostNode: ReactNode;
}

export function DatasetPhotoRouteView({
  dataset,
  detailItem,
  loadingDirectItem,
  items,
  tags,
  imageRevisions,
  isActiveTab,
  isExternalModalOpen = false,
  initialToolMode,
  returnView,
  onBack,
  onSelectPhoto,
  onSaveCaption,
  onSaveCrop,
  onTransformImage,
  onSaveVideoTrim,
  onResetVideoTrim,
  onApplyVideoTrim,
  onRevertVideoOriginal,
  onToggleExclude,
  onDeletePhoto,
  onOpenAutotagSingle,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
  onExtractKeyframes,
  onOpenVideoSplitSingle,
  onOpenVideoFpsSingle,
  onOpenVideoCaptionSingle,
  modalsHostNode,
}: DatasetPhotoRouteViewProps) {
  const isVideoDataset = dataset.modality === "video";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {loadingDirectItem && !detailItem ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-8 text-primary" />
        </div>
      ) : !detailItem ? (
        <Empty className="flex-1 p-8">
          <EmptyHeader>
            <EmptyTitle>{isVideoDataset ? "Clip not found" : "Photo not found"}</EmptyTitle>
            <EmptyDescription>
              This {isVideoDataset ? "clip" : "photo"} may have been removed from &ldquo;
              {dataset.name}&rdquo;.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" size="sm" onClick={onBack}>
              {returnView === "buckets" ? "Back to Prepare" : "Back to Gallery"}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center">
              <Spinner className="size-6 text-primary" />
            </div>
          }
        >
          {detailItem.media_type === "video" ? (
            <VideoDetailView
              dataset={dataset}
              item={detailItem}
              items={items}
              datasetTags={tags}
              imageRevision={imageRevisions[detailItem.id] ?? 0}
              imageRevisions={imageRevisions}
              isActiveTab={isActiveTab}
              isExternalModalOpen={isExternalModalOpen}
              returnView={returnView}
              onBack={onBack}
              onSelectPhoto={onSelectPhoto}
              onSaveCaption={onSaveCaption}
              onSaveVideoTrim={onSaveVideoTrim}
              onResetVideoTrim={onResetVideoTrim}
              onApplyVideoTrim={onApplyVideoTrim}
              onRevertVideoOriginal={onRevertVideoOriginal}
              onToggleExclude={onToggleExclude}
              onDeletePhoto={onDeletePhoto}
              onExtractKeyframes={onExtractKeyframes}
              onOpenVideoSplitSingle={onOpenVideoSplitSingle}
              onOpenVideoFpsSingle={onOpenVideoFpsSingle}
              onOpenVideoCaptionSingle={onOpenVideoCaptionSingle}
            />
          ) : (
            <PhotoDetailView
              dataset={dataset}
              item={detailItem}
              items={items}
              datasetTags={tags}
              imageRevision={imageRevisions[detailItem.id] ?? 0}
              imageRevisions={imageRevisions}
              isActiveTab={isActiveTab}
              isExternalModalOpen={isExternalModalOpen}
              initialToolMode={initialToolMode}
              returnView={returnView}
              onBack={onBack}
              onSelectPhoto={onSelectPhoto}
              onSaveCaption={onSaveCaption}
              onSaveCrop={onSaveCrop}
              onTransformImage={onTransformImage}
              onToggleExclude={onToggleExclude}
              onDeletePhoto={onDeletePhoto}
              onOpenAutotagSingle={onOpenAutotagSingle}
              onOpenAutoCropSingle={onOpenAutoCropSingle}
              onOpenUpscaleSingle={onOpenUpscaleSingle}
            />
          )}
        </Suspense>
      )}

      {modalsHostNode}
    </div>
  );
}
