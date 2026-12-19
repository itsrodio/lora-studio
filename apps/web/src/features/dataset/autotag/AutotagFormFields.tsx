import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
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
import type { AutotagStartRequest, OptionCapability } from "@/lib/api";
import {
  AUTOTAG_GROUP_LABELS,
  type AutotagModelChip,
  type AutotagModelGroup,
  type AutotagModelOption,
  CHIP_TONE_CLASSES,
  MODEL_OPTIONS,
  QUANT_OPTIONS,
  STYLE_OPTIONS,
} from "./autotagOptions";
import { Wd14OptionsFields } from "./Wd14OptionsFields";

const GROUP_ORDER: AutotagModelGroup[] = ["vlm", "booru", "offline"];

function buildModelChips(option: AutotagModelOption, cap?: OptionCapability): AutotagModelChip[] {
  if (cap?.support === "unsupported") {
    return [...option.chips, { label: "Unsupported", tone: "destructive" }];
  }
  if (cap?.support === "warning") {
    return [...option.chips, { label: "Tight fit", tone: "amber" }];
  }
  return option.chips;
}

interface AutotagFormFieldsProps {
  isRunning: boolean;
  hideUnsupported: boolean;
  showQuantField: boolean;
  isWd14: boolean;
  fineTuneOpen: boolean;
  onFineTuneOpenChange: (open: boolean) => void;
  filterNotice?: ReactNode;
  effectiveModel: NonNullable<AutotagStartRequest["model"]>;
  effectiveQuant: NonNullable<AutotagStartRequest["quantization"]>;
  visibleModels: AutotagModelOption[];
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
  wd14GeneralThreshold: number;
  wd14CharacterThreshold: number;
  wd14ReplaceUnderscores: boolean;
  wd14IncludeCharacterTags: boolean;
  wd14IncludeRatingTags: boolean;
  onModelChange: (model: AutotagStartRequest["model"]) => void;
  onQuantChange: (quant: AutotagStartRequest["quantization"]) => void;
  onPromptStyleChange: (style: AutotagStartRequest["prompt_style"]) => void;
  onTriggerWordChange: (value: string) => void;
  onIgnoreTraitsChange: (value: string) => void;
  onCustomPromptChange: (value: string) => void;
  onCleanVlmFillerChange: (checked: boolean) => void;
  onOverwriteExistingChange: (checked: boolean) => void;
  onOnlySelectedChange: (checked: boolean) => void;
  onWd14GeneralThresholdChange: (value: number) => void;
  onWd14CharacterThresholdChange: (value: number) => void;
  onWd14ReplaceUnderscoresChange: (checked: boolean) => void;
  onWd14IncludeCharacterTagsChange: (checked: boolean) => void;
  onWd14IncludeRatingTagsChange: (checked: boolean) => void;
}

