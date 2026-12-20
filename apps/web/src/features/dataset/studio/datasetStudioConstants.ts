import type { ImageTransformRequest } from "@/lib/api";

export const QUALITY_FILTER_OPTIONS = [
  { value: "all", label: "All photos" },
  { value: "untagged", label: "Untagged" },
  { value: "missing_trigger", label: "Missing trigger" },
  { value: "low_res", label: "Low-res" },
  { value: "blurry", label: "Soft / Blurry" },
  { value: "high_crop_loss", label: "High crop loss" },
  { value: "excluded", label: "Excluded" },
] as const;

export const VIDEO_QUALITY_FILTER_OPTIONS = [
  { value: "all", label: "All clips" },
  { value: "untagged", label: "Untagged" },
  { value: "missing_trigger", label: "Missing trigger" },
  { value: "low_res", label: "Low-res" },
  { value: "too_short", label: "Too short (<1s)" },
  { value: "too_long", label: "Too long (>10s)" },
  { value: "fps_mismatch", label: "FPS mismatch" },
  { value: "trimmed", label: "Trimmed" },
  { value: "excluded", label: "Excluded" },
] as const;

export const SORT_BY_OPTIONS = [
  { value: "default", label: "Default order" },
  { value: "resolution_asc", label: "Lowest resolution" },
  { value: "resolution_desc", label: "Highest resolution" },
  { value: "sharpness_asc", label: "Blurriest first" },
  { value: "sharpness_desc", label: "Sharpest first" },
  { value: "crop_loss_desc", label: "Highest crop loss" },
  { value: "filename", label: "Filename A→Z" },
] as const;

export const VIDEO_SORT_BY_OPTIONS = [
  { value: "default", label: "Default order" },
  { value: "duration_asc", label: "Shortest first" },
  { value: "duration_desc", label: "Longest first" },
  { value: "resolution_asc", label: "Lowest resolution" },
  { value: "resolution_desc", label: "Highest resolution" },
  { value: "filename", label: "Filename A→Z" },
] as const;

export const TRANSFORM_SUCCESS_LABELS: Record<ImageTransformRequest["operation"], string> = {
  rotate_cw: "Rotated 90° clockwise",
  rotate_ccw: "Rotated 90° counter-clockwise",
  flip_horizontal: "Flipped horizontally",
  flip_vertical: "Flipped vertically",
  apply_crop: "Image cropped permanently (original backed up)",
  revert_original: "Reverted to original image",
};
