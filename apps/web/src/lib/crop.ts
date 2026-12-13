import type { CropBox } from "@/lib/api";

export type CropOrientation = "portrait" | "landscape";

export interface AspectFamily {
  id: string;
  major: number | null;
  minor: number | null;
}

export const ASPECT_FAMILIES: ReadonlyArray<AspectFamily> = [
  { id: "free", major: null, minor: null },
  { id: "1:1", major: 1, minor: 1 },
  { id: "5:4", major: 5, minor: 4 },
  { id: "4:3", major: 4, minor: 3 },
  { id: "3:2", major: 3, minor: 2 },
  { id: "16:9", major: 16, minor: 9 },
];

export function formatAspectLabel(family: AspectFamily, orientation: CropOrientation): string {
  if (family.major === null || family.minor === null) return "Free";
  if (family.major === family.minor) return `${family.major}:${family.minor}`;
  return orientation === "portrait"
    ? `${family.minor}:${family.major}`
    : `${family.major}:${family.minor}`;
}

export function getAspectRatio(family: AspectFamily, orientation: CropOrientation): number | null {
  if (family.major === null || family.minor === null) return null;
  if (family.major === family.minor) return 1;
  return orientation === "portrait" ? family.minor / family.major : family.major / family.minor;
}

export function parseAspectLabel(
  label: string | null | undefined,
  fallbackOrientation: CropOrientation,
): { family: AspectFamily; orientation: CropOrientation; ratio: number | null } {
  if (!label || label.toLowerCase() === "free") {
    return { family: ASPECT_FAMILIES[0], orientation: fallbackOrientation, ratio: null };
  }
  const parts = label.split(":").map((n) => Number(n.trim()));
  if (
    parts.length === 2 &&
    Number.isFinite(parts[0]) &&
    Number.isFinite(parts[1]) &&
    parts[0] > 0 &&
    parts[1] > 0
  ) {
    const [a, b] = parts;
    const major = Math.max(a, b);
    const minor = Math.min(a, b);
    const orientation: CropOrientation =
      a === b ? fallbackOrientation : a < b ? "portrait" : "landscape";
    const match = ASPECT_FAMILIES.find((f) => f.major === major && f.minor === minor);
    if (match) {
      return { family: match, orientation, ratio: a / b };
    }
    return { family: ASPECT_FAMILIES[0], orientation, ratio: a / b };
  }
  return { family: ASPECT_FAMILIES[0], orientation: fallbackOrientation, ratio: null };
}

export function buildCenteredCrop(
  imgWidth: number,
  imgHeight: number,
  targetRatio: number,
  scale: number,
  label: string,
  minFraction = 0.08,
): CropBox {
  const imgRatio = imgWidth / Math.max(imgHeight, 1);
  let w: number;
  let h: number;
  if (imgRatio > targetRatio) {
    h = scale;
    w = (h * targetRatio) / imgRatio;
  } else {
    w = scale;
    h = (w * imgRatio) / targetRatio;
  }
  w = Math.min(1, Math.max(minFraction, w));
  h = Math.min(1, Math.max(minFraction, h));
  return {
    x: Number(((1 - w) / 2).toFixed(4)),
    y: Number(((1 - h) / 2).toFixed(4)),
    width: Number(w.toFixed(4)),
    height: Number(h.toFixed(4)),
    aspect_label: label,
  };
}
