import { useEffect, useMemo, useRef, useState } from "react";
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
} from "@/components/ui/carousel";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { formatDurationSec } from "@/lib/format";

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
  const [api, setApi] = useState<CarouselApi>();
  const hasInitializedRef = useRef(false);

  const [prevActiveItemId, setPrevActiveItemId] = useState(activeItemId);
  const [hasChangedPhoto, setHasChangedPhoto] = useState(false);
  if (activeItemId !== prevActiveItemId) {
    setPrevActiveItemId(activeItemId);
    setHasChangedPhoto(true);
  }

  const carouselOpts = useMemo(
    () => ({
      align: "center" as const,
      containScroll: false as const,
      dragFree: true,
      duration: 22,
    }),
    [],
  );

  const activeIndex = useMemo(
    () => items.findIndex((entry) => entry.id === activeItemId),
    [items, activeItemId],
  );
  const activeIndexRef = useRef(activeIndex);
  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  const activeItem = activeIndex >= 0 ? items[activeIndex] : null;

  useEffect(() => {
    if (!api || activeIndex < 0) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    api.scrollTo(activeIndex, !hasInitializedRef.current || prefersReducedMotion);
    hasInitializedRef.current = true;
  }, [api, activeIndex]);

  useEffect(() => {
    if (!api) return;
    const onReInit = () => {
      if (activeIndexRef.current >= 0) {
        api.scrollTo(activeIndexRef.current, true);
      }
    };
    api.on("reInit", onReInit);
    return () => {
      api.off("reInit", onReInit);
    };
  }, [api]);

  if (items.length <= 1) return null;

  return (
    <div className="relative flex h-16 shrink-0 items-center border-t border-border/70 bg-background/85 px-2 select-none">
      <Carousel
        opts={carouselOpts}
        setApi={setApi}
        onKeyDownCapture={() => {}}
        aria-label="Dataset filmstrip"
        className="w-full"
      >
        <div className="relative overflow-hidden">
          <CarouselContent className="-ml-1 items-center py-2">
            {items.map((entry, idx) => {
              const isCurrent = entry.id === activeItemId;
              const isVideo = entry.media_type === "video";
              const rev = imageRevisions?.[entry.id] ?? 0;
              const src = `${resolveApiUrl(entry.thumb_url)}${rev > 0 ? `?v=${rev}` : ""}`;
              return (
                <CarouselItem
                  key={entry.id}
                  aria-label={`${idx + 1} of ${items.length}`}
                  className="basis-auto pl-1"
                >
                  <button
                    type="button"
                    aria-label={`Open ${entry.filename} (${idx + 1} of ${items.length})`}
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => onSelectPhoto(entry.id)}
                    className={`relative block shrink-0 cursor-pointer overflow-hidden bg-muted transition-[opacity,box-shadow,transform] duration-150 ease-out outline-none motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                      isVideo
                        ? isCurrent
                          ? "mx-2 h-11 w-16 rounded-md opacity-100 shadow-md ring-2 ring-primary ring-offset-1 ring-offset-background"
                          : "h-10 w-14 rounded-[4px] opacity-65 ring-1 ring-border/60 hover:opacity-100 hover:ring-foreground/40"
                        : isCurrent
                          ? "mx-2 size-11 rounded-md opacity-100 shadow-md ring-2 ring-primary ring-offset-1 ring-offset-background"
                          : "h-10 w-9 rounded-[4px] opacity-65 ring-1 ring-border/60 hover:opacity-100 hover:ring-foreground/40"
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
                    {isVideo && (
                      <span
                        aria-hidden="true"
                        className="absolute right-0.5 bottom-0.5 rounded-xs bg-black/70 px-1 py-0.5 text-[9px] leading-none text-white/95 tabular-nums"
                      >
                        {formatDurationSec(entry.effective_duration_sec ?? entry.duration_sec)}
                      </span>
                    )}
                    {isVideo && entry.is_trimmed && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-violet-400 shadow"
                      />
                    )}
                    {!isVideo && entry.crop && (
                      <span
                        aria-hidden="true"
                        className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-primary shadow"
                      />
                    )}
                  </button>
                </CarouselItem>
              );
            })}
          </CarouselContent>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-background/85 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-background/85 to-transparent"
          />
        </div>
      </Carousel>

      <p className="sr-only" role="status" aria-live="polite">
        {hasChangedPhoto && activeItem
          ? `${activeItem.media_type === "video" ? "Clip" : "Photo"} ${activeIndex + 1} of ${items.length}: ${activeItem.filename}`
          : ""}
      </p>
    </div>
  );
}
