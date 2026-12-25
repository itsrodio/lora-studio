import { cn } from "cn";
import { Images, Scissors } from "lucide-react";
import { getModalityTheme } from "@/lib/modality-theme";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VideoPlayer } from "@/components/video-player";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFileSize, formatFps } from "@/lib/format";

interface VideoPreviewDialogProps {
  item: DatasetItem | null;
  imageRevision: number;
  onClose: () => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
}

export function VideoPreviewDialog({
  item,
  imageRevision,
  onClose,
  onExtractKeyframes,
}: VideoPreviewDialogProps) {
  const revisionQuery = imageRevision > 0 ? `?v=${imageRevision}` : "";
  const posterSrc = item ? `${resolveApiUrl(item.thumb_url)}${revisionQuery}` : undefined;
  const mediaSrc = item?.media_url ? `${resolveApiUrl(item.media_url)}${revisionQuery}` : undefined;

  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 text-sm">{item?.filename ?? "Clip"}</DialogTitle>
          {item && (
            <DialogDescription className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                {item.width}×{item.height}
              </Badge>
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                {formatDurationSec(item.effective_duration_sec ?? item.duration_sec)}
              </Badge>
              {item.is_trimmed && (
                <Badge
                  className={cn(
                    "h-5 gap-1 px-1.5 text-[10px] tabular-nums",
                    getModalityTheme("video").solidBadgeClass,
                  )}
                >
                  <Scissors className="size-2.5" aria-hidden="true" />
                  Trim: {formatDurationSec(item.trim_start_sec ?? 0)}–
                  {formatDurationSec(item.trim_end_sec ?? item.duration_sec)}
                </Badge>
              )}
              {item.fps !== null && item.fps !== undefined && item.fps > 0 && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                  {formatFps(item.fps)}
                </Badge>
              )}
              {(item.effective_frame_count ?? item.frame_count) !== null &&
                (item.effective_frame_count ?? item.frame_count) !== undefined &&
                (item.effective_frame_count ?? item.frame_count)! > 0 && (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px] tabular-nums">
                    {item.effective_frame_count ?? item.frame_count} frames
                  </Badge>
                )}
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                Bucket {item.bucket_label}
              </Badge>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {formatFileSize(item.file_size)}
              </span>
            </DialogDescription>
          )}
        </DialogHeader>

        {item && mediaSrc && (
          <div className="space-y-3">
            <VideoPlayer
              key={mediaSrc}
              src={mediaSrc}
              poster={posterSrc}
              width={item.width}
              height={item.height}
              fps={item.fps}
              frameCount={item.frame_count}
              durationHint={item.duration_sec}
              trimRange={
                item.is_trimmed
                  ? {
                      start: item.trim_start_sec ?? 0,
                      end: item.trim_end_sec ?? item.duration_sec ?? 0,
                    }
                  : null
              }
              videoClassName="max-h-[62dvh]"
            />
            {item.caption ? (
              <p className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs leading-relaxed text-foreground">
                {item.caption}
              </p>
            ) : (
              <p className="text-xs italic text-amber-500/90">No caption yet</p>
            )}
          </div>
        )}

        {item && onExtractKeyframes && (
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                onExtractKeyframes(item);
              }}
            >
              <Images className="size-3.5" />
              Extract Keyframes
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
