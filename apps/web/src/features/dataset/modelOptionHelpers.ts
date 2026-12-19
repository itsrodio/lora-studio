import type { OptionCapability } from "@/lib/api";

export type ModelChipTone = "neutral" | "primary" | "emerald" | "sky" | "amber" | "destructive";

export interface ModelChip {
  label: string;
  tone: ModelChipTone;
}

export const MODEL_CHIP_TONE_CLASSES: Record<ModelChipTone, string> = {
  neutral: "h-4 border-border/80 bg-muted/60 px-1.5 text-[10px] font-medium text-muted-foreground",
  primary: "h-4 border-primary/30 bg-primary/10 px-1.5 text-[10px] font-medium text-primary",
  emerald:
    "h-4 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400",
  sky: "h-4 border-sky-500/30 bg-sky-500/10 px-1.5 text-[10px] font-medium text-sky-700 dark:text-sky-400",
  amber:
    "h-4 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-400",
  destructive:
    "h-4 border-destructive/30 bg-destructive/10 px-1.5 text-[10px] font-medium text-destructive",
};

export function withCapabilityChip(
  chips: readonly ModelChip[],
  cap?: OptionCapability,
  warningLabel = "Tight fit",
): ModelChip[] {
  if (cap?.support === "unsupported") {
    return [...chips, { label: "Unsupported", tone: "destructive" }];
  }
  if (cap?.support === "warning") {
    return [...chips, { label: warningLabel, tone: "amber" }];
  }
  return [...chips];
}

export function pickFirstVisibleModel<T extends string>(
  preferred: readonly T[],
  visible: ReadonlyArray<{ value: T }>,
): T | null {
  for (const candidate of preferred) {
    if (visible.some((opt) => opt.value === candidate)) {
      return candidate;
    }
  }
  return null;
}
