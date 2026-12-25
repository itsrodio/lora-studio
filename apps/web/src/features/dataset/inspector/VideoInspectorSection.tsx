import { AlertTriangle, Eye, EyeOff, Images, Maximize2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VideoPlayer, type VideoTrimRange } from "@/components/video-player";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec, formatFileSize, formatFps } from "@/lib/format";
import { VideoTrimControls } from "./VideoTrimControls";

interface VideoInspectorSectionProps {
  activeItem: DatasetItem;
  imageRevision: number;
  onExpandPlayer: (item: DatasetItem) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onSaveVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetVideoTrim: (itemId: string) => Promise<void>;
  onApplyVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertVideoOriginal: (itemId: string) => Promise<void>;
  onExtractKeyframes: (item: DatasetItem) => void;
}

export function VideoInspectorSection({
  activeItem,
  imageRevision,
  onExpandPlayer,
  onToggleExclude,
  onSaveVideoTrim,
  onResetVideoTrim,
  onApplyVideoTrim,
  onRevertVideoOriginal,
  onExtractKeyframes,
}: VideoInspectorSectionProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [loopTrim, setLoopTrim] = useState(false);
  const itemTrimKey = `${activeItem.id}:${activeItem.trim_start_sec ?? 0}:${activeItem.trim_end_sec ?? activeItem.duration_sec ?? 0}:${activeItem.duration_sec ?? 0}`;
  const savedRange: VideoTrimRange = {
    start: activeItem.trim_start_sec ?? 0,
    end: activeItem.trim_end_sec ?? activeItem.duration_sec ?? 0,
  };
  const draftRangeRef = useRef<VideoTrimRange>(savedRange);
  const [draftOverride, setDraftOverride] = useState<{
    key: string;
    range: VideoTrimRange;
  } | null>(null);
  const draftRange = draftOverride?.key === itemTrimKey ? draftOverride.range : savedRange;

  useEffect(() => {
    draftRangeRef.current = {
      start: activeItem.trim_start_sec ?? 0,
      end: activeItem.trim_end_sec ?? activeItem.duration_sec ?? 0,
    };
  }, [activeItem.id, activeItem.trim_start_sec, activeItem.trim_end_sec, activeItem.duration_sec]);

  const handleDraftRangeChange = useCallback(
    (start: number, end: number) => {
      const nextRange: VideoTrimRange = { start, end };
      draftRangeRef.current = nextRange;
      setDraftOverride({ key: itemTrimKey, range: nextRange });
    },
    [itemTrimKey],
  );

  const revisionQuery = imageRevision > 0 ? `?v=${imageRevision}` : "";
  const posterSrc = `${resolveApiUrl(activeItem.thumb_url)}${revisionQuery}`;
  const mediaSrc = activeItem.media_url
    ? `${resolveApiUrl(activeItem.media_url)}${revisionQuery}`
    : undefined;

  const displayFrames = activeItem.effective_frame_count ?? activeItem.frame_count;

  return (
    <div className="space-y-4">
      {mediaSrc && (
        <VideoPlayer
          key={mediaSrc}
          videoRef={videoRef}
          src={mediaSrc}
          poster={posterSrc}
          width={activeItem.width}
          height={activeItem.height}
          fps={activeItem.fps}
          frameCount={activeItem.frame_count}
          durationHint={activeItem.duration_sec}
          trimRange={draftRange}
          compact
          videoClassName="max-h-48"
          onTimeUpdate={(el) => {
            if (!loopTrim || el.paused) return;
            const { start, end } = draftRangeRef.current;
            if (end > start && (el.currentTime < start || el.currentTime >= end)) {
              el.currentTime = start;
            }
          }}
        />
      )}

      <div className="space-y-1 text-xs">
        <div className="truncate font-semibold" title={activeItem.filename}>
          {activeItem.filename}
        </div>
        <div className="tabular-nums text-muted-foreground">
          {activeItem.width}×{activeItem.height} ·{" "}
          {formatDurationSec(activeItem.effective_duration_sec ?? activeItem.duration_sec)} ·{" "}
          {formatFps(activeItem.fps)}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-muted-foreground">
          {displayFrames !== null && displayFrames !== undefined && displayFrames > 0 && (
            <span>{displayFrames} frames</span>
          )}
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

      <VideoTrimControls
        key={`${activeItem.id}:${activeItem.trim_start_sec ?? 0}:${activeItem.trim_end_sec ?? activeItem.duration_sec ?? 0}:${activeItem.duration_sec ?? 0}`}
        activeItem={activeItem}
        videoRef={videoRef}
        loopTrim={loopTrim}
        onLoopTrimChange={setLoopTrim}
        onDraftRangeChange={handleDraftRangeChange}
        onSaveTrim={onSaveVideoTrim}
        onResetTrim={onResetVideoTrim}
        onApplyTrim={onApplyVideoTrim}
        onRevertOriginal={onRevertVideoOriginal}
      />

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="col-span-2"
          onClick={() => onExtractKeyframes(activeItem)}
        >
          <Images className="size-3" />
          Extract Keyframes
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => onExpandPlayer(activeItem)}
        >
          <Maximize2 className="size-3" />
          Open Video Editor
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
