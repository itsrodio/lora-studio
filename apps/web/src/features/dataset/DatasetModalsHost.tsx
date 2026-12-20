import { lazy, Suspense } from "react";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { DatasetAnalyticsResponse, DatasetItem, DatasetSummary } from "@/lib/api";

const AutoCropModal = lazy(() =>
  import("@/features/dataset/AutoCropModal").then((m) => ({ default: m.AutoCropModal })),
);
const AutotagModal = lazy(() =>
  import("@/features/dataset/AutotagModal").then((m) => ({ default: m.AutotagModal })),
);
const DuplicatesModal = lazy(() =>
  import("@/features/dataset/DuplicatesModal").then((m) => ({ default: m.DuplicatesModal })),
);
const ExportDatasetModal = lazy(() =>
  import("@/features/dataset/ExportDatasetModal").then((m) => ({ default: m.ExportDatasetModal })),
);
const UpscaleModal = lazy(() =>
  import("@/features/dataset/UpscaleModal").then((m) => ({ default: m.UpscaleModal })),
);
const UpscaleCompareModal = lazy(() =>
  import("@/features/dataset/upscale/UpscaleCompareModal").then((m) => ({
    default: m.UpscaleCompareModal,
  })),
);
const VideoSceneSplitModal = lazy(() =>
  import("@/features/dataset/video/VideoSceneSplitModal").then((m) => ({
    default: m.VideoSceneSplitModal,
  })),
);
const VideoResampleFpsModal = lazy(() =>
  import("@/features/dataset/video/VideoResampleFpsModal").then((m) => ({
    default: m.VideoResampleFpsModal,
  })),
);
const VideoCaptionModal = lazy(() =>
  import("@/features/dataset/video/VideoCaptionModal").then((m) => ({
    default: m.VideoCaptionModal,
  })),
);

interface DatasetModalsHostProps {
  dataset: DatasetSummary;
  items: DatasetItem[];
  detailItem?: DatasetItem | null;
  imageRevisions?: Record<string, number>;
  analytics: DatasetAnalyticsResponse | null;
  selectedIds: string[];
  exportOpen: boolean;
  duplicatesOpen: boolean;
  autotagOpen: boolean;
  autoCropOpen: boolean;
  upscaleOpen: boolean;
  videoSplitOpen: boolean;
  videoFpsOpen: boolean;
  videoCaptionOpen: boolean;
  autotagOverrideIds: string[] | null;
  autoCropOverrideIds: string[] | null;
  upscaleOverrideIds: string[] | null;
  videoSplitOverrideIds: string[] | null;
  videoFpsOverrideIds: string[] | null;
  videoCaptionOverrideIds: string[] | null;
  onCloseExport: () => void;
  onCloseDuplicates: () => void;
  onCloseAutotag: () => void;
  onCloseAutoCrop: () => void;
  onCloseUpscale: () => void;
  onCloseVideoSplit: () => void;
  onCloseVideoFps: () => void;
  onCloseVideoCaption: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onSwitchToSingleUpscale?: (itemId: string) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onUpscaleItemUpdated: (item: DatasetItem) => void;
  onCompletedWithDatasets: () => void;
  onCompletedContentsOnly: () => void;
}

