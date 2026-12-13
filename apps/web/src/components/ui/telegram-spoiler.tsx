import { cn } from "cn";
import { useCallback, useEffect, useRef } from "react";

interface TelegramSpoilerProps {
  children: React.ReactNode;
  revealed: boolean;
  onReveal?: () => void;
  /** Called when the user clicks or activates the already-revealed text (e.g. to copy). */
  onRevealedClick?: () => void;
  revealedLabel?: string;
  /** Optional text sampled for glyph-shaped pixel placement before reveal. */
  maskText?: string;
  className?: string;
}

interface Point {
  x: number;
  y: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  life: number;
  maxAlpha: number;
}

const REVEAL_DURATION_MS = 440;
const HIDE_DURATION_MS = 320;
const WAVE_FEATHER_PX = 30;

function sampleGlyphAnchors(text: string, width: number, height: number, font: string): Point[] {
  const sampleText = text.trim() || "hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  const offscreen = document.createElement("canvas");
  offscreen.width = Math.max(1, width);
  offscreen.height = Math.max(1, height);
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });
  if (!offCtx) return [];

  offCtx.clearRect(0, 0, offscreen.width, offscreen.height);
  offCtx.font = font;
  offCtx.fillStyle = "#ffffff";
  offCtx.textBaseline = "middle";
  offCtx.textAlign = "left";
  offCtx.fillText(sampleText, 0, offscreen.height / 2);

  const { data } = offCtx.getImageData(0, 0, offscreen.width, offscreen.height);
  const anchors: Point[] = [];

  for (let y = 0; y < offscreen.height; y += 1) {
    for (let x = 0; x < offscreen.width; x += 2) {
      const alpha = data[(y * offscreen.width + x) * 4 + 3];
      if (alpha > 45) {
        anchors.push({ x, y });
      }
    }
  }

  return anchors;
}

function createParticle(
  width: number,
  height: number,
  anchors: Point[],
  randomAge: boolean,
): Particle {
  let x: number;
  let y: number;

  if (anchors.length > 0) {
    const anchor = anchors[Math.floor(Math.random() * anchors.length)];
    // Organic Gaussian-like jitter around actual glyph pixels so there is no box outline
    const jx = (Math.random() + Math.random() - 1) * 3.4;
    const jy = (Math.random() + Math.random() - 1) * 2.6;
    x = Math.min(Math.max(anchor.x + jx, 0.5), width - 0.5);
    y = Math.min(Math.max(anchor.y + jy, 0.5), height - 0.5);
  } else {
    const bandTop = height * 0.22;
    const bandHeight = height * 0.56;
    x = Math.random() * width;
    y = bandTop + Math.random() * bandHeight;
  }

  const angle = Math.random() * Math.PI * 2;
  const speed = 4 + Math.random() * 10;
  const life = 0.65 + Math.random() * 1.15;

  return {
    x,
    y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    size: 0.9 + Math.random() * 0.85,
    age: randomAge ? Math.random() * life : 0,
    life,
    maxAlpha: 0.35 + Math.random() * 0.6,
  };
}

/**
 * Telegram-style pixel spoiler without any rectangular box or outline.
 * Samples the underlying text glyphs so twinkling particles look like
 * floating pixels of the text itself, reveals radially from the click point,
 * and smoothly re-cloaks when `revealed` returns to false.
 */
