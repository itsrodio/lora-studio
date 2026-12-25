import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { clampNumber } from "./timecode";

export const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const;

export interface VideoTrimRange {
  start: number;
  end: number;
}

interface UseVideoPlayerOptions {
  src: string;
  externalVideoRef?: RefObject<HTMLVideoElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  fps?: number | null;
  durationHint?: number | null;
  autoPlay?: boolean;
  defaultLoop?: boolean;
  defaultMuted?: boolean;
  disableArrowSeek?: boolean;
  onTimeUpdate?: (video: HTMLVideoElement) => void;
}

function getBufferedEnd(video: HTMLVideoElement): number {
  const { buffered, currentTime } = video;
  for (let i = buffered.length - 1; i >= 0; i -= 1) {
    const start = buffered.start(i);
    const end = buffered.end(i);
    if (currentTime >= start - 0.1 && currentTime <= end + 0.1) {
      return end;
    }
  }
  return buffered.length > 0 ? buffered.end(buffered.length - 1) : 0;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const input = target as HTMLInputElement;
    return input.type !== "range";
  }
  return false;
}

export function useVideoPlayer({
  src,
  externalVideoRef,
  containerRef,
  fps,
  durationHint,
  autoPlay = false,
  defaultLoop = false,
  defaultMuted = false,
  disableArrowSeek = false,
  onTimeUpdate,
}: UseVideoPlayerOptions) {
  const internalVideoRef = useRef<HTMLVideoElement | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  const initialDuration =
    typeof durationHint === "number" && Number.isFinite(durationHint) && durationHint > 0
      ? durationHint
      : 0;

  const [playing, setPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(autoPlay);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [muted, setMuted] = useState(defaultMuted);
  const [volume, setVolumeState] = useState(1);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loop, setLoop] = useState(defaultLoop);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);

  const setVideoElement = useCallback(
    (node: HTMLVideoElement | null) => {
      internalVideoRef.current = node;
      if (externalVideoRef) {
        externalVideoRef.current = node;
      }
    },
    [externalVideoRef],
  );

  // Attempt autoplay when source changes (callers key VideoPlayer by src for full state reset).
  useEffect(() => {
    const video = internalVideoRef.current;
    if (video && autoPlay) {
      video.play().catch(() => {
        // Ignore autoplay rejections cleanly; user can click Play.
      });
    }
  }, [src, autoPlay]);

  // Smooth playhead updates during active playback.
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;

    const tick = () => {
      const video = internalVideoRef.current;
      if (video && !video.paused) {
        onTimeUpdateRef.current?.(video);
        setCurrentTime(video.currentTime);
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [playing]);

  // Sync fullscreen state with document.
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(
        Boolean(containerRef.current && document.fullscreenElement === containerRef.current),
      );
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, [containerRef]);

  const effectiveDuration = duration > 0 ? duration : initialDuration > 0 ? initialDuration : 0;

  const syncDurationAndBuffer = useCallback(
    (video: HTMLVideoElement) => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      } else if (initialDuration > 0) {
        setDuration(initialDuration);
      }
      setBufferedEnd(getBufferedEnd(video));
    },
    [initialDuration],
  );

  const handleLoadedMetadata = useCallback(
    (video: HTMLVideoElement) => {
      setHasError(false);
      syncDurationAndBuffer(video);
      setCurrentTime(video.currentTime);
    },
    [syncDurationAndBuffer],
  );

  const handleDurationChange = useCallback(
    (video: HTMLVideoElement) => {
      syncDurationAndBuffer(video);
    },
    [syncDurationAndBuffer],
  );

  const handleProgress = useCallback((video: HTMLVideoElement) => {
    setBufferedEnd(getBufferedEnd(video));
  }, []);

  const handleTimeUpdate = useCallback((video: HTMLVideoElement) => {
    onTimeUpdateRef.current?.(video);
    setCurrentTime(video.currentTime);
  }, []);

  const handleSeeked = useCallback((video: HTMLVideoElement) => {
    setCurrentTime(video.currentTime);
  }, []);

  const handlePlay = useCallback(() => {
    setPlaying(true);
    setHasStarted(true);
    setHasError(false);
  }, []);

  const handlePause = useCallback(() => {
    setPlaying(false);
    setBuffering(false);
  }, []);

  const handleEnded = useCallback(() => {
    setPlaying(false);
    setBuffering(false);
  }, []);

  const handleWaiting = useCallback(() => {
    setBuffering(true);
  }, []);

  const handleCanPlay = useCallback(() => {
    setBuffering(false);
  }, []);

  const handleVolumeChange = useCallback((video: HTMLVideoElement) => {
    setMuted(video.muted);
    setVolumeState(video.volume);
  }, []);

  const handleRateChange = useCallback((video: HTMLVideoElement) => {
    setPlaybackRate(video.playbackRate);
  }, []);

  const handleError = useCallback(() => {
    setHasError(true);
    setPlaying(false);
    setBuffering(false);
  }, []);

  const togglePlay = useCallback(() => {
    const video = internalVideoRef.current;
    if (!video || hasError) return;
    if (video.paused || video.ended) {
      if (video.ended) {
        video.currentTime = 0;
        setCurrentTime(0);
      }
      video.play().catch(() => {
        // Ignore AbortError / NotAllowedError.
      });
    } else {
      video.pause();
    }
  }, [hasError]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const video = internalVideoRef.current;
      if (!video) return;
      const maxDuration =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : effectiveDuration;
      const clamped = maxDuration > 0 ? clampNumber(timeSec, 0, maxDuration) : Math.max(0, timeSec);
      try {
        video.currentTime = clamped;
      } catch {
        // Ignore if metadata is not loaded yet.
      }
      setCurrentTime(clamped);
      setHasStarted(true);
    },
    [effectiveDuration],
  );

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      const video = internalVideoRef.current;
      if (!video) return;
      if (!video.paused) {
        video.pause();
      }
      const step = typeof fps === "number" && Number.isFinite(fps) && fps > 0 ? 1 / fps : 1 / 30;
      seekTo(video.currentTime + deltaFrames * step);
    },
    [fps, seekTo],
  );

  const toggleMute = useCallback(() => {
    const video = internalVideoRef.current;
    if (!video) return;
    if (video.muted && video.volume === 0) {
      video.volume = 0.8;
      video.muted = false;
    } else {
      video.muted = !video.muted;
    }
  }, []);

  const setVolume = useCallback((next: number) => {
    const video = internalVideoRef.current;
    if (!video) return;
    const clamped = clampNumber(next, 0, 1);
    video.volume = clamped;
    video.muted = clamped === 0;
  }, []);

  const cyclePlaybackRate = useCallback(() => {
    const video = internalVideoRef.current;
    if (!video) return;
    const currentIndex = PLAYBACK_RATES.indexOf(playbackRate as (typeof PLAYBACK_RATES)[number]);
    const nextRate = PLAYBACK_RATES[(currentIndex + 1) % PLAYBACK_RATES.length] ?? 1;
    video.playbackRate = nextRate;
    setPlaybackRate(nextRate);
  }, [playbackRate]);

  const toggleLoop = useCallback(() => {
    const video = internalVideoRef.current;
    const next = !loop;
    setLoop(next);
    if (video) {
      video.loop = next;
    }
  }, [loop]);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    if (document.fullscreenElement === container) {
      document.exitFullscreen?.().catch(() => {
        // Ignore fullscreen exit errors.
      });
    } else {
      container.requestFullscreen?.().catch(() => {
        // Ignore fullscreen request errors.
      });
    }
  }, [containerRef]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Escape") return;
      if (isTypingTarget(e.target)) return;

      const target = e.target instanceof HTMLElement ? e.target : null;
      const isButton = target?.tagName === "BUTTON";
      const isRange = target instanceof HTMLInputElement && target.type === "range";

      const key = e.key.toLowerCase();
      if (key === ",") {
        e.preventDefault();
        stepFrame(-1);
      } else if (key === ".") {
        e.preventDefault();
        stepFrame(1);
      } else if (key === "k") {
        e.preventDefault();
        togglePlay();
      } else if (key === "m") {
        e.preventDefault();
        toggleMute();
      } else if (key === "l") {
        e.preventDefault();
        toggleLoop();
      } else if (key === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === " " && !isButton) {
        e.preventDefault();
        togglePlay();
      } else if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        !isRange &&
        !disableArrowSeek
      ) {
        e.preventDefault();
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (playing) {
          seekTo((internalVideoRef.current?.currentTime ?? currentTime) + dir);
        } else {
          stepFrame(dir);
        }
      }
    },
    [
      currentTime,
      disableArrowSeek,
      playing,
      seekTo,
      stepFrame,
      toggleFullscreen,
      toggleLoop,
      toggleMute,
      togglePlay,
    ],
  );

  return {
    setVideoElement,
    playing,
    hasStarted,
    currentTime,
    duration: effectiveDuration,
    bufferedEnd,
    muted,
    volume,
    playbackRate,
    loop,
    isFullscreen,
    buffering,
    hasError,
    togglePlay,
    seekTo,
    stepFrame,
    toggleMute,
    setVolume,
    cyclePlaybackRate,
    toggleLoop,
    toggleFullscreen,
    handleKeyDown,
    videoEvents: {
      handleLoadedMetadata,
      handleDurationChange,
      handleProgress,
      handleTimeUpdate,
      handleSeeked,
      handlePlay,
      handlePause,
      handleEnded,
      handleWaiting,
      handleCanPlay,
      handleVolumeChange,
      handleRateChange,
      handleError,
    },
  };
}
