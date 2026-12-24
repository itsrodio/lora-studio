import { cn } from "cn";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eraser,
  Film,
  Gauge,
  Info,
  Play,
  Scissors,
  Sparkles,
} from "lucide-react";
import { useMemo } from "react";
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
import type {
  BucketDistributionResponse,
  DatasetAnalyticsResponse,
  DatasetItem,
  DatasetSummary,
} from "@/lib/api";
import { formatDurationSec, formatFps } from "@/lib/format";
import { getModalityTheme } from "@/lib/modality-theme";
import { VideoGuidedPipelineCard } from "./VideoGuidedPipelineCard";
import { buildVideoPipeline } from "./videoPipeline";

interface VideoHealthViewProps {
  activeDataset: DatasetSummary | null;
  allItems: DatasetItem[];
  distribution: BucketDistributionResponse | null;
  analytics: DatasetAnalyticsResponse | null;
  itemsById: Map<string, DatasetItem>;
  onTrainDataset?: (datasetId: string) => void;
  onPlayVideo: (item: DatasetItem) => void;
  onOpenVideoSplit: () => void;
  onOpenVideoFps: () => void;
  onOpenVideoCaption: () => void;
  onCleanVlmFiller: () => void;
  onFilterGallery: (qualityFilter: string) => void;
}