export function TelegramSpoiler({
  children,
  revealed,
  onReveal,
  onRevealedClick,
  revealedLabel = "Click to copy",
  maskText,
  className,
}: TelegramSpoilerProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const originRef = useRef<Point | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const wasRevealedRef = useRef(revealed);

  const handleActivate = useCallback(
    (origin?: Point) => {
      if (revealed) {
        if (window.getSelection()?.toString()) return;
        onRevealedClick?.();
        return;
      }
      if (!onReveal) return;
      if (origin) {
        originRef.current = origin;
      } else if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        originRef.current = { x: rect.width / 2, y: rect.height / 2 };
      }
      onReveal();
    },
    [onReveal, onRevealedClick, revealed],
  );

  useEffect(() => {
    const container = containerRef.current;
    const textEl = textRef.current;
    const canvas = canvasRef.current;
    if (!container || !textEl || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const justRevealed = revealed && !wasRevealedRef.current;
    const justHidden = !revealed && wasRevealedRef.current;
    wasRevealedRef.current = revealed;

    const setCanvasVisible = (visible: boolean) => {
      canvas.classList.toggle("hidden", !visible);
      container.classList.toggle("select-none", visible);
      container.classList.toggle("select-text", !visible);
    };

    if (revealed && (!justRevealed || reducedMotion)) {
      textEl.style.clipPath = "";
      textEl.style.opacity = "1";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setCanvasVisible(false);
      return;
    }

    if (!revealed) {
      setCanvasVisible(true);
      if (!justHidden || reducedMotion) {
        textEl.style.clipPath = "circle(0px at 50% 50%)";
        textEl.style.opacity = "0";
      }
    }

    let width = 0;
    let height = 0;
    let anchors: Point[] = [];
    let particles: Particle[] = particlesRef.current;
    let rafId = 0;
    let lastTime = performance.now();
    const transitionStart = performance.now();

    const readStyle = () => {
      const style = getComputedStyle(textEl);
      const color = style.color || "rgb(255, 255, 255)";
      const font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return { color, font };
    };

    let { color: fillColor, font: textFont } = readStyle();

    const initSize = (preserveParticles = false) => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.ceil(rect.width));
      height = Math.max(1, Math.ceil(rect.height));

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const style = readStyle();
      fillColor = style.color;
      textFont = style.font;

      const sourceText =
        maskText ?? (typeof children === "string" ? children : (textEl.textContent ?? ""));
      anchors = sampleGlyphAnchors(sourceText, width, height, textFont);

      if (!preserveParticles || particles.length === 0) {
        const targetCount = Math.min(
          420,
          Math.max(
            95,
            Math.round(anchors.length > 0 ? anchors.length * 0.42 : (width * height) / 14),
          ),
        );
        particles = Array.from({ length: targetCount }, () =>
          createParticle(width, height, anchors, true),
        );
        particlesRef.current = particles;
      }
    };

    initSize(justRevealed);

    const origin: Point = originRef.current ?? { x: width / 2, y: height / 2 };
    const maxRadius =
      Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y)) +
      WAVE_FEATHER_PX;

    let hidingActive = justHidden && !reducedMotion;

    const drawFrame = (dt: number, now: number): boolean => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = fillColor;

      let waveRadius = -WAVE_FEATHER_PX;
      let revealProgress = 0;
      let hideFade = 1;

      if (justRevealed) {
        revealProgress = Math.min(1, (now - transitionStart) / REVEAL_DURATION_MS);
        const eased = 1 - (1 - revealProgress) ** 3;
        waveRadius = eased * maxRadius;

        textEl.style.opacity = "1";
        textEl.style.clipPath = `circle(${waveRadius.toFixed(1)}px at ${origin.x.toFixed(1)}px ${origin.y.toFixed(1)}px)`;
      } else if (hidingActive) {
        const hideProgress = Math.min(1, (now - transitionStart) / HIDE_DURATION_MS);
        const eased = 1 - (1 - hideProgress) ** 2;
        hideFade = eased;
        textEl.style.clipPath = "";
        textEl.style.opacity = String((1 - eased).toFixed(3));
        if (hideProgress >= 1) {
          hidingActive = false;
          textEl.style.clipPath = "circle(0px at 50% 50%)";
          textEl.style.opacity = "0";
        }
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          if (justRevealed) {
            continue;
          }
          particles[i] = createParticle(width, height, anchors, false);
          continue;
        }

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        let waveFade = 1;
        if (justRevealed) {
          const dx = p.x - origin.x;
          const dy = p.y - origin.y;
          const dist = Math.hypot(dx, dy);

          if (dist < waveRadius - WAVE_FEATHER_PX) {
            continue;
          }
          if (dist < waveRadius + WAVE_FEATHER_PX) {
            const t = (dist - (waveRadius - WAVE_FEATHER_PX)) / (WAVE_FEATHER_PX * 2);
            waveFade = Math.max(0, Math.min(1, t));
            const push = (1 - waveFade) * 32 * dt;
            if (dist > 0.5) {
              p.x += (dx / dist) * push;
              p.y += (dy / dist) * push;
            }
          }
        }

        const lifeProgress = p.age / p.life;
        const alpha = Math.sin(lifeProgress * Math.PI) * p.maxAlpha * waveFade * hideFade;
        if (alpha <= 0.01) continue;

        ctx.globalAlpha = alpha;
        ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      if (justRevealed && revealProgress >= 1) {
        textEl.style.clipPath = "";
        textEl.style.opacity = "1";
        ctx.clearRect(0, 0, width, height);
        setCanvasVisible(false);
        return false;
      }

      return true;
    };

    const ro = new ResizeObserver(() => {
      initSize();
      if (reducedMotion && !revealed) {
        drawFrame(0, performance.now());
      }
    });
    ro.observe(container);

    const themeObserver = new MutationObserver(() => {
      fillColor = readStyle().color;
      if (reducedMotion && !revealed) {
        drawFrame(0, performance.now());
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    if (reducedMotion && !revealed) {
      drawFrame(0, performance.now());
    } else {
      const tick = (now: number) => {
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        const shouldContinue = drawFrame(dt, now);
        if (shouldContinue) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      ro.disconnect();
      themeObserver.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [children, maskText, revealed]);

  const interactive = (!revealed && Boolean(onReveal)) || (revealed && Boolean(onRevealedClick));

  return (
    <span
      ref={containerRef}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? (revealed ? revealedLabel : "Click to reveal token") : undefined}
      onClick={
        interactive
          ? (e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleActivate({
                x: e.clientX - rect.left,
                y: e.clientY - rect.top,
              });
            }
          : undefined
      }
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleActivate();
              }
            }
          : undefined
      }
      className={cn(
        "relative inline-flex max-w-full items-center text-foreground outline-none",
        interactive && "cursor-pointer rounded-xs focus-visible:ring-2 focus-visible:ring-ring/50",
        revealed ? "select-text" : "select-none",
        className,
      )}
    >
      <span ref={textRef} className="truncate">
        {children}
      </span>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-0 h-full w-full", revealed && "hidden")}
      />
    </span>
  );
}
