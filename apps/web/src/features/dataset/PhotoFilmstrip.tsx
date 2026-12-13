import { useEffect, useRef } from "react";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";

interface PhotoFilmstripProps {
  items: DatasetItem[];
  activeItemId: string;
  imageRevisions?: Record<string, number>;
  onSelectPhoto: (itemId: string) => void;
}

export function PhotoFilmstrip({
  items,
  activeItemId,
  imageRevisions,
  onSelectPhoto,
}: PhotoFilmstripProps) {
  const activeThumbRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: "smooth",
    });
  }, [activeItemId]);

  if (items.length <= 1) return null;

  return (
    <div
      aria-label="Dataset filmstrip"
      className="flex h-16 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-border/70 bg-background/80 px-3 py-1.5 [scroll-snap-type:x_proximity]"
    >
      {items.map((entry) => {
        const isCurrent = entry.id === activeItemId;
        const rev = imageRevisions?.[entry.id] ?? 0;
        const src = `${resolveApiUrl(entry.thumb_url)}${rev > 0 ? `?v=${rev}` : ""}`;
        return (
          <button
            key={entry.id}
            ref={isCurrent ? activeThumbRef : undefined}
            type="button"
            aria-label={`Open ${entry.filename}`}
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => onSelectPhoto(entry.id)}
            className={`relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-md bg-muted transition-[box-shadow,opacity,transform] duration-150 outline-none [scroll-snap-align:center] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
              isCurrent
                ? "ring-2 ring-primary opacity-100"
                : "ring-1 ring-border/70 opacity-65 hover:opacity-100 hover:ring-foreground/40"
            } ${entry.status === "excluded" ? "grayscale" : ""}`}
          >
            <img
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="block size-full object-cover"
            />
            {entry.crop && (
              <span
                aria-hidden="true"
                className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-primary shadow"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
