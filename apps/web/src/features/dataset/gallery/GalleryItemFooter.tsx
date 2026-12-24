import type { GalleryDisplayMode } from "./galleryTypes";

interface GalleryItemFooterProps {
  filename: string;
  caption: string;
  displayMode: GalleryDisplayMode;
  isSelected: boolean;
  isActive: boolean;
  isExcluded: boolean;
}

export function GalleryItemFooter({
  filename,
  caption,
  displayMode,
  isSelected,
  isActive,
  isExcluded,
}: GalleryItemFooterProps) {
  if (displayMode === "media") return null;

  return (
    <div className="px-0.5 pt-1.5 select-none">
      <div
        className={`truncate text-[12px] leading-tight font-medium ${
          isExcluded
            ? "text-muted-foreground/60 line-through"
            : isActive || isSelected
              ? "text-foreground"
              : "text-foreground/85"
        }`}
        title={filename}
      >
        {filename}
      </div>
      {displayMode === "caption" && (
        <p
          className={`mt-0.5 truncate text-[11px] leading-snug ${
            caption ? "text-muted-foreground/85" : "text-muted-foreground/45 italic"
          }`}
          title={caption || undefined}
        >
          {caption || "No caption yet"}
        </p>
      )}
    </div>
  );
}
