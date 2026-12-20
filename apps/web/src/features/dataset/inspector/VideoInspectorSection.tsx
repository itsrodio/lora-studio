import { AlertTriangle, Eye, EyeOff, Maximize2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFileSize, formatFps } from "@/lib/format";

interface VideoInspectorSectionProps {
  activeItem: DatasetItem;
  imageRevision: number;
  onExpandPlayer: (item: DatasetItem) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
}

export function VideoInspectorSection({
  activeItem,
  imageRevision,
  onExpandPlayer,
  onToggleExclude,
}: VideoInspectorSectionProps) {
  const revisionQuery = imageRevision > 0 ? `?v=${imageRevision}` : "";
  const posterSrc = `${resolveApiUrl(activeItem.thumb_url)}${revisionQuery}`;
  const mediaSrc = activeItem.media_url
    ? `${resolveApiUrl(activeItem.media_url)}${revisionQuery}`
    : undefined;

  return (
    <div className="space-y-4">
      {mediaSrc && (
        <video
          key={mediaSrc}
          controls
          preload="metadata"
          playsInline
          width={activeItem.width}
          height={activeItem.height}
          poster={posterSrc}
          src={mediaSrc}
          className="max-h-48 w-full rounded-lg border border-border bg-black object-contain"
        />
      )}

      <div className="space-y-1 text-xs">
        <div className="truncate font-semibold" title={activeItem.filename}>
          {activeItem.filename}
        </div>
        <div className="tabular-nums text-muted-foreground">
          {activeItem.width}×{activeItem.height} · {formatDurationSec(activeItem.duration_sec)} ·{" "}
          {formatFps(activeItem.fps)}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-muted-foreground">
          {activeItem.frame_count !== null &&
            activeItem.frame_count !== undefined &&
            activeItem.frame_count > 0 && <span>{activeItem.frame_count} frames</span>}
          <span>Bucket {activeItem.bucket_label}</span>
          <span>{formatFileSize(activeItem.file_size)}</span>
        </div>
        {activeItem.is_low_res && (
          <div className="flex flex-wrap gap-1 pt-1">
            <Badge
              variant="outline"
              className="h-5 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400"
            >
              <AlertTriangle className="size-2.5" />
              Low Resolution
            </Badge>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          onClick={() => onExpandPlayer(activeItem)}
        >
          <Maximize2 className="size-3" />
          Expand Player
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void onToggleExclude(activeItem)}
        >
          {activeItem.status === "excluded" ? (
            <>
              <Eye className="size-3" /> Include
            </>
          ) : (
            <>
              <EyeOff className="size-3" /> Exclude
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
