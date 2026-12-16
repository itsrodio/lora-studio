import { type ReactNode, useEffect, useRef, useState } from "react";

const AUTO_HIDE_DELAY_MS = 2500;
const EXIT_FALLBACK_MS = 600;

interface AutoHideBannerProps {
  autoHide: boolean;
  onHidden: () => void;
  children: ReactNode;
}

export function AutoHideBanner({ autoHide, onHidden, children }: AutoHideBannerProps) {
  const [exiting, setExiting] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onHiddenRef = useRef(onHidden);

  useEffect(() => {
    onHiddenRef.current = onHidden;
  });

  useEffect(() => {
    if (!autoHide) return;

    const timer = window.setTimeout(() => {
      setExiting(true);
    }, AUTO_HIDE_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      setExiting(false);
    };
  }, [autoHide]);

  const isExiting = autoHide && exiting;

  useEffect(() => {
    if (!isExiting) return;

    let cancelled = false;
    const raf = window.requestAnimationFrame(() => {
      const el = containerRef.current;
      const animations = el?.getAnimations?.() ?? [];
      const done =
        animations.length > 0
          ? Promise.race([
              Promise.allSettled(animations.map((a) => a.finished)),
              new Promise<void>((resolve) => {
                window.setTimeout(resolve, EXIT_FALLBACK_MS);
              }),
            ])
          : Promise.resolve();

      void done.then(() => {
        if (!cancelled) {
          onHiddenRef.current();
        }
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [isExiting]);

  return (
    <div
      ref={containerRef}
      className="install-progress-banner"
      data-exiting={isExiting ? "true" : undefined}
      aria-hidden={isExiting || undefined}
    >
      <div className="install-progress-banner-inner">
        <div className="pb-4">{children}</div>
      </div>
    </div>
  );
}
