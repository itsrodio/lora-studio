import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  Crop,
  Eraser,
  Info,
  Maximize2,
  RefreshCw,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import type { BucketDistributionResponse, DatasetAnalyticsResponse, DatasetItem } from "@/lib/api";

interface BucketVisualizerProps {
  distribution: BucketDistributionResponse | null;
  analytics: DatasetAnalyticsResponse | null;
  itemsById: Map<string, DatasetItem>;
  onOpenPhotoCrop: (item: DatasetItem) => void;
  onOpenDuplicates: () => void;
  onOpenUpscaleLowRes: () => void;
  onOpenAutoCrop: () => void;
  onCleanVlmFiller: () => void;
  onRescanQuality: () => void;
  onFilterGallery: (qualityFilter: string) => void;
}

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

export function BucketVisualizer({
  distribution,
  analytics,
  itemsById,
  onOpenPhotoCrop,
  onOpenDuplicates,
  onOpenUpscaleLowRes,
  onOpenAutoCrop,
  onCleanVlmFiller,
  onRescanQuality,
  onFilterGallery,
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
      {/* Top KPI Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Active Training Images</div>
            <div className="text-xl font-semibold tabular-nums">
              {analytics?.active_items ?? distribution.total_items}
              {analytics && analytics.excluded_items > 0 && (
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  (+{analytics.excluded_items} excluded)
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Target {distribution.target_resolution}px · {distribution.buckets.length} bucket(s)
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Caption Length &amp; CLIP Tokens</div>
            <div className="text-xl font-semibold tabular-nums">
              {analytics ? `${analytics.captions.avg_words} words` : "—"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {analytics
                ? `~${analytics.captions.avg_clip_tokens} CLIP tok · ${analytics.captions.over_clip_limit_count} over 75`
                : ""}
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Low-Res / Blurry Frames</div>
            <div className="flex items-baseline gap-2 text-xl font-semibold tabular-nums">
              <span
                className={
                  (analytics?.resolution.low_res_count ?? 0) > 0
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {analytics?.resolution.low_res_count ?? 0} low-res
              </span>
              <span className="text-xs text-muted-foreground">/</span>
              <span
                className={
                  (analytics?.blurry_count ?? 0) > 0
                    ? "text-rose-500 dark:text-rose-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {analytics?.blurry_count ?? 0} soft
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {analytics
                ? `Short side median ${analytics.resolution.median_short_side}px (min ${analytics.resolution.low_res_threshold}px)`
                : ""}
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Duplicates &amp; Crop Risk</div>
            <div className="flex items-baseline gap-2 text-xl font-semibold tabular-nums">
              <span
                className={
                  (analytics?.duplicate_groups_count ?? 0) > 0
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {analytics?.duplicate_groups_count ?? 0} dup grp
              </span>
              <span className="text-xs text-muted-foreground">/</span>
              <span
                className={
                  distribution.high_crop_loss_count > 0
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {distribution.high_crop_loss_count} crop
              </span>
            </div>
            <div className="flex items-center gap-1.5 pt-0.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-5 px-1.5 text-[11px]"
                onClick={onRescanQuality}
              >
                <RefreshCw className="size-2.5" />
                Rescan
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-5 px-1.5 text-[11px]"
                onClick={onOpenDuplicates}
              >
                <Copy className="size-2.5" />
                Duplicates
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Pre-flight Health Warnings */}
      {analytics && analytics.warnings.length > 0 ? (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertTriangle className="size-4 text-amber-500" />
              Dataset Health Checks ({analytics.warnings.length})
            </CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {analytics.captions.filler_phrase_count > 0 && (
                <Button type="button" size="xs" variant="outline" onClick={onCleanVlmFiller}>
                  <Eraser className="size-3" />
                  Strip VLM Filler
                </Button>
              )}
              {analytics.resolution.low_res_count > 0 && (
                <Button type="button" size="xs" variant="outline" onClick={onOpenUpscaleLowRes}>
                  <Maximize2 className="size-3" />
                  Upscale Low-Res
                </Button>
              )}
              {analytics.duplicate_groups_count > 0 && (
                <Button type="button" size="xs" variant="outline" onClick={onOpenDuplicates}>
                  <Copy className="size-3" />
                  Clean Duplicates
                </Button>
              )}
              {distribution.high_crop_loss_count > 0 && (
                <Button type="button" size="xs" variant="outline" onClick={onOpenAutoCrop}>
                  <Crop className="size-3" />
                  Smart Auto-Crop
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {analytics.warnings.map((w) => (
              <div
                key={w.code}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  w.severity === "error"
                    ? "border-destructive/40 bg-destructive/5"
                    : w.severity === "warning"
                      ? "border-amber-500/35 bg-amber-500/5"
                      : "border-border bg-muted/25"
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 font-medium">
                    {w.severity === "info" ? (
                      <Info className="size-3.5 shrink-0 text-sky-500" />
                    ) : (
                      <AlertTriangle
                        className={`size-3.5 shrink-0 ${
                          w.severity === "error" ? "text-destructive" : "text-amber-500"
                        }`}
                      />
                    )}
                    <span>{w.title}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{w.detail}</p>
                </div>
                {(w.code === "uncaptioned" ||
                  w.code === "missing_trigger" ||
                  w.code === "low_res" ||
                  w.code === "blurry" ||
                  w.code === "high_crop_loss") && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => onFilterGallery(w.code === "uncaptioned" ? "untagged" : w.code)}
                  >
                    Filter in Gallery
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (
        analytics && (
          <Alert className="border-emerald-500/35 bg-emerald-500/5">
            <CheckCircle2 className="text-emerald-500" />
            <AlertTitle className="text-xs text-emerald-600 dark:text-emerald-400">
              Dataset looks healthy and ready for LoRA training
            </AlertTitle>
            <AlertDescription className="text-[11px]">
              No missing captions, duplicates, low-res frames, or severe crop-loss issues detected.
            </AlertDescription>
          </Alert>
        )
      )}

      {/* Balance Charts: Orientation + Framing */}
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
                    className="[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-indicator]]:bg-indigo-500"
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
                        : "[&_[data-slot=progress-indicator]]:bg-emerald-500"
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

      {/* Low-Res & Blurry Actionable Lists */}
      {(lowResItems.length > 0 || blurryItems.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {lowResItems.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="text-sm">
                  Low-Resolution Images ({lowResItems.length})
                </CardTitle>
                <Button type="button" size="xs" onClick={onOpenUpscaleLowRes}>
                  <Maximize2 className="size-3" />
                  Upscale All
                </Button>
              </CardHeader>
              <CardContent>
                <ItemGroup className="gap-0">
                  {lowResItems.slice(0, 8).map((item, idx) => (
                    <div key={item.id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0 px-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs">{item.filename}</ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            {item.effective_width}×{item.effective_height}px
                          </ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onOpenPhotoCrop(item)}
                          >
                            Inspect
                          </Button>
                        </ItemActions>
                      </Item>
                    </div>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}

          {blurryItems.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="text-sm">
                  Soft / Potentially Blurry ({blurryItems.length})
                </CardTitle>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => onFilterGallery("blurry")}
                >
                  View in Gallery
                </Button>
              </CardHeader>
              <CardContent>
                <ItemGroup className="gap-0">
                  {blurryItems.slice(0, 8).map((item, idx) => (
                    <div key={item.id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0 px-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs">{item.filename}</ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            Sharpness {Math.round(item.blur_score ?? 0)} · {item.width}×
                            {item.height}
                          </ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Badge variant="outline" className="h-5 text-[10px] text-rose-500">
                            Soft
                          </Badge>
                        </ItemActions>
                      </Item>
                    </div>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* High Crop Loss List */}
      {riskyItems.length > 0 && (
        <Alert className="border-amber-500/30 bg-amber-500/5">
          <AlertTriangle className="text-amber-500 dark:text-amber-400" />
          <AlertTitle className="text-amber-600 dark:text-amber-400">
            Images with Significant Automatic Cropping
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-3 text-xs">
            <p>
              Use Smart Auto-Crop or open any photo in Crop mode to frame subjects before training
              so important details aren&apos;t cut off by aspect-ratio bucketing.
            </p>
            <Card size="sm" className="gap-0 py-0">
              <ItemGroup className="gap-0">
                {riskyItems.slice(0, 15).map((entry, idx) => {
                  const item = itemsById.get(entry.item_id);
                  return (
                    <div key={entry.item_id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs text-foreground">
                            {entry.filename}
                          </ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            Bucket {entry.bucket_label} · {entry.crop_loss_pct}% area cropped
                          </ItemDescription>
                        </ItemContent>
                        {item && (
                          <ItemActions>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => onOpenPhotoCrop(item)}
                            >
                              <Crop className="size-3" />
                              Crop in Editor
                            </Button>
                          </ItemActions>
                        )}
                      </Item>
                    </div>
                  );
                })}
              </ItemGroup>
            </Card>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
