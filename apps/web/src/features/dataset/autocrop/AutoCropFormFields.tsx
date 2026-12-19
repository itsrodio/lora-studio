import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { withCapabilityChip } from "@/features/dataset/modelOptionHelpers";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { AutoCropStartRequest, HardwareProfile, OptionCapability } from "@/lib/api";
import {
  ASPECT_OPTIONS,
  AUTOCROP_GROUP_LABELS,
  AUTOCROP_GROUP_ORDER,
  type AutoCropModelOption,
  FRAMING_PRESET_OPTIONS,
} from "./autocropOptions";

interface AutoCropFormFieldsProps {
  isRunning: boolean;
  hideUnsupported: boolean;
  hardware?: HardwareProfile;
  hiddenCount: number;
  unsupportedCount: number;
  onOpenSettings?: (scope?: SettingsScope) => void;
  effectiveModel: NonNullable<AutoCropStartRequest["model"]>;
  selectedModelOption?: AutoCropModelOption;
  selectedModelCap?: OptionCapability;
  visibleModels: AutoCropModelOption[];
  modelCapMap: Map<string, OptionCapability>;
  aspect: NonNullable<AutoCropStartRequest["aspect"]>;
  framingPreset: NonNullable<AutoCropStartRequest["framing_preset"]>;
  subjectPrompt: string;
  padding: number;
  onModelChange: (model: NonNullable<AutoCropStartRequest["model"]>) => void;
  onAspectChange: (aspect: NonNullable<AutoCropStartRequest["aspect"]>) => void;
  onFramingPresetChange: (preset: NonNullable<AutoCropStartRequest["framing_preset"]>) => void;
  onSubjectPromptChange: (value: string) => void;
  onPaddingChange: (value: number) => void;
}

export function AutoCropFormFields({
  isRunning,
  hideUnsupported,
  hardware,
  hiddenCount,
  unsupportedCount,
  onOpenSettings,
  effectiveModel,
  selectedModelOption,
  selectedModelCap,
  visibleModels,
  modelCapMap,
  aspect,
  framingPreset,
  subjectPrompt,
  padding,
  onModelChange,
  onAspectChange,
  onFramingPresetChange,
  onSubjectPromptChange,
  onPaddingChange,
}: AutoCropFormFieldsProps) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel htmlFor="autocrop-model" className="text-xs text-muted-foreground">
              Detection Engine
            </FieldLabel>
            <HardwareFilterNotice
              variant="inline"
              hardware={hardware}
              hideUnsupported={hideUnsupported}
              hiddenCount={hiddenCount}
              unsupportedCount={unsupportedCount}
              onOpenSettings={onOpenSettings}
            />
          </div>
          <Select
            value={effectiveModel}
            onValueChange={(v) => {
              if (v) {
                onModelChange(v as NonNullable<AutoCropStartRequest["model"]>);
              }
            }}
            disabled={isRunning || (hideUnsupported && visibleModels.length <= 1)}
          >
            <SelectTrigger id="autocrop-model" className="w-full">
              <SelectValue>
                {selectedModelOption ? (
                  <ModelSelectValue
                    name={selectedModelOption.name}
                    chips={withCapabilityChip(
                      selectedModelOption.chips,
                      selectedModelCap,
                      "Slow / Low VRAM",
                    )}
                  />
                ) : (
                  effectiveModel
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent
              align="start"
              className="w-auto min-w-(--anchor-width) max-w-[min(34rem,calc(100vw-2rem))]"
            >
              {AUTOCROP_GROUP_ORDER.map((group) => {
                const groupItems = visibleModels.filter((o) => o.group === group);
                if (groupItems.length === 0) return null;
                return (
                  <SelectGroup key={group}>
                    <SelectLabel>{AUTOCROP_GROUP_LABELS[group]}</SelectLabel>
                    {groupItems.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <ModelSelectItemContent
                          name={opt.name}
                          chips={withCapabilityChip(
                            opt.chips,
                            modelCapMap.get(opt.value),
                            "Slow / Low VRAM",
                          )}
                        />
                      </SelectItem>
                    ))}
                  </SelectGroup>
                );
              })}
            </SelectContent>
          </Select>
          {selectedModelOption?.description && (
            <p className="text-[11px] leading-snug text-muted-foreground">
              {selectedModelOption.description}
            </p>
          )}
          {selectedModelCap?.reason && (
            <p
              className={`text-[11px] leading-snug ${
                selectedModelCap.support === "unsupported"
                  ? "text-destructive"
                  : selectedModelCap.support === "warning"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground"
              }`}
            >
              {selectedModelCap.reason}
            </p>
          )}
        </Field>

        <Field>
          <FieldLabel htmlFor="autocrop-aspect" className="text-xs text-muted-foreground">
            Target Aspect Ratio
          </FieldLabel>
          <Select
            value={aspect}
            onValueChange={(v) => {
              if (v) {
                onAspectChange(v as NonNullable<AutoCropStartRequest["aspect"]>);
              }
            }}
            disabled={isRunning}
          >
            <SelectTrigger id="autocrop-aspect" className="w-full">
              <SelectValue>
                {ASPECT_OPTIONS.find((o) => o.value === aspect)?.label ?? aspect}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {ASPECT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel htmlFor="autocrop-framing" className="text-xs text-muted-foreground">
            Framing Preset
          </FieldLabel>
          <Select
            value={framingPreset}
            onValueChange={(v) => {
              if (v) {
                onFramingPresetChange(v as NonNullable<AutoCropStartRequest["framing_preset"]>);
              }
            }}
            disabled={isRunning || effectiveModel === "heuristic"}
          >
            <SelectTrigger id="autocrop-framing" className="w-full">
              <SelectValue>
                {FRAMING_PRESET_OPTIONS.find((o) => o.value === framingPreset)?.label ??
                  framingPreset}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {FRAMING_PRESET_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {effectiveModel === "florence2" && (
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="autocrop-subject" className="text-xs text-muted-foreground">
              Target Subject (Florence-2)
            </FieldLabel>
            <Input
              id="autocrop-subject"
              type="text"
              value={subjectPrompt}
              onChange={(e) => onSubjectPromptChange(e.target.value)}
              placeholder="person, face"
              disabled={isRunning}
            />
          </Field>
        )}
      </div>

      <Field>
        <div className="flex items-center justify-between text-xs">
          <FieldLabel className="text-xs text-muted-foreground">Margin / Breathing Room</FieldLabel>
          <span className="tabular-nums font-medium">{Math.round(padding * 100)}%</span>
        </div>
        <Slider
          min={0}
          max={0.45}
          step={0.02}
          value={[padding]}
          onValueChange={(vals) => {
            const next = Array.isArray(vals) ? vals[0] : vals;
            if (typeof next === "number") onPaddingChange(next);
          }}
          disabled={isRunning}
        />
        <FieldDescription className="text-[11px]">
          Leaves background context around the subject so LoRA learns natural lighting and edges.
        </FieldDescription>
      </Field>
    </>
  );
}
