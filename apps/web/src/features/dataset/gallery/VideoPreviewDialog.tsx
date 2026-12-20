import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFileSize, formatFps } from "@/lib/format";

interface VideoPreviewDialogProps {
  item: DatasetItem | null;
  imageRevision: number;
  onClose: () => void;
}

export function VideoPreviewDialog({ item, imageRevision, onClose }: VideoPreviewDialogProps) {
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
                {formatDurationSec(item.duration_sec)}
              </Badge>
              {item.fps !== null && item.fps !== undefined && item.fps > 0 && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                  {formatFps(item.fps)}
                </Badge>
              )}
              {item.frame_count !== null &&
                item.frame_count !== undefined &&
                item.frame_count > 0 && (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px] tabular-nums">
                    {item.frame_count} frames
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
            <video
              key={mediaSrc}
              controls
              preload="metadata"
              playsInline
              width={item.width}
              height={item.height}
              poster={posterSrc}
              src={mediaSrc}
              className="max-h-[65dvh] w-full rounded-lg bg-black object-contain"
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
      </DialogContent>
    </Dialog>
  );
}
