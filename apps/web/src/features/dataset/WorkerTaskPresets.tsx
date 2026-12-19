import { cn } from "cn";
import type { LucideIcon } from "lucide-react";

export interface WorkerTaskPresetItem<TId extends string = string> {
  id: TId;
  label: string;
  hint: string;
  icon: LucideIcon;
}

interface WorkerTaskPresetsProps<TId extends string> {
  presets: readonly WorkerTaskPresetItem<TId>[];
  activePresetId: TId | null;
  onSelect: (id: TId) => void;
  disabled?: boolean;
  label?: string;
}

export function WorkerTaskPresets<TId extends string>({
  presets,
  activePresetId,
  onSelect,
  disabled = false,
  label = "Task Preset",
}: WorkerTaskPresetsProps<TId>) {
  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;

  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Task presets">
        {presets.map((preset) => {
          const active = preset.id === activePresetId;
          const Icon = preset.icon;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onSelect(preset.id)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                active
                  ? "border-primary/50 bg-primary/15 text-primary ring-1 ring-primary/30"
                  : "border-border/80 bg-muted/30 text-muted-foreground hover:border-foreground/25 hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <Icon className="size-3 shrink-0" aria-hidden="true" />
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>
      {activePreset && (
        <p className="text-[11px] leading-snug text-muted-foreground">{activePreset.hint}</p>
      )}
    </div>
  );
}
