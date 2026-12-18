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

const PhotoDetailView = lazy(() =>
  import("@/features/dataset/PhotoDetailView").then((m) => ({ default: m.PhotoDetailView })),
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
  onBack: () => void;
  onSelectPhoto: (id: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<void>;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onTransformImage: (itemId: string, req: ImageTransformRequest) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onOpenAutotagSingle: (itemId: string) => void;
  onOpenAutoCropSingle: (itemId: string) => void;
  onOpenUpscaleSingle: (itemId: string) => void;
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
  onBack,
  onSelectPhoto,
  onSaveCaption,
  onSaveCrop,
  onTransformImage,
  onToggleExclude,
  onDeletePhoto,
  onOpenAutotagSingle,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
  modalsHostNode,
}: DatasetPhotoRouteViewProps) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {loadingDirectItem && !detailItem ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-8 text-primary" />
        </div>
      ) : !detailItem ? (
        <Empty className="flex-1 p-8">
          <EmptyHeader>
            <EmptyTitle>Photo not found</EmptyTitle>
            <EmptyDescription>
              This photo may have been removed from &ldquo;{dataset.name}&rdquo;.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" size="sm" onClick={onBack}>
              Back to Dataset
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
        </Suspense>
      )}

      {modalsHostNode}
    </div>
  );
}
