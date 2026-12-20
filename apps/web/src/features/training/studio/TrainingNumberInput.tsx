import { useState } from "react";
import { Input } from "@/components/ui/input";

interface TrainingNumberInputProps {
  id: string;
  value: number;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  onCommit: (value: number) => void;
}

function normalizeNumber(value: number, min: number, max: number, integer: boolean): number {
  const lower = Math.min(min, max);
  const upper = Math.max(min, max);
  const bounded = Math.min(upper, Math.max(lower, value));
  return integer ? Math.round(bounded) : bounded;
}

export function TrainingNumberInput({
  id,
  value,
  min,
  max,
  step,
  integer = false,
  onCommit,
}: TrainingNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  const commitRaw = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) return;
    const normalized = normalizeNumber(parsed, min, max, integer);
    if (normalized !== value) onCommit(normalized);
  };

  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => {
        setDraft(e.target.value);
        commitRaw(e.target.value);
      }}
      onBlur={(e) => {
        const parsed = Number(e.target.value);
        const normalized =
          e.target.value.trim() === "" || !Number.isFinite(parsed)
            ? normalizeNumber(value, min, max, integer)
            : normalizeNumber(parsed, min, max, integer);
        setDraft(null);
        if (normalized !== value) onCommit(normalized);
      }}
    />
  );
}
