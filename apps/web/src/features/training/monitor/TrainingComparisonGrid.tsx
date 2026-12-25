import { ChevronLeft, ChevronRight, Download, Film, Grid2x2 } from "lucide-react";
import { useMemo } from "react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { VideoPlayer } from "@/components/video-player";
import { resolveApiUrl, type ComparisonItem, type TrainingCheckpoint } from "@/lib/api";

interface TrainingComparisonGridProps {
  items: ComparisonItem[];
  checkpoints: TrainingCheckpoint[];
  lightboxId: string | null;
  onSelectLightbox: (id: string | null) => void;
}

export function TrainingComparisonGrid({
  items,
  checkpoints,
  lightboxId,
  onSelectLightbox,
}: TrainingComparisonGridProps) {
  const columns = useMemo(() => {
    const seen = new Map<
      string,
      { key: string; label: string; filename: string | null; isBase: boolean }
    >();
    for (const item of items) {
      const key = item.is_base ? "__BASE__" : (item.checkpoint_filename ?? item.checkpoint_label);
      if (!seen.has(key)) {
        seen.set(key, {
          key,
          label: item.checkpoint_label,
          filename: item.checkpoint_filename ?? null,
          isBase: Boolean(item.is_base),
        });
      }
    }
    return [...seen.values()];
  }, [items]);

  const rows = useMemo(() => {
    const byPrompt = new Map<
      number,
      { promptIndex: number; prompt: string; seed: number; cells: Map<string, ComparisonItem> }
    >();
    for (const item of items) {
      const key = item.is_base ? "__BASE__" : (item.checkpoint_filename ?? item.checkpoint_label);
      let row = byPrompt.get(item.prompt_index);
      if (!row) {
        row = {
          promptIndex: item.prompt_index,
          prompt: item.prompt,
          seed: item.seed,
          cells: new Map(),
        };
        byPrompt.set(item.prompt_index, row);
      }
      row.cells.set(key, item);
    }
    return [...byPrompt.values()].sort((a, b) => a.promptIndex - b.promptIndex);
  }, [items]);

  const activeLightboxItem = items.find((it) => it.id === lightboxId) ?? null;
  const lightboxSiblings = useMemo(() => {
    if (!activeLightboxItem) return [];
    return items.filter(
      (it) => it.prompt_index === activeLightboxItem.prompt_index && it.status === "ready",
    );
  }, [activeLightboxItem, items]);
  const lightboxIdx = activeLightboxItem
    ? lightboxSiblings.findIndex((it) => it.id === activeLightboxItem.id)
    : -1;
  const lightboxCheckpoint = activeLightboxItem?.checkpoint_filename
    ? checkpoints.find((c) => c.filename === activeLightboxItem.checkpoint_filename)
    : undefined;

  return (
    <>
      {rows.length === 0 ? (
        <Empty className="border border-border p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Grid2x2 />
            </EmptyMedia>
            <EmptyDescription className="text-xs">
              {checkpoints.length === 0
                ? "No checkpoints saved yet. Finish a training run to compare steps here."
                : "Click Generate Previews to render your prompts across the selected checkpoints."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table
            className="w-full table-fixed border-collapse text-xs"
            style={{ minWidth: `${208 + columns.length * 200}px` }}
          >
            <colgroup>
              <col className="w-52" />
              {columns.map((col) => (
                <col key={col.key} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                  Prompt / Seed
                </th>
                {columns.map((col) => {
                  const cp = col.filename
                    ? checkpoints.find((c) => c.filename === col.filename)
                    : undefined;
                  return (
                    <th key={col.key} className="px-2.5 py-2 text-left font-medium text-foreground">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">{col.label}</span>
                        {cp && (
                          <a
                            href={resolveApiUrl(cp.download_url)}
                            download={cp.filename}
                            title={`Download ${cp.filename}`}
                            className="shrink-0 text-muted-foreground hover:text-primary"
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.promptIndex} className="align-top">
                  <td className="p-3">
                    <p className="line-clamp-4 leading-snug text-foreground">{row.prompt}</p>
                    <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                      seed {row.seed}
                    </p>
                  </td>
                  {columns.map((col) => {
                    const cell = row.cells.get(col.key);
                    if (!cell) {
                      return <td key={col.key} className="p-2" />;
                    }
                    const isVideo = cell.media_type === "video";
                    return (
                      <td key={col.key} className="p-2">
                        <button
                          type="button"
                          disabled={cell.status !== "ready" || !cell.url}
                          onClick={() => cell.status === "ready" && onSelectLightbox(cell.id)}
                          className="group block w-full cursor-pointer overflow-hidden rounded-md border border-border bg-muted/20 text-left disabled:cursor-default"
                        >
                          <AspectRatio
                            ratio={isVideo ? 16 / 9 : 1}
                            className="relative w-full overflow-hidden bg-muted/40"
                          >
                            {cell.status === "ready" && cell.url ? (
                              isVideo ? (
                                <>
                                  <video
                                    src={resolveApiUrl(cell.url)}
                                    muted
                                    loop
                                    playsInline
                                    preload="metadata"
                                    className="absolute inset-0 block size-full bg-black object-cover"
                                  />
                                  <Badge className="pointer-events-none absolute top-1.5 right-1.5 h-4.5 gap-1 border-0 bg-black/75 px-1.5 text-[10px] text-white">
                                    <Film className="size-2.5" aria-hidden="true" />
                                    Video
                                  </Badge>
                                </>
                              ) : (
                                <img
                                  src={resolveApiUrl(cell.url)}
                                  alt={`${cell.checkpoint_label} — ${cell.prompt}`}
                                  loading="lazy"
                                  className="absolute inset-0 block size-full object-cover transition duration-300 group-hover:scale-105"
                                />
                              )
                            ) : cell.status === "failed" ? (
                              <div className="absolute inset-0 flex items-center justify-center p-2 text-center text-[10px] text-destructive">
                                {cell.error || "Failed"}
                              </div>
                            ) : (
                              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-[10px] text-muted-foreground">
                                {cell.status === "running" && <Spinner className="size-4" />}
                                <span>{cell.status === "running" ? "Rendering..." : "Queued"}</span>
                              </div>
                            )}
                          </AspectRatio>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={Boolean(activeLightboxItem)}
        onOpenChange={(open) => {
          if (!open) onSelectLightbox(null);
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6 text-sm">
              <span>{activeLightboxItem?.checkpoint_label ?? "Preview"}</span>
              {lightboxCheckpoint && (
                <a
                  href={resolveApiUrl(lightboxCheckpoint.download_url)}
                  download={lightboxCheckpoint.filename}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted"
                >
                  <Download className="size-3" />
                  Download .safetensors
                </a>
              )}
            </DialogTitle>
          </DialogHeader>
          {activeLightboxItem?.url && (
            <div className="space-y-3">
              {activeLightboxItem.media_type === "video" ? (
                <VideoPlayer
                  key={activeLightboxItem.url}
                  src={resolveApiUrl(activeLightboxItem.url)}
                  autoPlay
                  defaultLoop
                  videoClassName="max-h-[62vh]"
                />
              ) : (
                <img
                  src={resolveApiUrl(activeLightboxItem.url)}
                  alt={activeLightboxItem.prompt}
                  className="mx-auto max-h-[65vh] rounded-lg object-contain"
                />
              )}
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {activeLightboxItem.prompt} · seed {activeLightboxItem.seed}
                </p>
                {lightboxSiblings.length > 1 && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label="Previous checkpoint"
                      disabled={lightboxIdx <= 0}
                      onClick={() => {
                        const prev = lightboxSiblings[lightboxIdx - 1];
                        if (prev) onSelectLightbox(prev.id);
                      }}
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label="Next checkpoint"
                      disabled={lightboxIdx >= lightboxSiblings.length - 1}
                      onClick={() => {
                        const next = lightboxSiblings[lightboxIdx + 1];
                        if (next) onSelectLightbox(next.id);
                      }}
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
