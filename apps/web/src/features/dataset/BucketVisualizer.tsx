import { AlertTriangle, BarChart3, Crop } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import type { BucketDistributionResponse, DatasetItem } from "@/lib/api";

interface BucketVisualizerProps {
  distribution: BucketDistributionResponse | null;
  itemsById: Map<string, DatasetItem>;
  onOpenCropper: (item: DatasetItem) => void;
}

export function BucketVisualizer({
  distribution,
  itemsById,
  onOpenCropper,
}: BucketVisualizerProps) {
  if (!distribution || distribution.total_items === 0) {
    return (
      <Card>
        <CardContent>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BarChart3 />
              </EmptyMedia>
              <EmptyTitle>No bucket distribution yet</EmptyTitle>
              <EmptyDescription>
                Import images to visualize Aspect Ratio Bucketing and crop loss.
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

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Target Base Resolution</div>
            <div className="text-xl font-semibold tabular-nums">
              {distribution.target_resolution}px
            </div>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Active Buckets</div>
            <div className="text-xl font-semibold tabular-nums">{distribution.buckets.length}</div>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">High Crop Loss (≥15%)</div>
            <div
              className={`text-xl font-semibold tabular-nums ${
                distribution.high_crop_loss_count > 0
                  ? "text-amber-500 dark:text-amber-400"
                  : "text-emerald-500 dark:text-emerald-400"
              }`}
            >
              {distribution.high_crop_loss_count} image(s)
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Distribution Bars */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Aspect Ratio Bucket Distribution</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {distribution.buckets.map((bucket) => {
            const pct = Math.round((bucket.count / maxCount) * 100);
            return (
              <div key={bucket.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{bucket.label}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {bucket.count} img · avg crop loss{" "}
                    <span
                      className={
                        bucket.avg_crop_loss_pct >= 15
                          ? "font-medium text-amber-500 dark:text-amber-400"
                          : "text-foreground"
                      }
                    >
                      {bucket.avg_crop_loss_pct}%
                    </span>
                  </span>
                </div>
                <Progress
                  value={Math.max(4, pct)}
                  className={`[&_[data-slot=progress-track]]:h-2 ${
                    bucket.avg_crop_loss_pct >= 15
                      ? "[&_[data-slot=progress-indicator]]:bg-amber-500"
                      : "[&_[data-slot=progress-indicator]]:bg-sky-500"
                  }`}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* High Crop Loss List */}
      {riskyItems.length > 0 && (
        <Alert className="border-amber-500/30 bg-amber-500/5">
          <AlertTriangle className="text-amber-500 dark:text-amber-400" />
          <AlertTitle className="text-amber-600 dark:text-amber-400">
            Images with Significant Automatic Cropping
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-3 text-xs">
            <p>
              Open the Cropper to manually frame subjects before training so important details
              aren&apos;t cut off by aspect-ratio bucketing.
            </p>
            <Card size="sm" className="gap-0 py-0">
              {riskyItems.slice(0, 15).map((entry, idx) => {
                const item = itemsById.get(entry.item_id);
                return (
                  <div key={entry.item_id}>
                    {idx > 0 && <Separator />}
                    <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{entry.filename}</div>
                        <div className="text-muted-foreground">
                          Bucket {entry.bucket_label} · {entry.crop_loss_pct}% area cropped
                        </div>
                      </div>
                      {item && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => onOpenCropper(item)}
                        >
                          <Crop className="size-3" />
                          Crop
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </Card>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
