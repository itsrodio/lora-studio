export type GalleryDisplayMode = "caption" | "filename" | "media";

export type GalleryAspectMode = "square" | "fit";

export const GALLERY_DISPLAY_MODES: readonly GalleryDisplayMode[] = [
  "media",
  "filename",
  "caption",
];

export const GALLERY_ASPECT_MODES: readonly GalleryAspectMode[] = ["square", "fit"];

export const GALLERY_TILE_SIZE_BOUNDS = {
  image: { min: 130, max: 320, default: 205, step: 15 },
  video: { min: 190, max: 380, default: 260, step: 15 },
} as const;

export function getGalleryFooterHeight(displayMode: GalleryDisplayMode): number {
  if (displayMode === "media") return 0;
  if (displayMode === "filename") return 24;
  return 42;
}
