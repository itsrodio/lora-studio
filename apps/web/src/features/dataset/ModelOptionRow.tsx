import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { MODEL_CHIP_TONE_CLASSES, type ModelChip } from "./modelOptionHelpers";

export function ModelChips({
  chips,
  className,
}: {
  chips: readonly ModelChip[];
  className?: string;
}) {
  if (chips.length === 0) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      {chips.map((chip) => (
        <Badge key={chip.label} variant="outline" className={MODEL_CHIP_TONE_CLASSES[chip.tone]}>
          {chip.label}
        </Badge>
      ))}
    </span>
  );
}

export function ModelSelectValue({ name, chips }: { name: string; chips: readonly ModelChip[] }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-1">
      <span className="truncate font-medium">{name}</span>
      <ModelChips chips={chips} className="hidden sm:flex" />
    </span>
  );
}

export function ModelSelectItemContent({
  name,
  chips,
}: {
  name: string;
  chips: readonly ModelChip[];
}) {
  return (
    <span className="flex w-full items-center justify-between gap-3">
      <span className="font-semibold text-foreground">{name}</span>
      <ModelChips chips={chips} />
    </span>
  );
}
