import { useEffect, useMemo, useRef, useState } from "react";
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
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
  const [api, setApi] = useState<CarouselApi>();
  const hasInitializedRef = useRef(false);
  const prevBtnRef = useRef<HTMLButtonElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const lastArrowRef = useRef<"prev" | "next" | null>(null);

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
  const prevItem = activeIndex > 0 ? items[activeIndex - 1] : null;
  const nextItem =
    activeIndex >= 0 && activeIndex < items.length - 1 ? items[activeIndex + 1] : null;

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

  useEffect(() => {
    if (!prevItem && lastArrowRef.current === "prev" && document.activeElement === document.body) {
      nextBtnRef.current?.focus();
    } else if (
      !nextItem &&
      lastArrowRef.current === "next" &&
      document.activeElement === document.body
    ) {
      prevBtnRef.current?.focus();
    }
    lastArrowRef.current = null;
  }, [prevItem, nextItem]);

  if (items.length <= 1) return null;

  return (
    <div className="relative flex h-17 shrink-0 items-center border-t border-border/70 bg-background/85 px-11 select-none">
      <Carousel
        opts={carouselOpts}
        setApi={setApi}
        onKeyDownCapture={() => {}}
        aria-label="Dataset filmstrip"
        className="w-full"
      >
        <div className="relative overflow-hidden">
          <CarouselContent className="-ml-1.5 items-center py-2">
            {items.map((entry, idx) => {
              const isCurrent = entry.id === activeItemId;
              const rev = imageRevisions?.[entry.id] ?? 0;
              const src = `${resolveApiUrl(entry.thumb_url)}${rev > 0 ? `?v=${rev}` : ""}`;
              return (
                <CarouselItem
                  key={entry.id}
                  aria-label={`${idx + 1} of ${items.length}`}
                  className="basis-auto pl-1.5"
                >
                  <button
                    type="button"
                    aria-label={`Open ${entry.filename} (${idx + 1} of ${items.length})`}
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => {
                      lastArrowRef.current = null;
                      onSelectPhoto(entry.id);
                    }}
                    className={`relative block shrink-0 cursor-pointer overflow-hidden rounded-md bg-muted transition-[box-shadow,opacity,transform,width,height,margin] duration-200 ease-out outline-none motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                      isCurrent
                        ? "mx-1.5 size-11 opacity-100 shadow-md ring-2 ring-primary ring-offset-2 ring-offset-background"
                        : "size-10 opacity-65 ring-1 ring-border/70 hover:scale-105 hover:opacity-100 hover:ring-foreground/40"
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

        <CarouselPrevious
          ref={prevBtnRef}
          variant="ghost"
          size="icon-sm"
          aria-label="Previous photo"
          title="Previous photo (←)"
          disabled={!prevItem}
          onClick={() => {
            if (!prevItem) return;
            lastArrowRef.current = "prev";
            onSelectPhoto(prevItem.id);
          }}
          className="-left-9 size-7 rounded-full border border-border/60 bg-background/80 text-muted-foreground shadow-sm backdrop-blur-sm hover:bg-accent hover:text-foreground disabled:opacity-30"
        />
        <CarouselNext
          ref={nextBtnRef}
          variant="ghost"
          size="icon-sm"
          aria-label="Next photo"
          title="Next photo (→)"
          disabled={!nextItem}
          onClick={() => {
            if (!nextItem) return;
            lastArrowRef.current = "next";
            onSelectPhoto(nextItem.id);
          }}
          className="-right-9 size-7 rounded-full border border-border/60 bg-background/80 text-muted-foreground shadow-sm backdrop-blur-sm hover:bg-accent hover:text-foreground disabled:opacity-30"
        />
      </Carousel>

      <p className="sr-only" role="status" aria-live="polite">
        {hasChangedPhoto && activeItem
          ? `Photo ${activeIndex + 1} of ${items.length}: ${activeItem.filename}`
          : ""}
      </p>
    </div>
  );
}
