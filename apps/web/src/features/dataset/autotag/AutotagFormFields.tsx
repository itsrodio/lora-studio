import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { withCapabilityChip } from "@/features/dataset/modelOptionHelpers";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import type { AutotagStartRequest, OptionCapability } from "@/lib/api";
import {
  AUTOTAG_GROUP_LABELS,
  type AutotagModelGroup,
  type AutotagModelOption,
  MODEL_OPTIONS,
  QUANT_OPTIONS,
  STYLE_OPTIONS,
} from "./autotagOptions";
import { Wd14OptionsFields } from "./Wd14OptionsFields";

const GROUP_ORDER: AutotagModelGroup[] = ["vlm", "booru", "offline"];

interface AutotagFormFieldsProps {
  isRunning: boolean;
  hideUnsupported: boolean;
  showQuantField: boolean;
  isWd14: boolean;
  fineTuneOpen: boolean;
  onFineTuneOpenChange: (open: boolean) => void;
  filterNotice?: ReactNode;
  hasVlmOption: boolean;
  hasBooruOption: boolean;
  onModeChange: (mode: "vlm" | "booru") => void;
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
  projectHasTrigger: boolean;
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
  hasVlmOption,
  hasBooruOption,
  onModeChange,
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
  projectHasTrigger,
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
    ? withCapabilityChip(selectedModelOption.chips, selectedModelCap, "Tight fit")
    : [];
  const activeMode = isWd14 ? "booru" : "vlm";
  const fineTuneHintBadge = isWd14
    ? "WD14 thresholds"
    : customPrompt.trim()
      ? "Custom prompt active"
      : showQuantField && effectiveModel !== "heuristic"
        ? effectiveQuant
        : null;

  return (
    <>
      <Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FieldLabel htmlFor="autotag-model" className="text-xs text-muted-foreground">
              Captioning / Tagging Model
            </FieldLabel>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[activeMode]}
              onValueChange={(vals) => {
                const next = vals[0] as "vlm" | "booru" | undefined;
                if (next && next !== activeMode) {
                  onModeChange(next);
                }
              }}
              aria-label="Tagging mode"
            >
              <ToggleGroupItem
                value="vlm"
                disabled={isRunning || !hasVlmOption}
                className="h-6 px-2 text-[11px]"
              >
                VLM
              </ToggleGroupItem>
              <ToggleGroupItem
                value="booru"
                disabled={isRunning || !hasBooruOption}
                className="h-6 px-2 text-[11px]"
              >
                Danbooru
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {filterNotice}
        </div>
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
                <ModelSelectValue name={selectedModelOption.name} chips={selectedModelChips} />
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
                    const chips = withCapabilityChip(
                      opt.chips,
                      modelCapMap.get(opt.value),
                      "Tight fit",
                    );
                    return (
                      <SelectItem key={opt.value} value={opt.value}>
                        <ModelSelectItemContent name={opt.name} chips={chips} />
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
        {!projectHasTrigger && (
          <FieldDescription className="text-[11px]">
            Optional. Entering a trigger word here also saves it to project settings.
          </FieldDescription>
        )}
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
            <span>Fine-tune Prompt &amp; Details</span>
            {!fineTuneOpen && fineTuneHintBadge && (
              <Badge
                variant="outline"
                className="h-4 border-border/80 bg-muted/50 px-1.5 text-[10px] font-normal text-muted-foreground"
              >
                {fineTuneHintBadge}
              </Badge>
            )}
          </CollapsibleTrigger>
        </div>

        <CollapsibleContent className="mt-2 space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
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
                <Textarea
                  id="autotag-custom"
                  rows={2}
                  value={customPrompt}
                  onChange={(e) => onCustomPromptChange(e.target.value)}
                  placeholder="Leave blank for default LoRA prompt"
                  className="min-h-14 text-xs"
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
