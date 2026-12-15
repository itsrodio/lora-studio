import { Gauge, Scale, Sparkles, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { formatHardwareLabel } from "@/hooks/useHardwareCapabilities";
import type { HardwareProfile, QualitySpeedTier } from "@/lib/api";

const TIERS: readonly QualitySpeedTier[] = ["fast", "balanced", "quality"];

const TIER_META: Record<QualitySpeedTier, { label: string; shortLabel: string; icon: typeof Zap }> =
  {
    fast: { label: "Speed", shortLabel: "Speed", icon: Zap },
    balanced: { label: "Balanced", shortLabel: "Balanced", icon: Scale },
    quality: { label: "Max Quality", shortLabel: "Max Quality", icon: Sparkles },
  };

interface QualitySpeedControlProps {
  value: QualitySpeedTier;
  onChange: (tier: QualitySpeedTier) => void;
  description?: string | null;
  hardware?: HardwareProfile;
  disabled?: boolean;
  compact?: boolean;
}

export function QualitySpeedControl({
  value,
  onChange,
  description,
  hardware,
  disabled = false,
  compact = false,
}: QualitySpeedControlProps) {
  const idx = Math.max(0, TIERS.indexOf(value));
  const activeMeta = TIER_META[value];
  const ActiveIcon = activeMeta.icon;

  return (
    <div
      className={`rounded-lg border border-primary/20 bg-primary/5 ${
        compact ? "space-y-2 p-2.5" : "space-y-2.5 p-3.5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <Gauge className="size-3.5 shrink-0 text-primary" />
          <span className="font-semibold text-foreground">Speed / Quality</span>
          {hardware && (
            <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
              · Tuned for {formatHardwareLabel(hardware)}
            </span>
          )}
        </div>
        <Badge
          variant="secondary"
          className="h-5 gap-1 border-primary/25 bg-primary/15 px-2 text-[10px] font-medium text-primary"
        >
          <ActiveIcon className="size-2.5" />
          {activeMeta.label}
        </Badge>
      </div>

      <Slider
        min={0}
        max={2}
        step={1}
        disabled={disabled}
        value={[idx]}
        onValueChange={(vals) => {
          const raw = Array.isArray(vals) ? vals[0] : vals;
          const next = TIERS[Math.max(0, Math.min(2, Math.round(Number(raw))))];
          if (next && next !== value) {
            onChange(next);
          }
        }}
        aria-label="Speed vs Quality profile"
      />

      <div className="grid grid-cols-3 text-[11px]">
        {TIERS.map((tier, stopIdx) => {
          const meta = TIER_META[tier];
          const isCurrent = tier === value;
          const align = stopIdx === 0 ? "text-left" : stopIdx === 1 ? "text-center" : "text-right";
          return (
            <button
              key={tier}
              type="button"
              disabled={disabled}
              onClick={() => onChange(tier)}
              className={`${align} cursor-pointer transition outline-none hover:text-foreground focus-visible:underline disabled:cursor-not-allowed disabled:opacity-50 ${
                isCurrent ? "font-semibold text-foreground" : "text-muted-foreground"
              }`}
            >
              {meta.shortLabel}
            </button>
          );
        })}
      </div>

      {description && (
        <p className="text-[11px] leading-snug text-muted-foreground">{description}</p>
      )}
    </div>
  );
}
