import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AutotagStartRequest, OptionCapability } from "@/lib/api";
import { MODEL_OPTIONS, QUANT_OPTIONS, STYLE_OPTIONS } from "./autotagOptions";

interface AutotagFormFieldsProps {
  isRunning: boolean;
  hideUnsupported: boolean;
  showQuantField: boolean;
  effectiveModel: NonNullable<AutotagStartRequest["model"]>;
  effectiveQuant: NonNullable<AutotagStartRequest["quantization"]>;
  visibleModels: Array<{ value: NonNullable<AutotagStartRequest["model"]>; label: string }>;
  visibleQuants: Array<{ value: NonNullable<AutotagStartRequest["quantization"]>; label: string }>;
  modelCapMap: Map<string, OptionCapability>;
  quantCapMap: Map<string, OptionCapability>;
  selectedModelCap?: OptionCapability;
  selectedQuantCap?: OptionCapability;
  promptStyle: AutotagStartRequest["prompt_style"];
  triggerWord: string;
  ignoreTraits: string;
  customPrompt: string;
  cleanVlmFiller: boolean;
  overwriteExisting: boolean;
  onlySelected: boolean;
  selectedCount: number;
  onModelChange: (model: AutotagStartRequest["model"]) => void;
  onQuantChange: (quant: AutotagStartRequest["quantization"]) => void;
  onPromptStyleChange: (style: AutotagStartRequest["prompt_style"]) => void;
  onTriggerWordChange: (value: string) => void;
  onIgnoreTraitsChange: (value: string) => void;
  onCustomPromptChange: (value: string) => void;
  onCleanVlmFillerChange: (checked: boolean) => void;
  onOverwriteExistingChange: (checked: boolean) => void;
  onOnlySelectedChange: (checked: boolean) => void;
}

