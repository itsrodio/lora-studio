import { Crop } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { BucketDistributionResponse, DatasetAnalyticsResponse } from "@/lib/api";
import { getModalityTheme } from "@/lib/modality-theme";

const FRAMING_LABELS: Record<string, string> = {
  close_up: "Close-up / Face",
  portrait: "Portrait / Bust",
  upper_body: "Upper Body / Mid",
  full_body: "Full Body",
  unclassified: "Unclassified",
};

const ORIENT_LABELS: Record<string, string> = {
  portrait: "Portrait (Vertical)",
  square: "Square (1:1)",
  landscape: "Landscape (Horizontal)",
};

interface BucketDistributionChartsProps {
  distribution: BucketDistributionResponse;
  analytics: DatasetAnalyticsResponse | null;
  maxCount: number;
  onOpenAutoCrop: () => void;
}

export function BucketDistributionCharts({
  distribution,
  analytics,
  maxCount,
  onOpenAutoCrop,
}: BucketDistributionChartsProps) {
  const imageTheme = getModalityTheme("image");

  return (
    <>
      {analytics && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Orientation Balance</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {analytics.orientations.map((entry) => (
                <div key={entry.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{ORIENT_LABELS[entry.label] ?? entry.label}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {entry.count} img ({entry.percentage}%)
                    </span>
                  </div>
                  <Progress
                    value={entry.count > 0 ? Math.max(3, entry.percentage) : 0}
                    className={`[&_[data-slot=progress-track]]:h-2 ${imageTheme.progressIndicatorClass}`}
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Shot Framing Balance (from Captions)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {analytics.framings.map((entry) => (
                <div key={entry.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">
                      {FRAMING_LABELS[entry.label] ?? entry.label}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {entry.count} img ({entry.percentage}%)
                    </span>
                  </div>
                  <Progress
                    value={entry.count > 0 ? Math.max(3, entry.percentage) : 0}
                    className={`[&_[data-slot=progress-track]]:h-2 ${
                      entry.label === "unclassified"
                        ? "[&_[data-slot=progress-indicator]]:bg-muted-foreground/45"
                        : imageTheme.progressIndicatorClass
                    }`}
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Aspect Ratio Buckets */}
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm">Aspect Ratio Bucket Distribution</CardTitle>
          <Button type="button" size="xs" variant="outline" onClick={onOpenAutoCrop}>
            <Crop className="size-3" />
            Smart Auto-Crop
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {distribution.buckets.map((bucket) => {
            const pct = Math.round((bucket.count / maxCount) * 100);
            const imageTheme = getModalityTheme("image");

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
                      : imageTheme.progressIndicatorClass
                  }`}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>
    </>
  );
}
