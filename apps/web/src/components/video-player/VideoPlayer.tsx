import { cn } from "cn";
import {
  AlertCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  StepBack,
  StepForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type RefObject, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { estimateFrame, formatTimecode } from "./timecode";
import { useVideoPlayer, type VideoTrimRange } from "./useVideoPlayer";
import { VideoTimeline } from "./VideoTimeline";

export interface VideoPlayerProps {
  src: string;
  poster?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  frameCount?: number | null;
  durationHint?: number | null;
  trimRange?: VideoTrimRange | null;
  autoPlay?: boolean;
  defaultLoop?: boolean;
  defaultMuted?: boolean;
  disableArrowSeek?: boolean;
  preload?: "none" | "metadata" | "auto";
  compact?: boolean;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onTimeUpdate?: (video: HTMLVideoElement) => void;
  className?: string;
  videoClassName?: string;
}

export function VideoPlayer({
  src,
  poster,
  width,
  height,
  fps,
  frameCount,
  durationHint,
  trimRange,
  autoPlay = false,
  defaultLoop = false,
  defaultMuted = false,
  disableArrowSeek = false,
  preload = "metadata",
  compact = false,
  videoRef,
  onTimeUpdate,
  className,
  videoClassName,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const player = useVideoPlayer({
    src,
    externalVideoRef: videoRef,
    containerRef,
    fps,
    durationHint,
    autoPlay,
    defaultLoop,
    defaultMuted,
    disableArrowSeek,
    onTimeUpdate,
  });

  const frame = estimateFrame(player.currentTime, fps, frameCount, player.duration);
  const effectiveVolume = player.muted ? 0 : player.volume;
  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  return (
    <div
      ref={containerRef}
      onKeyDown={player.handleKeyDown}
      className={cn(
        "overflow-hidden rounded-lg border border-border/80 bg-black",
        player.isFullscreen && "flex h-screen w-screen flex-col rounded-none border-0",
        className,
      )}
    >
      <div
        className={cn(
          "relative flex items-center justify-center bg-black",
          player.isFullscreen && "min-h-0 flex-1",
        )}
      >
        <video
          ref={player.setVideoElement}
          src={src}
          poster={poster}
          preload={preload}
          playsInline
          autoPlay={autoPlay}
          muted={player.muted}
          loop={player.loop}
          width={width ?? undefined}
          height={height ?? undefined}
          onClick={player.togglePlay}
          onDoubleClick={!compact ? player.toggleFullscreen : undefined}
          onLoadedMetadata={(e) => player.videoEvents.handleLoadedMetadata(e.currentTarget)}
          onDurationChange={(e) => player.videoEvents.handleDurationChange(e.currentTarget)}
          onProgress={(e) => player.videoEvents.handleProgress(e.currentTarget)}
          onTimeUpdate={(e) => player.videoEvents.handleTimeUpdate(e.currentTarget)}
          onSeeked={(e) => player.videoEvents.handleSeeked(e.currentTarget)}
          onPlay={player.videoEvents.handlePlay}
          onPause={player.videoEvents.handlePause}
          onEnded={player.videoEvents.handleEnded}
          onWaiting={player.videoEvents.handleWaiting}
          onPlaying={player.videoEvents.handleCanPlay}
          onCanPlay={player.videoEvents.handleCanPlay}
          onVolumeChange={(e) => player.videoEvents.handleVolumeChange(e.currentTarget)}
          onRateChange={(e) => player.videoEvents.handleRateChange(e.currentTarget)}
          onError={player.videoEvents.handleError}
          className={cn(
            "w-full cursor-pointer object-contain",
            player.isFullscreen ? "h-full max-h-none" : videoClassName,
          )}
        />

        {!player.hasStarted && !player.playing && !player.hasError && (
          <button
            type="button"
            aria-label="Play video"
            onClick={player.togglePlay}
            className="absolute flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition hover:scale-105 hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <Play className="size-4 translate-x-0.5 fill-current" aria-hidden="true" />
          </button>
        )}

        {player.buffering && player.playing && !player.hasError && (
          <div className="pointer-events-none absolute flex items-center justify-center rounded-full bg-black/45 p-2 text-white backdrop-blur-sm">
            <Spinner className="size-5" />
          </div>
        )}

        {player.hasError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/80 px-4 text-center text-xs text-white/85">
            <AlertCircle className="size-5 text-destructive" aria-hidden="true" />
            <span>Unable to load video clip</span>
          </div>
        )}
      </div>

      {/* Docked studio transport bar below the video stage */}
      <div
        className={cn(
          "border-t border-border/70 bg-card/95 select-none",
          compact ? "px-2 pt-1 pb-1.5" : "px-3 pt-1.5 pb-2",
        )}
      >
        <VideoTimeline
          currentTime={player.currentTime}
          duration={player.duration}
          bufferedEnd={player.bufferedEnd}
          fps={fps}
          frameCount={frameCount}
          trimRange={trimRange}
          disabled={player.hasError}
          onSeek={player.seekTo}
        />

        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex min-w-0 items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={player.hasError}
              onClick={player.togglePlay}
              aria-label={player.playing ? "Pause" : "Play"}
              title={player.playing ? "Pause (K)" : "Play (K)"}
            >
              {player.playing ? (
                <Pause className="size-3.5" aria-hidden="true" />
              ) : (
                <Play className="size-3.5" aria-hidden="true" />
              )}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={player.hasError || player.duration <= 0}
              onClick={() => player.stepFrame(-1)}
              aria-label="Previous frame"
              title="Previous frame (,)"
            >
              <StepBack className="size-3" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={player.hasError || player.duration <= 0}
              onClick={() => player.stepFrame(1)}
              aria-label="Next frame"
              title="Next frame (.)"
            >
              <StepForward className="size-3" aria-hidden="true" />
            </Button>

            <div
              className={cn(
                "ml-1 flex items-baseline gap-1 truncate tabular-nums text-muted-foreground",
                compact ? "text-[10px]" : "text-[11px]",
              )}
            >
              <span className="font-medium text-foreground">
                {formatTimecode(player.currentTime)}
              </span>
              <span aria-hidden="true">/</span>
              <span>{formatTimecode(player.duration)}</span>
              {!compact && frame && (
                <span className="hidden text-[10px] text-muted-foreground/80 sm:inline">
                  · f {frame.current}/{frame.total}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {compact ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={player.toggleMute}
                aria-label={player.muted ? "Unmute" : "Mute"}
                title={player.muted ? "Unmute (M)" : "Mute (M)"}
              >
                <VolumeIcon className="size-3.5" aria-hidden="true" />
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant={player.playbackRate !== 1 ? "secondary" : "ghost"}
                  size="xs"
                  className="h-6 px-1.5 text-[10px] tabular-nums"
                  onClick={player.cyclePlaybackRate}
                  aria-label={`Playback speed ${player.playbackRate}x`}
                  title="Cycle playback speed"
                >
                  {player.playbackRate}×
                </Button>

                <Button
                  type="button"
                  variant={player.loop ? "secondary" : "ghost"}
                  size="icon-xs"
                  aria-pressed={player.loop}
                  aria-label="Toggle loop"
                  title="Loop (L)"
                  onClick={player.toggleLoop}
                >
                  <Repeat className="size-3" aria-hidden="true" />
                </Button>

                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={player.toggleMute}
                    aria-label={player.muted ? "Unmute" : "Mute"}
                    title={player.muted ? "Unmute (M)" : "Mute (M)"}
                  >
                    <VolumeIcon className="size-3.5" aria-hidden="true" />
                  </Button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={effectiveVolume}
                    aria-label="Volume"
                    onChange={(e) => player.setVolume(Number(e.target.value))}
                    className="hidden h-1 w-14 cursor-pointer accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:block"
                  />
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={player.toggleFullscreen}
                  aria-label={player.isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  title={player.isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
                >
                  {player.isFullscreen ? (
                    <Minimize className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Maximize className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