export function AutotagFormFields({
  isRunning,
  hideUnsupported,
  showQuantField,
  effectiveModel,
  effectiveQuant,
  visibleModels,
  visibleQuants,
  modelCapMap,
  quantCapMap,
  selectedModelCap,
  selectedQuantCap,
  promptStyle,
  triggerWord,
  ignoreTraits,
  customPrompt,
  cleanVlmFiller,
  overwriteExisting,
  onlySelected,
  selectedCount,
  onModelChange,
  onQuantChange,
  onPromptStyleChange,
  onTriggerWordChange,
  onIgnoreTraitsChange,
  onCustomPromptChange,
  onCleanVlmFillerChange,
  onOverwriteExistingChange,
  onOnlySelectedChange,
}: AutotagFormFieldsProps) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className={showQuantField ? undefined : "sm:col-span-2"}>
          <FieldLabel htmlFor="autotag-model" className="text-xs text-muted-foreground">
            Vision-Language Model
          </FieldLabel>
          <Select
            value={effectiveModel}
            onValueChange={(v) => {
              if (v) onModelChange(v as AutotagStartRequest["model"]);
            }}
            disabled={isRunning}
          >
            <SelectTrigger id="autotag-model" className="w-full">
              <SelectValue>
                {MODEL_OPTIONS.find((o) => o.value === effectiveModel)?.label ?? effectiveModel}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {visibleModels.map((opt) => {
                const cap = modelCapMap.get(opt.value);
                const tag =
                  cap?.support === "unsupported"
                    ? " · Unsupported"
                    : cap?.support === "warning"
                      ? " · Tight fit"
                      : "";
                return (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                    {tag}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {selectedModelCap?.reason && (
            <p
              className={`text-[11px] leading-snug ${
                selectedModelCap.support === "unsupported"
                  ? "text-destructive"
                  : "text-amber-600 dark:text-amber-400"
              }`}
            >
              {selectedModelCap.reason}
            </p>
          )}
        </Field>

        {showQuantField && (
          <Field>
            <FieldLabel htmlFor="autotag-quant" className="text-xs text-muted-foreground">
              Quantization
            </FieldLabel>
            <Select
              value={effectiveQuant}
              onValueChange={(v) => {
                if (v) onQuantChange(v as AutotagStartRequest["quantization"]);
              }}
              disabled={
                isRunning ||
                effectiveModel === "heuristic" ||
                (hideUnsupported && visibleQuants.length <= 1)
              }
            >
              <SelectTrigger id="autotag-quant" className="w-full">
                <SelectValue>
                  {QUANT_OPTIONS.find((o) => o.value === effectiveQuant)?.label ?? effectiveQuant}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {visibleQuants.map((opt) => {
                  const cap = quantCapMap.get(opt.value);
                  const tag = cap?.support === "unsupported" ? " · Unsupported" : "";
                  return (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                      {tag}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {effectiveModel !== "heuristic" && selectedQuantCap?.reason && (
              <p
                className={`text-[11px] leading-snug ${
                  selectedQuantCap.support === "unsupported"
                    ? "text-destructive"
                    : "text-amber-600 dark:text-amber-400"
                }`}
              >
                {selectedQuantCap.reason}
              </p>
            )}
          </Field>
        )}

        <Field>
          <FieldLabel htmlFor="autotag-style" className="text-xs text-muted-foreground">
            Caption Style
          </FieldLabel>
          <Select
            value={promptStyle}
            onValueChange={(v) => {
              if (v) onPromptStyleChange(v as AutotagStartRequest["prompt_style"]);
            }}
            disabled={isRunning}
          >
            <SelectTrigger id="autotag-style" className="w-full">
              <SelectValue>
                {STYLE_OPTIONS.find((o) => o.value === promptStyle)?.label ?? promptStyle}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {STYLE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel htmlFor="autotag-trigger" className="text-xs text-muted-foreground">
            Prepend Trigger Word
          </FieldLabel>
          <Input
            id="autotag-trigger"
            type="text"
            value={triggerWord}
            onChange={(e) => onTriggerWordChange(e.target.value)}
            placeholder="e.g. ohwx person"
            disabled={isRunning}
          />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="autotag-ignore" className="text-xs text-muted-foreground">
            Ignore Intrinsic Traits (bake into trigger)
          </FieldLabel>
          <Input
            id="autotag-ignore"
            type="text"
            value={ignoreTraits}
            onChange={(e) => onIgnoreTraitsChange(e.target.value)}
            placeholder="e.g. blue eyes, blonde hair, freckles"
            disabled={isRunning || effectiveModel === "heuristic"}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="autotag-custom" className="text-xs text-muted-foreground">
            Custom Prompt Override (optional)
          </FieldLabel>
          <Input
            id="autotag-custom"
            type="text"
            value={customPrompt}
            onChange={(e) => onCustomPromptChange(e.target.value)}
            placeholder="Leave blank for default LoRA prompt"
            disabled={isRunning || effectiveModel === "heuristic" || effectiveModel === "florence2"}
          />
        </Field>
      </div>

      <div className="flex flex-wrap gap-4 text-xs">
        <Field orientation="horizontal" className="w-auto">
          <Checkbox
            id="autotag-clean-filler"
            checked={cleanVlmFiller}
            onCheckedChange={(checked) => onCleanVlmFillerChange(checked === true)}
            disabled={isRunning}
          />
          <FieldLabel htmlFor="autotag-clean-filler" className="cursor-pointer text-xs font-normal">
            Auto-strip VLM filler phrases (&ldquo;In this image...&rdquo;)
          </FieldLabel>
        </Field>
        <Field orientation="horizontal" className="w-auto">
          <Checkbox
            id="autotag-overwrite"
            checked={overwriteExisting}
            onCheckedChange={(checked) => onOverwriteExistingChange(checked === true)}
            disabled={isRunning}
          />
          <FieldLabel htmlFor="autotag-overwrite" className="cursor-pointer text-xs font-normal">
            Overwrite existing captions
          </FieldLabel>
        </Field>
        {selectedCount > 0 && (
          <Field orientation="horizontal" className="w-auto">
            <Checkbox
              id="autotag-selected"
              checked={onlySelected}
              onCheckedChange={(checked) => onOnlySelectedChange(checked === true)}
              disabled={isRunning}
            />
            <FieldLabel htmlFor="autotag-selected" className="cursor-pointer text-xs font-normal">
              Only selected ({selectedCount})
            </FieldLabel>
          </Field>
        )}
      </div>
    </>
  );
}
