import { cn } from "cn";
import { useEffect, useRef } from "react";

interface TelegramSpoilerProps {
  children: React.ReactNode;
  revealed: boolean;
  className?: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  life: number;
  maxAlpha: number;
}

function createParticle(width: number, height: number, randomAge: boolean): Particle {
  const angle = Math.random() * Math.PI * 2;
  const speed = 7 + Math.random() * 14;
  const life = 0.75 + Math.random() * 1.35;
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    radius: 0.55 + Math.random() * 0.65,
    age: randomAge ? Math.random() * life : 0,
    life,
    maxAlpha: 0.35 + Math.random() * 0.6,
  };
}

/**
 * Telegram-style animated sparkling particle spoiler overlay.
 * Renders independent twinkling particles on a HiDPI canvas when hidden,
 * and smoothly reveals the underlying content when `revealed` is true.
 */
export function TelegramSpoiler({ children, revealed, className }: TelegramSpoilerProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (revealed) return;

    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let rafId = 0;
    let lastTime = performance.now();

    const readColor = () => getComputedStyle(container).color || "rgb(255, 255, 255)";
    let fillColor = readColor();

    const initSize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.ceil(rect.width));
      height = Math.max(1, Math.ceil(rect.height));

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const area = width * height;
      const targetCount = Math.min(260, Math.max(55, Math.round((area / 100) * 2.5)));
      particles = Array.from({ length: targetCount }, () => createParticle(width, height, true));
      fillColor = readColor();
    };

    const drawFrame = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = fillColor;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          particles[i] = createParticle(width, height, false);
          continue;
        }

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        // Wrap around edges softly so density stays uniform
        if (p.x < -2) p.x = width + 2;
        else if (p.x > width + 2) p.x = -2;
        if (p.y < -2) p.y = height + 2;
        else if (p.y > height + 2) p.y = -2;

        const progress = p.age / p.life;
        const alpha = Math.sin(progress * Math.PI) * p.maxAlpha;
        if (alpha <= 0.01) continue;

        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    initSize();

    const ro = new ResizeObserver(() => {
      initSize();
      if (reducedMotion) {
        drawFrame(0);
      }
    });
    ro.observe(container);

    if (reducedMotion) {
      drawFrame(0);
    } else {
      const tick = (now: number) => {
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        drawFrame(dt);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [revealed]);

  return (
    <span
      ref={containerRef}
      className={cn(
        "relative inline-flex max-w-full items-center overflow-hidden rounded-sm px-1 py-0.5 text-foreground select-none",
        !revealed && "bg-foreground/[0.04]",
        className,
      )}
    >
      <span
        className={cn(
          "truncate transition-[filter,opacity] duration-250 ease-out",
          revealed ? "opacity-100 blur-0" : "opacity-0 blur-[6px]",
        )}
      >
        {children}
      </span>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 h-full w-full transition-[opacity,transform] duration-250 ease-out",
          revealed ? "scale-[1.03] opacity-0" : "scale-100 opacity-100",
        )}
      />
    </span>
  );
}