export function VideoHealthView({
  activeDataset,
  allItems,
  distribution,
  analytics,
  itemsById,
  onTrainDataset,
  onPlayVideo,
  onOpenVideoSplit,
  onOpenVideoFps,
  onOpenVideoCaption,
  onCleanVlmFiller,
  onFilterGallery,
}: VideoHealthViewProps) {
  const video = analytics?.video ?? null;
  const pipeline = useMemo(
    () => buildVideoPipeline({ activeDataset, analytics, allItems }),
    [activeDataset, analytics, allItems],
  );

  if (!analytics || analytics.total_items === 0 || !video) {
    return (
      <Card>
        <CardContent>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Film />
              </EmptyMedia>
              <EmptyTitle>No video health analytics yet</EmptyTitle>
              <EmptyDescription>
                Import video clips to inspect clip durations, frame rate consistency, resolution
                readiness, and caption coverage.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  const videoTheme = getModalityTheme("video");
  const fpsDistribution = video.fps_distribution ?? [];
  const tooShortItems = (video.too_short_item_ids ?? [])
    .map((id) => itemsById.get(id))
    .filter((it): it is DatasetItem => Boolean(it));
  const tooLongItems = (video.too_long_item_ids ?? [])
    .map((id) => itemsById.get(id))
    .filter((it): it is DatasetItem => Boolean(it));
  const lowResItems = (analytics.resolution.low_res_item_ids ?? [])
    .map((id) => itemsById.get(id))
    .filter((it): it is DatasetItem => Boolean(it));

  return (
    <div className="space-y-5">
      <VideoGuidedPipelineCard
        pipeline={pipeline}
        onRunStep={(stepId) => {
          if (stepId === "split") onOpenVideoSplit();
          else if (stepId === "fps") onOpenVideoFps();
          else onOpenVideoCaption();
        }}
        onTrainDataset={
          activeDataset && onTrainDataset ? () => onTrainDataset(activeDataset.id) : undefined
        }
      />

      {/* Top KPI Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Active Video Clips</div>
            <div className="text-xl font-semibold tabular-nums">
              {analytics.active_items}
              {analytics.excluded_items > 0 && (
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  (+{analytics.excluded_items} excluded)
                </span>
              )}
            </div>
            <div className="text-[11px] tabular-nums text-muted-foreground">
              {formatDurationSec(video.total_duration_sec)} total · {video.total_frames} frames
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Clip Duration</div>
            <div className="text-xl font-semibold tabular-nums">
              {formatDurationSec(video.median_duration_sec)} median
            </div>
            <div className="text-[11px] tabular-nums text-muted-foreground">
              {formatDurationSec(video.min_duration_sec)}–
              {formatDurationSec(video.max_duration_sec)} · {video.trimmed_count} trimmed
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Frame Rate Consistency</div>
            <div className="flex items-baseline gap-2 text-xl font-semibold tabular-nums">
              <span>{video.dominant_fps ? formatFps(video.dominant_fps) : "—"}</span>
              {video.fps_mismatch_count > 0 && (
                <span className="text-xs font-medium text-amber-500 dark:text-amber-400">
                  ({video.fps_mismatch_count} mismatch)
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {fpsDistribution.length} distinct FPS bucket(s)
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="text-xs text-muted-foreground">Resolution &amp; Captions</div>
            <div className="flex items-baseline gap-2 text-xl font-semibold tabular-nums">
              <span
                className={
                  analytics.resolution.low_res_count > 0
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {analytics.resolution.low_res_count} low-res
              </span>
              <span className="text-xs text-muted-foreground">/</span>
              <span
                className={
                  analytics.captions.uncaptioned_count > 0
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-emerald-500 dark:text-emerald-400"
                }
              >
                {analytics.captions.uncaptioned_count} untagged
              </span>
            </div>
            <div className="text-[11px] tabular-nums text-muted-foreground">
              Target {analytics.resolution.target_resolution}px (min{" "}
              {analytics.resolution.low_res_threshold}px)
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Health Checks */}
      {analytics.warnings.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertTriangle className="size-4 text-amber-500" />
              Video Health Checks ({analytics.warnings.length})
            </CardTitle>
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
                <div className="flex flex-wrap items-center gap-1.5">
                  {w.code === "too_long" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onOpenVideoSplit}>
                      <Scissors className="size-3" />
                      Scene Split
                    </Button>
                  )}
                  {w.code === "fps_mismatch" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onOpenVideoFps}>
                      <Gauge className="size-3" />
                      Resample FPS
                    </Button>
                  )}
                  {w.code === "uncaptioned" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={onOpenVideoCaption}
                    >
                      <Sparkles className="size-3" />
                      Video Caption
                    </Button>
                  )}
                  {w.code === "vlm_filler" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onCleanVlmFiller}>
                      <Eraser className="size-3" />
                      Strip Filler
                    </Button>
                  )}
                  {(w.code === "uncaptioned" ||
                    w.code === "missing_trigger" ||
                    w.code === "low_res" ||
                    w.code === "too_short" ||
                    w.code === "too_long" ||
                    w.code === "fps_mismatch") && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        onFilterGallery(w.code === "uncaptioned" ? "untagged" : w.code)
                      }
                    >
                      Filter in Gallery
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (
        <Alert className="flex flex-wrap items-center justify-between gap-2 border-emerald-500/35 bg-emerald-500/5">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-4 text-emerald-500" />
            <div>
              <AlertTitle className="text-xs text-emerald-600 dark:text-emerald-400">
                Video clips look healthy and ready for LoRA training
              </AlertTitle>
              <AlertDescription className="text-[11px]">
                Durations, frame rates, resolutions, and captions are consistent across clips.
              </AlertDescription>
            </div>
          </div>
          {activeDataset && onTrainDataset && (
            <Button type="button" size="xs" onClick={() => onTrainDataset(activeDataset.id)}>
              Train LoRA →
            </Button>
          )}
        </Alert>
      )}

      {/* Distributions */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="sm">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" />
              Frame Rate Distribution
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {fpsDistribution.length === 0 ? (
              <p className="text-xs text-muted-foreground">No FPS metadata reported.</p>
            ) : (
              fpsDistribution.map((entry) => (
                <div key={entry.label} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between tabular-nums">
                    <span className="font-medium">{entry.label}</span>
                    <span className="text-muted-foreground">
                      {entry.count} clip(s) ({entry.percentage}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full", videoTheme.barFillClass)}
                      style={{ width: `${Math.max(2, entry.percentage)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Film className={cn("size-4", videoTheme.iconClass)} />
              Orientation &amp; Aspect Buckets
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {analytics.orientations.map((o) => (
                <Badge
                  key={o.label}
                  variant="outline"
                  className="text-[11px] capitalize tabular-nums"
                >
                  {o.label}: {o.count} ({o.percentage}%)
                </Badge>
              ))}
            </div>
            <div className="space-y-2">
              {(distribution?.buckets ?? []).slice(0, 5).map((b) => {
                const pct =
                  distribution && distribution.total_items > 0
                    ? Math.round((b.count / distribution.total_items) * 100)
                    : 0;
                return (
                  <div key={b.label} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between tabular-nums">
                      <span className="font-medium">{b.label}</span>
                      <span className="text-muted-foreground">
                        {b.count} clip(s) ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full", videoTheme.barFillClass)}
                        style={{ width: `${Math.max(2, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Actionable Clip Lists */}
      {(tooShortItems.length > 0 || tooLongItems.length > 0 || lowResItems.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-3">
          <ClipListCard
            title={`Too Short (<1s) · ${tooShortItems.length}`}
            items={tooShortItems}
            onPlayVideo={onPlayVideo}
          />
          <ClipListCard
            title={`Too Long (>10s) · ${tooLongItems.length}`}
            items={tooLongItems}
            onPlayVideo={onPlayVideo}
          />
          <ClipListCard
            title={`Low Resolution · ${lowResItems.length}`}
            items={lowResItems}
            onPlayVideo={onPlayVideo}
          />
        </div>
      )}
    </div>
  );
}

function ClipListCard({
  title,
  items,
  onPlayVideo,
}: {
  title: string;
  items: DatasetItem[];
  onPlayVideo: (item: DatasetItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Card size="sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {items.slice(0, 6).map((clip) => (
          <button
            key={clip.id}
            type="button"
            onClick={() => onPlayVideo(clip)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted/50"
          >
            <div className="min-w-0">
              <div className="truncate font-medium">{clip.filename}</div>
              <div className="flex items-center gap-1.5 text-[10px] tabular-nums text-muted-foreground">
                {clip.is_trimmed && (
                  <Scissors className={cn("size-2.5", getModalityTheme("video").iconClass)} />
                )}
                <span>{formatDurationSec(clip.effective_duration_sec ?? clip.duration_sec)}</span>
                <span>·</span>
                <span>
                  {clip.width}×{clip.height}
                </span>
              </div>
            </div>
            <Play className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </CardContent>
    </Card>
  );
}