export function AutotagFormFields({
  isRunning,
  hideUnsupported,
  showQuantField,
  isWd14,
  fineTuneOpen,
  onFineTuneOpenChange,
  filterNotice,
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
  wd14GeneralThreshold,
  wd14CharacterThreshold,
  wd14ReplaceUnderscores,
  wd14IncludeCharacterTags,
  wd14IncludeRatingTags,
  onModelChange,
  onQuantChange,
  onPromptStyleChange,
  onTriggerWordChange,
  onIgnoreTraitsChange,
  onCustomPromptChange,
  onCleanVlmFillerChange,
  onOverwriteExistingChange,
  onOnlySelectedChange,
  onWd14GeneralThresholdChange,
  onWd14CharacterThresholdChange,
  onWd14ReplaceUnderscoresChange,
  onWd14IncludeCharacterTagsChange,
  onWd14IncludeRatingTagsChange,
}: AutotagFormFieldsProps) {
  const selectedModelOption = MODEL_OPTIONS.find((o) => o.value === effectiveModel);
  const selectedModelChips = selectedModelOption
    ? buildModelChips(selectedModelOption, selectedModelCap)
    : [];
  const collapsedModelSummary = selectedModelOption
    ? showQuantField && effectiveModel !== "heuristic" && !isWd14
      ? `${selectedModelOption.name} · ${effectiveQuant}`
      : selectedModelOption.name
    : effectiveModel;

  return (
    <>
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

      <div className="flex flex-wrap items-center gap-4 text-xs">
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

      <Collapsible open={fineTuneOpen} onOpenChange={onFineTuneOpenChange}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              />
            }
          >
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform",
                fineTuneOpen && "rotate-90",
              )}
              aria-hidden="true"
            />
            <span>Fine-tune Prompt &amp; Model</span>
            {!fineTuneOpen && (
              <span className="truncate text-[11px] font-normal text-muted-foreground/80">
                ({collapsedModelSummary})
              </span>
            )}
          </CollapsibleTrigger>
          {filterNotice}
        </div>

        <CollapsibleContent className="mt-2 space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="autotag-model" className="text-xs text-muted-foreground">
                Captioning / Tagging Model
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
                    {selectedModelOption ? (
                      <span className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-1">
                        <span className="truncate font-medium">{selectedModelOption.name}</span>
                        <span className="hidden shrink-0 items-center gap-1 sm:flex">
                          {selectedModelChips.map((chip) => (
                            <Badge
                              key={chip.label}
                              variant="outline"
                              className={CHIP_TONE_CLASSES[chip.tone]}
                            >
                              {chip.label}
                            </Badge>
                          ))}
                        </span>
                      </span>
                    ) : (
                      effectiveModel
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  className="w-auto min-w-(--anchor-width) max-w-[min(34rem,calc(100vw-2rem))]"
                >
                  {GROUP_ORDER.map((group) => {
                    const items = visibleModels.filter((opt) => opt.group === group);
                    if (items.length === 0) return null;
                    return (
                      <SelectGroup key={group}>
                        <SelectLabel>{AUTOTAG_GROUP_LABELS[group]}</SelectLabel>
                        {items.map((opt) => {
                          const chips = buildModelChips(opt, modelCapMap.get(opt.value));
                          return (
                            <SelectItem key={opt.value} value={opt.value}>
                              <span className="flex w-full items-center justify-between gap-3">
                                <span className="font-semibold text-foreground">{opt.name}</span>
                                <span className="flex shrink-0 items-center gap-1">
                                  {chips.map((chip) => (
                                    <Badge
                                      key={chip.label}
                                      variant="outline"
                                      className={CHIP_TONE_CLASSES[chip.tone]}
                                    >
                                      {chip.label}
                                    </Badge>
                                  ))}
                                </span>
                              </span>
                            </SelectItem>
                          );
                        })}
                      </SelectGroup>
                    );
                  })}
                </SelectContent>
              </Select>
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
                      {QUANT_OPTIONS.find((o) => o.value === effectiveQuant)?.label ??
                        effectiveQuant}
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

            {!isWd14 && (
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
            )}

            {isWd14 ? (
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="autotag-ignore" className="text-xs text-muted-foreground">
                  Exclude Tags (comma-separated)
                </FieldLabel>
                <Input
                  id="autotag-ignore"
                  type="text"
                  value={ignoreTraits}
                  onChange={(e) => onIgnoreTraitsChange(e.target.value)}
                  placeholder="e.g. blue eyes, blonde hair, watermark"
                  disabled={isRunning}
                />
              </Field>
            ) : (
              <Field className={showQuantField ? "sm:col-span-2" : undefined}>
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
            )}

            {!isWd14 && (
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="autotag-custom" className="text-xs text-muted-foreground">
                  Custom Prompt Override (optional)
                </FieldLabel>
                <Input
                  id="autotag-custom"
                  type="text"
                  value={customPrompt}
                  onChange={(e) => onCustomPromptChange(e.target.value)}
                  placeholder="Leave blank for default LoRA prompt"
                  disabled={
                    isRunning || effectiveModel === "heuristic" || effectiveModel === "florence2"
                  }
                />
              </Field>
            )}
          </div>

          {isWd14 && (
            <Wd14OptionsFields
              isRunning={isRunning}
              generalThreshold={wd14GeneralThreshold}
              characterThreshold={wd14CharacterThreshold}
              replaceUnderscores={wd14ReplaceUnderscores}
              includeCharacterTags={wd14IncludeCharacterTags}
              includeRatingTags={wd14IncludeRatingTags}
              onGeneralThresholdChange={onWd14GeneralThresholdChange}
              onCharacterThresholdChange={onWd14CharacterThresholdChange}
              onReplaceUnderscoresChange={onWd14ReplaceUnderscoresChange}
              onIncludeCharacterTagsChange={onWd14IncludeCharacterTagsChange}
              onIncludeRatingTagsChange={onWd14IncludeRatingTagsChange}
            />
          )}

          {!isWd14 && (
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autotag-clean-filler"
                checked={cleanVlmFiller}
                onCheckedChange={(checked) => onCleanVlmFillerChange(checked === true)}
                disabled={isRunning}
              />
              <FieldLabel
                htmlFor="autotag-clean-filler"
                className="cursor-pointer text-xs font-normal"
              >
                Auto-strip VLM filler phrases (&ldquo;In this image...&rdquo;)
              </FieldLabel>
            </Field>
          )}
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
