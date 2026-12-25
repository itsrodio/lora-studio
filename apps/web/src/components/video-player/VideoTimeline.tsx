import { type PointerEvent, useState } from "react";
import { cn } from "cn";
import { clampNumber, estimateFrame, formatTimecode } from "./timecode";
import type { VideoTrimRange } from "./useVideoPlayer";

interface VideoTimelineProps {
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  fps?: number | null;
  frameCount?: number | null;
  trimRange?: VideoTrimRange | null;
  disabled?: boolean;
  onSeek: (timeSec: number) => void;
}

export function VideoTimeline({
  currentTime,
  duration,
  bufferedEnd,
  fps,
  frameCount,
  trimRange,
  disabled = false,
  onSeek,
}: VideoTimelineProps) {
  const [hoverPercent, setHoverPercent] = useState<number | null>(null);

  const safeDuration = duration > 0 ? duration : 0;
  const progressPct =
    safeDuration > 0 ? clampNumber((currentTime / safeDuration) * 100, 0, 100) : 0;
  const bufferedPct =
    safeDuration > 0 ? clampNumber((bufferedEnd / safeDuration) * 100, 0, 100) : 0;

  const hasTrimOverlay = Boolean(
    trimRange &&
    safeDuration > 0 &&
    (trimRange.start > 0.01 || trimRange.end < safeDuration - 0.01) &&
    trimRange.end > trimRange.start,
  );
  const trimStartPct =
    hasTrimOverlay && trimRange ? clampNumber((trimRange.start / safeDuration) * 100, 0, 100) : 0;
  const trimWidthPct =
    hasTrimOverlay && trimRange
      ? clampNumber(((trimRange.end - trimRange.start) / safeDuration) * 100, 0, 100 - trimStartPct)
      : 0;

  const sliderStep =
    typeof fps === "number" && Number.isFinite(fps) && fps > 0
      ? Math.max(0.001, Math.min(0.05, Number((1 / fps).toFixed(4))))
      : 0.01;

  const currentFrame = estimateFrame(currentTime, fps, frameCount, safeDuration);
  const valueText = currentFrame
    ? `${formatTimecode(currentTime)} of ${formatTimecode(safeDuration)}, frame ${currentFrame.current} of ${currentFrame.total}`
    : `${formatTimecode(currentTime)} of ${formatTimecode(safeDuration)}`;

  const hoverTime =
    hoverPercent !== null && safeDuration > 0 ? (hoverPercent / 100) * safeDuration : null;
  const hoverFrame =
    hoverTime !== null ? estimateFrame(hoverTime, fps, frameCount, safeDuration) : null;

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (safeDuration <= 0 || disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clampNumber(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
    setHoverPercent(pct);
  };

  const handlePointerLeave = () => {
    setHoverPercent(null);
  };

  return (
    <div
      className="group/timeline relative flex h-5 w-full touch-pan-y items-center select-none"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {hoverPercent !== null && hoverTime !== null && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-6 z-20 -translate-x-1/2 rounded border border-border/80 bg-popover/95 px-1.5 py-0.5 text-[10px] leading-none whitespace-nowrap text-popover-foreground tabular-nums shadow-sm"
          style={{ left: `${clampNumber(hoverPercent, 6, 94)}%` }}
        >
          {formatTimecode(hoverTime)}
          {hoverFrame ? ` · f${hoverFrame.current}` : ""}
        </div>
      )}

      <input
        type="range"
        min={0}
        max={safeDuration > 0 ? safeDuration : 1}
        step={sliderStep}
        value={clampNumber(currentTime, 0, safeDuration > 0 ? safeDuration : 1)}
        disabled={disabled || safeDuration <= 0}
        aria-label="Seek video timeline"
        aria-valuetext={valueText}
        onChange={(e) => onSeek(Number(e.target.value))}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
      />

      {/* Track wrapper receives visible keyboard focus outline when the native range input is focused */}
      <div className="relative flex w-full items-center rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-muted-foreground/25 transition-[height] group-hover/timeline:h-1.5">
          {bufferedPct > 0 && (
            <div
              className="absolute inset-y-0 left-0 bg-muted-foreground/25"
              style={{ width: `${bufferedPct}%` }}
            />
          )}

          {hasTrimOverlay && (
            <div
              className="absolute inset-y-0 border-x border-violet-400 bg-violet-500/35"
              style={{ left: `${trimStartPct}%`, width: `${trimWidthPct}%` }}
            />
          )}

          <div
            className="absolute inset-y-0 left-0 bg-foreground/90"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground shadow-sm ring-1 ring-background/80 transition-transform",
            "scale-90 group-hover/timeline:scale-110 peer-focus-visible:scale-110",
            (disabled || safeDuration <= 0) && "opacity-40",
          )}
          style={{ left: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}
