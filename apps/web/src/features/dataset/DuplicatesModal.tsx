import { cn } from "cn";
import { CheckCircle2, Copy, EyeOff, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { api, type DuplicateGroup, type DuplicatesResponse, resolveApiUrl } from "@/lib/api";
import { formatFileSize } from "@/lib/format";

interface DuplicatesModalProps {
  open: boolean;
  datasetId: string;
  onClose: () => void;
  onChanged: () => void;
}

export function DuplicatesModal({ open, datasetId, onClose, onChanged }: DuplicatesModalProps) {
  const [threshold, setThreshold] = useState(8);
  const [appliedThreshold, setAppliedThreshold] = useState(8);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [data, setData] = useState<DuplicatesResponse | null>(null);
  const scanSeqRef = useRef(0);

  const scan = useCallback(
    async (dist: number) => {
      const seq = ++scanSeqRef.current;
      setLoading(true);
      try {
        const res = await api.getDatasetDuplicates(datasetId, dist);
        if (seq !== scanSeqRef.current) return;
        setData(res);
      } catch (err) {
        if (seq !== scanSeqRef.current) return;
        toast.error(err instanceof Error ? err.message : "Failed to scan duplicates");
      } finally {
        if (seq === scanSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [datasetId],
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    const seq = ++scanSeqRef.current;

    async function runScan() {
      setLoading(true);
      try {
        const res = await api.getDatasetDuplicates(datasetId, appliedThreshold);
        if (!active || seq !== scanSeqRef.current) return;
        setData(res);
      } catch (err) {
        if (!active || seq !== scanSeqRef.current) return;
        toast.error(err instanceof Error ? err.message : "Failed to scan duplicates");
      } finally {
        if (active && seq === scanSeqRef.current) {
          setLoading(false);
        }
      }
    }

    void runScan();
    return () => {
      active = false;
    };
  }, [open, datasetId, appliedThreshold]);

  const excludeGroupExtras = async (group: DuplicateGroup) => {
    const toExclude = group.items
      .filter((it) => it.item_id !== group.recommended_keep_id && it.status !== "excluded")
      .map((it) => it.item_id);
    if (toExclude.length === 0) {
      toast.info("Extra copies in this group are already excluded");
      return;
    }
    setApplying(true);
    try {
      await api.batchSetItemStatus(datasetId, { status: "excluded", item_ids: toExclude });
      toast.success(`Excluded ${toExclude.length} duplicate(s), kept sharpest copy`);
      await scan(threshold);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to exclude duplicates");
    } finally {
      setApplying(false);
    }
  };

  const excludeAllExtras = async () => {
    if (!data) return;
    const toExclude: string[] = [];
    for (const group of data.groups) {
      for (const it of group.items) {
        if (it.item_id !== group.recommended_keep_id && it.status !== "excluded") {
          toExclude.push(it.item_id);
        }
      }
    }
    if (toExclude.length === 0) {
      toast.info("All extra duplicates are already excluded");
      return;
    }
    setApplying(true);
    try {
      const res = await api.batchSetItemStatus(datasetId, {
        status: "excluded",
        item_ids: toExclude,
      });
      toast.success(`Excluded ${res.updated_count} duplicate image(s)`);
      await scan(threshold);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to exclude duplicates");
    } finally {
      setApplying(false);
    }
  };

  const actionableExtraCount =
    data?.groups.reduce(
      (acc, g) =>
        acc +
        g.items.filter((it) => it.item_id !== g.recommended_keep_id && it.status !== "excluded")
          .length,
      0,
    ) ?? 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !applying) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-11">
          <DialogTitle className="flex items-center gap-2">
            <Copy className={cn("size-4", getModalityTheme("image").iconClass)} />
            Duplicate &amp; Near-Duplicate Cleaner
          </DialogTitle>
          <DialogDescription>
            Groups exact SHA-256 matches and perceptually similar frames (dHash) so you can keep
            only the sharpest, highest-resolution shot.
          </DialogDescription>
        </DialogHeader>

        <div className="shrink-0 border-b bg-muted/20 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-48 flex-1 items-center gap-3">
              <span className="shrink-0 text-xs font-medium">
                Similarity tolerance: <span className="tabular-nums text-primary">{threshold}</span>
              </span>
              <Slider
                min={0}
                max={18}
                step={1}
                value={[threshold]}
                onValueChange={(vals) => {
                  const next = Array.isArray(vals) ? vals[0] : vals;
                  if (typeof next === "number") setThreshold(next);
                }}
                onValueCommitted={(vals) => {
                  const next = Array.isArray(vals) ? vals[0] : vals;
                  if (typeof next === "number") setAppliedThreshold(next);
                }}
                className="max-w-44"
              />
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                {threshold === 0
                  ? "Exact only"
                  : threshold <= 6
                    ? "Strict"
                    : threshold <= 10
                      ? "Balanced"
                      : "Loose"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={loading || applying}
                onClick={() => void scan(threshold)}
              >
                <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                Rescan
              </Button>
              {actionableExtraCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  disabled={loading || applying}
                  onClick={() => void excludeAllExtras()}
                >
                  <EyeOff className="size-3" />
                  Exclude All Extras ({actionableExtraCount})
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 [scrollbar-width:thin]">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-4 text-primary" />
              Scanning perceptual hashes &amp; sharpness...
            </div>
          ) : !data || data.groups.length === 0 ? (
            <Empty className="my-4 border border-dashed border-border/70 p-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CheckCircle2 className="text-emerald-500" />
                </EmptyMedia>
                <EmptyTitle className="text-sm">No duplicates found</EmptyTitle>
                <EmptyDescription className="text-xs">
                  Every image is visually distinct at tolerance {threshold}. Increase the slider to
                  catch looser pose/angle repeats.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="space-y-3">
              {data.groups.map((group, idx) => {
                const extrasActive = group.items.filter(
                  (it) => it.item_id !== group.recommended_keep_id && it.status !== "excluded",
                ).length;
                return (
                  <Card key={group.group_id} size="sm">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <CardTitle className="text-xs">
                          Cluster #{idx + 1} · {group.items.length} photos
                        </CardTitle>
                        <Badge
                          variant={group.match_type === "exact" ? "destructive" : "secondary"}
                          className="h-4.5 px-1.5 text-[10px]"
                        >
                          {group.match_type === "exact" ? "Exact Match" : "Near Duplicate"}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="shrink-0"
                        disabled={applying || extrasActive === 0}
                        onClick={() => void excludeGroupExtras(group)}
                      >
                        <EyeOff className="size-3" />
                        {extrasActive > 0 ? `Keep Best · Exclude ${extrasActive}` : "Resolved"}
                      </Button>
                    </CardHeader>
                    <CardContent className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                      {group.items.map((entry) => {
                        const isKeep = entry.item_id === group.recommended_keep_id;
                        const isExcluded = entry.status === "excluded";
                        return (
                          <div
                            key={entry.item_id}
                            className={`min-w-0 overflow-hidden rounded-lg border text-xs transition ${
                              isKeep
                                ? "border-emerald-500/60 bg-emerald-500/5"
                                : isExcluded
                                  ? "border-border/50 opacity-50"
                                  : "border-border"
                            }`}
                          >
                            <div className="relative aspect-square bg-muted">
                              <img
                                src={resolveApiUrl(entry.thumb_url)}
                                alt={entry.filename}
                                className="size-full object-cover"
                              />
                              <div className="absolute top-1.5 left-1.5 flex gap-1">
                                {isKeep ? (
                                  <Badge className="h-4.5 border-0 bg-emerald-500 px-1.5 text-[10px] text-zinc-950">
                                    <Sparkles className="size-2.5" />
                                    Best
                                  </Badge>
                                ) : isExcluded ? (
                                  <Badge className="h-4.5 border-0 bg-zinc-900/90 px-1.5 text-[10px] text-zinc-300">
                                    Excluded
                                  </Badge>
                                ) : (
                                  <Badge className="h-4.5 border-0 bg-amber-500/90 px-1.5 text-[10px] text-zinc-950">
                                    {entry.is_exact ? "Exact" : `Δ${entry.distance}`}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <div className="space-y-0.5 p-2">
                              <div
                                className="truncate text-[11px] font-medium"
                                title={entry.filename}
                              >
                                {entry.filename}
                              </div>
                              <div className="flex items-center justify-between text-[10px] tabular-nums text-muted-foreground">
                                <span>
                                  {entry.width}×{entry.height}
                                </span>
                                <span>{formatFileSize(entry.file_size)}</span>
                              </div>
                              {entry.blur_score !== null && entry.blur_score !== undefined && (
                                <div className="text-[10px] tabular-nums text-muted-foreground">
                                  Sharpness: {Math.round(entry.blur_score)}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none border-t bg-muted/40 px-5 py-3">
          <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={applying}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
