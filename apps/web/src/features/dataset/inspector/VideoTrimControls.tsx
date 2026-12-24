import { cn } from "cn";
import { Repeat, RotateCcw, Scissors } from "lucide-react";
import { type RefObject, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import type { DatasetItem } from "@/lib/api";
import { formatDurationSec } from "@/lib/format";

const MIN_TRIM_SEC = 0.1;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

interface VideoTrimControlsProps {
  activeItem: DatasetItem;
  videoRef: RefObject<HTMLVideoElement | null>;
  loopTrim: boolean;
  onLoopTrimChange: (loop: boolean) => void;
  onDraftRangeChange: (start: number, end: number) => void;
  onSaveTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetTrim: (itemId: string) => Promise<void>;
  onApplyTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertOriginal: (itemId: string) => Promise<void>;
}

export function VideoTrimControls({
  activeItem,
  videoRef,
  loopTrim,
  onLoopTrimChange,
  onDraftRangeChange,
  onSaveTrim,
  onResetTrim,
  onApplyTrim,
  onRevertOriginal,
}: VideoTrimControlsProps) {
  const duration = Math.max(0, activeItem.duration_sec ?? 0);
  const savedStart = clamp(activeItem.trim_start_sec ?? 0, 0, duration);
  const savedEnd = clamp(
    activeItem.trim_end_sec !== null && activeItem.trim_end_sec !== undefined
      ? activeItem.trim_end_sec
      : duration,
    Math.min(duration, savedStart + MIN_TRIM_SEC),
    duration,
  );

  const [draftStart, setDraftStart] = useState(savedStart);
  const [draftEnd, setDraftEnd] = useState(savedEnd);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);
  const [reverting, setReverting] = useState(false);

  if (duration < MIN_TRIM_SEC) {
    return null;
  }

  const isDirty = Math.abs(draftStart - savedStart) > 0.02 || Math.abs(draftEnd - savedEnd) > 0.02;
  const draftDuration = Math.max(0, draftEnd - draftStart);
  const isDraftTrimmed = draftStart > 0.05 || draftEnd < duration - 0.05;
  const estFrames =
    activeItem.fps && activeItem.fps > 0
      ? Math.max(1, Math.round(draftDuration * activeItem.fps))
      : activeItem.frame_count && duration > 0
        ? Math.max(1, Math.round(activeItem.frame_count * (draftDuration / duration)))
        : null;

  const seekVideo = (timeSec: number) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(timeSec)) return;
    try {
      el.currentTime = clamp(timeSec, 0, duration);
    } catch {
      // ignore if metadata not yet loaded
    }
  };

  const handleSliderChange = (next: number | readonly number[]) => {
    if (!Array.isArray(next) || next.length < 2) return;
    const rawStart = Number(next[0]);
    const rawEnd = Number(next[1]);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return;

    let s = clamp(rawStart, 0, Math.max(0, duration - MIN_TRIM_SEC));
    let e = clamp(rawEnd, Math.min(duration, s + MIN_TRIM_SEC), duration);
    if (e - s < MIN_TRIM_SEC) {
      if (Math.abs(rawStart - draftStart) > Math.abs(rawEnd - draftEnd)) {
        s = Math.max(0, e - MIN_TRIM_SEC);
      } else {
        e = Math.min(duration, s + MIN_TRIM_SEC);
      }
    }

    const startMoved = Math.abs(s - draftStart) > 0.01;
    const endMoved = Math.abs(e - draftEnd) > 0.01;
    s = round3(s);
    e = round3(e);
    setDraftStart(s);
    setDraftEnd(e);
    setConfirmApply(false);
    onDraftRangeChange(s, e);
    if (startMoved) seekVideo(s);
    else if (endMoved) seekVideo(e);
  };

  const handleSetIn = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextStart = round3(clamp(el.currentTime, 0, Math.max(0, draftEnd - MIN_TRIM_SEC)));
    setDraftStart(nextStart);
    setConfirmApply(false);
    onDraftRangeChange(nextStart, draftEnd);
  };

  const handleSetOut = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextEnd = round3(
      clamp(el.currentTime, Math.min(duration, draftStart + MIN_TRIM_SEC), duration),
    );
    setDraftEnd(nextEnd);
    setConfirmApply(false);
    onDraftRangeChange(draftStart, nextEnd);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveTrim(activeItem.id, draftStart, draftEnd);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (activeItem.is_trimmed) {
      setSaving(true);
      try {
        await onResetTrim(activeItem.id);
      } finally {
        setSaving(false);
      }
    } else {
      setDraftStart(0);
      setDraftEnd(duration);
      setConfirmApply(false);
      onDraftRangeChange(0, duration);
    }
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      await onApplyTrim(activeItem.id, draftStart, draftEnd);
      setConfirmApply(false);
    } finally {
      setApplying(false);
    }
  };

  const handleRevert = async () => {
    setReverting(true);
    try {
      await onRevertOriginal(activeItem.id);
    } finally {
      setReverting(false);
    }
  };

  const busy = saving || applying || reverting;

  return (
    <div className="space-y-2.5 rounded-lg border border-border/70 bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <Scissors
            className={cn("size-3.5", getModalityTheme("video").iconClass)}
            aria-hidden="true"
          />
          <span>Trim Range</span>
        </div>
        <Button
          type="button"
          size="xs"
          variant={loopTrim ? "secondary" : "ghost"}
          className="h-6 px-1.5 text-[10px]"
          aria-pressed={loopTrim}
          onClick={() => onLoopTrimChange(!loopTrim)}
        >
          <Repeat className="size-2.5" />
          Loop
        </Button>
      </div>

      <div className="px-0.5 py-1">
        <Slider
          min={0}
          max={duration}
          step={0.05}
          value={[draftStart, draftEnd]}
          disabled={busy}
          aria-label="Clip trim range"
          onValueChange={handleSliderChange}
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
        <span>In {formatDurationSec(draftStart)}</span>
        <span className="font-medium text-foreground">
          {formatDurationSec(draftDuration)}
          {estFrames !== null ? ` · ~${estFrames}f` : ""}
        </span>
        <span>Out {formatDurationSec(draftEnd)}</span>
      </div>

      {isDraftTrimmed &&
        activeItem.frame_count !== null &&
        activeItem.frame_count !== undefined &&
        activeItem.frame_count > 0 && (
          <div className="text-[10px] tabular-nums text-muted-foreground">
            Original: {formatDurationSec(duration)} · {activeItem.frame_count}f
          </div>
        )}

      <div className="grid grid-cols-2 gap-1.5">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={handleSetIn}>
          Set In at Playhead
        </Button>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={handleSetOut}>
          Set Out at Playhead
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={busy || !isDirty}
          onClick={() => void handleSave()}
        >
          {saving ? <Spinner className="size-3" /> : null}
          Save Trim
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || (!isDirty && !activeItem.is_trimmed)}
          onClick={() => void handleReset()}
        >
          Reset
        </Button>
      </div>

      {isDraftTrimmed && !confirmApply && (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="w-full"
          disabled={busy}
          onClick={() => setConfirmApply(true)}
        >
          <Scissors className="size-3" />
          Apply Trim Permanently
        </Button>
      )}

      {confirmApply && (
        <div className="space-y-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 p-2 text-[11px]">
          <p className="text-amber-700 dark:text-amber-300">
            Re-encode clip to {formatDurationSec(draftDuration)}? Your original clip is backed up
            and can be reverted.
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={applying}
              onClick={() => setConfirmApply(false)}
            >
              Cancel
            </Button>
            <Button type="button" size="xs" disabled={applying} onClick={() => void handleApply()}>
              {applying ? <Spinner className="size-3" /> : null}
              Confirm Apply
            </Button>
          </div>
        </div>
      )}

      {activeItem.has_original_backup && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="w-full text-muted-foreground"
          disabled={busy}
          onClick={() => void handleRevert()}
        >
          {reverting ? <Spinner className="size-3" /> : <RotateCcw className="size-3" />}
          Revert to Original Clip
        </Button>
      )}
    </div>
  );
}
