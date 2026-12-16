import type { CropBox } from "@/lib/api";
import { type CropOrientation, parseAspectLabel } from "@/lib/crop";

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export type CropDragState =
  | {
      mode: "move";
      startX: number;
      startY: number;
      orig: CropBox;
    }
  | {
      mode: "resize";
      handle: ResizeHandle;
      startX: number;
      startY: number;
      orig: CropBox;
    };

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function round4(val: number): number {
  return Number(val.toFixed(4));
}

/**
 * Compute fitted display dimensions inside the stage container while preserving image aspect ratio.
 */
export function computeFittedStageSize(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
): { width: number; height: number } | null {
  if (stageWidth === 0 || stageHeight === 0) return null;
  const pad = 32;
  const availW = Math.max(120, stageWidth - pad);
  const availH = Math.max(120, stageHeight - pad);
  const scale = Math.min(availW / Math.max(imageWidth, 1), availH / Math.max(imageHeight, 1));
  return {
    width: Math.max(48, Math.floor(imageWidth * scale)),
    height: Math.max(48, Math.floor(imageHeight * scale)),
  };
}

/**
 * Translate a crop box within normalized [0, 1] stage bounds.
 */
export function computeMovedCrop(orig: CropBox, dx: number, dy: number): CropBox {
  const nx = clamp(orig.x + dx, 0, 1 - orig.width);
  const ny = clamp(orig.y + dy, 0, 1 - orig.height);
  return {
    ...orig,
    x: round4(nx),
    y: round4(ny),
  };
}

/**
 * Resize a crop box for a pointer delta, honoring either free bounds or a locked aspect ratio.
 */
export function computeResizedCrop(params: {
  orig: CropBox;
  handle: ResizeHandle;
  dx: number;
  dy: number;
  cropOrientation: CropOrientation;
  imageWidth: number;
  imageHeight: number;
}): CropBox {
  const { orig, handle, dx, dy, cropOrientation, imageWidth, imageHeight } = params;
  const minSize = 0.08;
  const lockedRatio = parseAspectLabel(orig.aspect_label, cropOrientation).ratio;
  const imgRatio = imageWidth / Math.max(imageHeight, 1);

  const origLeft = orig.x;
  const origTop = orig.y;
  const origRight = orig.x + orig.width;
  const origBottom = orig.y + orig.height;

  if (lockedRatio === null) {
    let left = origLeft;
    let top = origTop;
    let right = origRight;
    let bottom = origBottom;

    if (handle.includes("w")) left = clamp(left + dx, 0, right - minSize);
    if (handle.includes("e")) right = clamp(right + dx, left + minSize, 1);
    if (handle.includes("n")) top = clamp(top + dy, 0, bottom - minSize);
    if (handle.includes("s")) bottom = clamp(bottom + dy, top + minSize, 1);

    const w = Math.max(minSize, right - left);
    const h = Math.max(minSize, bottom - top);
    return {
      x: round4(left),
      y: round4(top),
      width: round4(w),
      height: round4(h),
      aspect_label: "Free",
    };
  }

  // Locked aspect ratio: w / h = normRatio
  const normRatio = lockedRatio / imgRatio;
  const minW = Math.max(minSize, minSize * normRatio);
  const minH = minW / normRatio;

  const isCorner = handle.length === 2;
  let x = origLeft;
  let y = origTop;
  let w = orig.width;
  let h = orig.height;

  if (isCorner) {
    const anchorX = handle.includes("w") ? origRight : origLeft;
    const anchorY = handle.includes("n") ? origBottom : origTop;
    const maxW = handle.includes("w") ? anchorX : 1 - anchorX;
    const maxH = handle.includes("n") ? anchorY : 1 - anchorY;
    const boundW = Math.min(maxW, maxH * normRatio);

    const rawW = handle.includes("w") ? anchorX - (origLeft + dx) : origRight + dx - anchorX;
    const rawH = handle.includes("n") ? anchorY - (origTop + dy) : origBottom + dy - anchorY;

    const relW = Math.abs(rawW - orig.width) / Math.max(orig.width, 0.01);
    const relH = Math.abs(rawH - orig.height) / Math.max(orig.height, 0.01);

    const targetW = relW >= relH ? rawW : rawH * normRatio;
    w = clamp(targetW, Math.min(minW, boundW), boundW);
    h = w / normRatio;
    x = handle.includes("w") ? anchorX - w : anchorX;
    y = handle.includes("n") ? anchorY - h : anchorY;
  } else if (handle === "n" || handle === "s") {
    const anchorY = handle === "n" ? origBottom : origTop;
    const cx = (origLeft + origRight) / 2;
    const maxH = handle === "n" ? anchorY : 1 - anchorY;
    const maxWFromCenter = 2 * Math.min(cx, 1 - cx);
    const boundH = Math.min(maxH, Math.max(maxWFromCenter, 1) / normRatio);
    const rawH = handle === "n" ? anchorY - (origTop + dy) : origBottom + dy - anchorY;
    h = clamp(rawH, Math.min(minH, boundH), Math.min(maxH, 1 / normRatio));
    w = h * normRatio;
    x = clamp(cx - w / 2, 0, 1 - w);
    y = handle === "n" ? anchorY - h : anchorY;
  } else {
    const anchorX = handle === "w" ? origRight : origLeft;
    const cy = (origTop + origBottom) / 2;
    const maxW = handle === "w" ? anchorX : 1 - anchorX;
    const rawW = handle === "w" ? anchorX - (origLeft + dx) : origRight + dx - anchorX;
    w = clamp(rawW, Math.min(minW, maxW), Math.min(maxW, normRatio));
    h = w / normRatio;
    x = handle === "w" ? anchorX - w : anchorX;
    y = clamp(cy - h / 2, 0, 1 - h);
  }

  return {
    x: round4(clamp(x, 0, 1 - w)),
    y: round4(clamp(y, 0, 1 - h)),
    width: round4(clamp(w, minSize, 1)),
    height: round4(clamp(h, minSize, 1)),
    aspect_label: orig.aspect_label ?? "Free",
  };
}
