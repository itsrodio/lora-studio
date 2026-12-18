import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Crop,
  Eraser,
  Info,
  Maximize2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BucketDistributionResponse, DatasetAnalyticsResponse } from "@/lib/api";

interface BucketHealthHeaderProps {
  distribution: BucketDistributionResponse;
  analytics: DatasetAnalyticsResponse | null;
  onRescanQuality: () => void;
  onOpenAutotag: () => void;
  onOpenDuplicates: () => void;
  onCleanVlmFiller: () => void;
  onOpenUpscaleLowRes: () => void;
  onOpenAutoCrop: () => void;
  onFilterGallery: (qualityFilter: string) => void;
}

export function BucketHealthHeader({
  distribution,
  analytics,
  onRescanQuality,
  onOpenAutotag,
  onOpenDuplicates,
  onCleanVlmFiller,
  onOpenUpscaleLowRes,
  onOpenAutoCrop,
  onFilterGallery,
}: BucketHealthHeaderProps) {
  return (
    <>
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
                <div className="flex flex-wrap items-center gap-1.5">
                  {w.code === "uncaptioned" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onOpenAutotag}>
                      <Sparkles className="size-3" />
                      Auto-Tag
                    </Button>
                  )}
                  {w.code === "vlm_filler" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onCleanVlmFiller}>
                      <Eraser className="size-3" />
                      Strip Filler
                    </Button>
                  )}
                  {w.code === "low_res" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={onOpenUpscaleLowRes}
                    >
                      <Maximize2 className="size-3" />
                      Upscale
                    </Button>
                  )}
                  {w.code === "duplicates" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onOpenDuplicates}>
                      <Copy className="size-3" />
                      Clean Duplicates
                    </Button>
                  )}
                  {w.code === "high_crop_loss" && (
                    <Button type="button" size="xs" variant="secondary" onClick={onOpenAutoCrop}>
                      <Crop className="size-3" />
                      Auto-Crop
                    </Button>
                  )}
                  {(w.code === "uncaptioned" ||
                    w.code === "missing_trigger" ||
                    w.code === "low_res" ||
                    w.code === "blurry" ||
                    w.code === "high_crop_loss") && (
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
    </>
  );
}
