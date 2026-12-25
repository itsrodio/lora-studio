export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  if (safe >= 3600) {
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = Math.floor(safe % 60);
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  const tenthsTotal = Math.floor(safe * 10 + 1e-6);
  const mins = Math.floor(tenthsTotal / 600);
  const secs = Math.floor((tenthsTotal % 600) / 10);
  const tenths = tenthsTotal % 10;
  return `${mins}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export interface FrameEstimate {
  current: number;
  total: number;
}

export function estimateFrame(
  currentTime: number,
  fps?: number | null,
  totalFrames?: number | null,
  duration?: number | null,
): FrameEstimate | null {
  const safeTime = Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0;
  const hasFps = typeof fps === "number" && Number.isFinite(fps) && fps > 0;
  const hasTotal =
    typeof totalFrames === "number" && Number.isFinite(totalFrames) && totalFrames >= 1;
  const hasDuration = typeof duration === "number" && Number.isFinite(duration) && duration > 0;

  if (hasFps) {
    const total = hasTotal
      ? Math.max(1, Math.round(totalFrames))
      : hasDuration
        ? Math.max(1, Math.round(duration * fps))
        : null;
    if (!total) return null;
    const current = Math.min(total, Math.max(1, Math.floor(safeTime * fps + 1e-6) + 1));
    return { current, total };
  }

  if (hasTotal && hasDuration) {
    const total = Math.max(1, Math.round(totalFrames));
    const ratio = clampNumber(safeTime / duration, 0, 1);
    const current = Math.min(total, Math.max(1, Math.floor(ratio * (total - 1) + 1e-6) + 1));
    return { current, total };
  }

  return null;
}
