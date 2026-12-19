import { BarChart3 } from "lucide-react";
import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type {
  BucketDistributionResponse,
  DatasetAnalyticsResponse,
  DatasetItem,
  DatasetSummary,
} from "@/lib/api";
import { BucketActionableLists } from "./buckets/BucketActionableLists";
import { BucketDistributionCharts } from "./buckets/BucketDistributionCharts";
import { BucketHealthHeader } from "./buckets/BucketHealthHeader";
import { DatasetGuidedPipelineCard } from "./buckets/DatasetGuidedPipelineCard";
import { buildDatasetPipeline } from "./studio/datasetPipeline";

interface BucketVisualizerProps {
  activeDataset?: DatasetSummary | null;
  allItems?: DatasetItem[];
  distribution: BucketDistributionResponse | null;
  analytics: DatasetAnalyticsResponse | null;
  itemsById: Map<string, DatasetItem>;
  onTrainDataset?: (datasetId: string) => void;
  onOpenPhotoView: (item: DatasetItem) => void;
  onOpenPhotoCrop: (item: DatasetItem) => void;
  onUpscalePhoto: (itemId: string) => void;
  onOpenAutotag: () => void;
  onOpenDuplicates: () => void;
  onOpenUpscaleLowRes: () => void;
  onOpenAutoCrop: () => void;
  onCleanVlmFiller: () => void;
  onRescanQuality: () => void;
  onFilterGallery: (qualityFilter: string) => void;
}

export function BucketVisualizer({
  activeDataset = null,
  allItems,
  distribution,
  analytics,
  itemsById,
  onTrainDataset,
  onOpenPhotoView,
  onOpenPhotoCrop,
  onUpscalePhoto,
  onOpenAutotag,
  onOpenDuplicates,
  onOpenUpscaleLowRes,
  onOpenAutoCrop,
  onCleanVlmFiller,
  onRescanQuality,
  onFilterGallery,
}: BucketVisualizerProps) {
  const pipelineItems = useMemo(
    () => allItems ?? Array.from(itemsById.values()),
    [allItems, itemsById],
  );
  const pipeline = useMemo(
    () => buildDatasetPipeline({ activeDataset, analytics, allItems: pipelineItems }),
    [activeDataset, analytics, pipelineItems],
  );

  if (!distribution || distribution.total_items === 0) {
    return (
      <Card>
        <CardContent>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BarChart3 />
              </EmptyMedia>
              <EmptyTitle>No dataset analytics yet</EmptyTitle>
              <EmptyDescription>
                Import images to inspect Aspect Ratio Buckets, resolution health, framing balance,
                and caption quality.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  const maxCount = Math.max(...distribution.buckets.map((b) => b.count), 1);
  const riskyItems = distribution.assignments
    .filter((a) => a.crop_loss_pct >= 12)
    .sort((a, b) => b.crop_loss_pct - a.crop_loss_pct);

  const lowResItems = (analytics?.resolution.low_res_item_ids ?? [])
    .map((id) => itemsById.get(id))
    .filter((it): it is DatasetItem => Boolean(it));

  const blurryItems = (analytics?.blurry_item_ids ?? [])
    .map((id) => itemsById.get(id))
    .filter((it): it is DatasetItem => Boolean(it));

  return (
    <div className="space-y-5">
      <DatasetGuidedPipelineCard
        pipeline={pipeline}
        onRunStep={(stepId) => {
          if (stepId === "clean") {
            if (pipeline.duplicateGroupsCount > 0) onOpenDuplicates();
            else if (pipeline.blurryCount > 0) onFilterGallery("blurry");
            else onOpenDuplicates();
          } else if (stepId === "crop") {
            onOpenAutoCrop();
          } else if (stepId === "upscale") {
            onOpenUpscaleLowRes();
          } else {
            onOpenAutotag();
          }
        }}
        onTrainDataset={
          activeDataset && onTrainDataset ? () => onTrainDataset(activeDataset.id) : undefined
        }
      />

      <BucketHealthHeader
        distribution={distribution}
        analytics={analytics}
        onRescanQuality={onRescanQuality}
        onOpenAutotag={onOpenAutotag}
        onOpenDuplicates={onOpenDuplicates}
        onCleanVlmFiller={onCleanVlmFiller}
        onOpenUpscaleLowRes={onOpenUpscaleLowRes}
        onOpenAutoCrop={onOpenAutoCrop}
        onFilterGallery={onFilterGallery}
      />

      <BucketDistributionCharts
        distribution={distribution}
        analytics={analytics}
        maxCount={maxCount}
        onOpenAutoCrop={onOpenAutoCrop}
      />

      <BucketActionableLists
        lowResItems={lowResItems}
        blurryItems={blurryItems}
        riskyItems={riskyItems}
        itemsById={itemsById}
        onOpenPhotoView={onOpenPhotoView}
        onOpenPhotoCrop={onOpenPhotoCrop}
        onUpscalePhoto={onUpscalePhoto}
        onOpenUpscaleLowRes={onOpenUpscaleLowRes}
        onFilterGallery={onFilterGallery}
      />
    </div>
  );
}