export function DatasetModalsHost({
  dataset,
  items,
  detailItem,
  imageRevisions,
  analytics,
  selectedIds,
  exportOpen,
  duplicatesOpen,
  autotagOpen,
  autoCropOpen,
  upscaleOpen,
  videoSplitOpen,
  videoFpsOpen,
  videoCaptionOpen,
  autotagOverrideIds,
  autoCropOverrideIds,
  upscaleOverrideIds,
  videoSplitOverrideIds,
  videoFpsOverrideIds,
  videoCaptionOverrideIds,
  onCloseExport,
  onCloseDuplicates,
  onCloseAutotag,
  onCloseAutoCrop,
  onCloseUpscale,
  onCloseVideoSplit,
  onCloseVideoFps,
  onCloseVideoCaption,
  onOpenSettings,
  onSwitchToSingleUpscale,
  onItemUpdated,
  onUpscaleItemUpdated,
  onCompletedWithDatasets,
  onCompletedContentsOnly,
}: DatasetModalsHostProps) {
  const singleUpscaleId =
    upscaleOverrideIds && upscaleOverrideIds.length === 1 ? upscaleOverrideIds[0] : null;
  const singleUpscaleItem = singleUpscaleId
    ? (items.find((it) => it.id === singleUpscaleId) ??
      (detailItem?.id === singleUpscaleId ? detailItem : null))
    : null;
  const sampleCompareItem =
    (selectedIds.length > 0 ? items.find((it) => it.id === selectedIds[0]) : undefined) ??
    items.find((it) => it.is_low_res && it.status !== "excluded") ??
    items[0] ??
    null;

  return (
    <Suspense fallback={null}>
      {exportOpen && (
        <ExportDatasetModal
          key={`export-${dataset.id}`}
          open={exportOpen}
          dataset={dataset}
          items={items}
          analytics={analytics}
          selectedIds={selectedIds}
          onClose={onCloseExport}
        />
      )}

      {duplicatesOpen && (
        <DuplicatesModal
          key={`dups-${dataset.id}`}
          open={duplicatesOpen}
          datasetId={dataset.id}
          onClose={onCloseDuplicates}
          onChanged={onCompletedWithDatasets}
        />
      )}

      {autoCropOpen && (
        <AutoCropModal
          key={`autocrop-${dataset.id}`}
          open={autoCropOpen}
          datasetId={dataset.id}
          items={items}
          selectedIds={autoCropOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(autoCropOverrideIds && autoCropOverrideIds.length > 0)}
          onClose={onCloseAutoCrop}
          onOpenSettings={onOpenSettings}
          onItemUpdated={onItemUpdated}
          onCompleted={onCompletedContentsOnly}
        />
      )}

      {upscaleOpen && singleUpscaleItem && (
        <UpscaleCompareModal
          key={`upscale-compare-${dataset.id}-${singleUpscaleItem.id}`}
          open={upscaleOpen}
          datasetId={dataset.id}
          item={singleUpscaleItem}
          imageRevision={imageRevisions?.[singleUpscaleItem.id] ?? 0}
          onClose={onCloseUpscale}
          onOpenSettings={onOpenSettings}
          onItemUpdated={onUpscaleItemUpdated}
          onCompleted={onCompletedContentsOnly}
        />
      )}

      {upscaleOpen && !singleUpscaleItem && (
        <UpscaleModal
          key={`upscale-${dataset.id}`}
          open={upscaleOpen}
          datasetId={dataset.id}
          items={items}
          defaultThreshold={analytics?.resolution.low_res_threshold ?? 768}
          lowResCount={analytics?.resolution.low_res_count ?? 0}
          selectedIds={upscaleOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(upscaleOverrideIds && upscaleOverrideIds.length > 0)}
          onClose={onCloseUpscale}
          onOpenSettings={onOpenSettings}
          onOpenSampleCompare={
            sampleCompareItem && onSwitchToSingleUpscale
              ? () => onSwitchToSingleUpscale(sampleCompareItem.id)
              : undefined
          }
          onItemUpdated={onUpscaleItemUpdated}
          onCompleted={onCompletedContentsOnly}
        />
      )}

      {autotagOpen && (
        <AutotagModal
          key={`autotag-${dataset.id}`}
          open={autotagOpen}
          datasetId={dataset.id}
          items={items}
          defaultTriggerWord={dataset.trigger_word}
          selectedIds={autotagOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(autotagOverrideIds && autotagOverrideIds.length > 0)}
          onClose={onCloseAutotag}
          onOpenSettings={onOpenSettings}
          onItemUpdated={onItemUpdated}
          onCompleted={onCompletedWithDatasets}
        />
      )}

      {dataset.modality === "video" && videoSplitOpen && (
        <VideoSceneSplitModal
          key={`vsplit-${dataset.id}`}
          open={videoSplitOpen}
          datasetId={dataset.id}
          items={items}
          selectedIds={videoSplitOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(videoSplitOverrideIds && videoSplitOverrideIds.length > 0)}
          onClose={onCloseVideoSplit}
          onItemUpdated={onItemUpdated}
          onCompleted={onCompletedWithDatasets}
        />
      )}

      {dataset.modality === "video" && videoFpsOpen && (
        <VideoResampleFpsModal
          key={`vfps-${dataset.id}`}
          open={videoFpsOpen}
          datasetId={dataset.id}
          items={items}
          selectedIds={videoFpsOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(videoFpsOverrideIds && videoFpsOverrideIds.length > 0)}
          onClose={onCloseVideoFps}
          onItemUpdated={onUpscaleItemUpdated}
          onCompleted={onCompletedWithDatasets}
        />
      )}

      {dataset.modality === "video" && videoCaptionOpen && (
        <VideoCaptionModal
          key={`vcap-${dataset.id}`}
          open={videoCaptionOpen}
          datasetId={dataset.id}
          items={items}
          defaultTriggerWord={dataset.trigger_word}
          selectedIds={videoCaptionOverrideIds ?? selectedIds}
          defaultOnlySelected={Boolean(
            videoCaptionOverrideIds && videoCaptionOverrideIds.length > 0,
          )}
          onClose={onCloseVideoCaption}
          onOpenSettings={onOpenSettings}
          onItemUpdated={onItemUpdated}
          onCompleted={onCompletedWithDatasets}
        />
      )}
    </Suspense>
  );
}
