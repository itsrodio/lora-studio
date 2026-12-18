import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Slider } from "@/components/ui/slider";

interface Wd14OptionsFieldsProps {
  isRunning: boolean;
  generalThreshold: number;
  characterThreshold: number;
  replaceUnderscores: boolean;
  includeCharacterTags: boolean;
  includeRatingTags: boolean;
  onGeneralThresholdChange: (value: number) => void;
  onCharacterThresholdChange: (value: number) => void;
  onReplaceUnderscoresChange: (checked: boolean) => void;
  onIncludeCharacterTagsChange: (checked: boolean) => void;
  onIncludeRatingTagsChange: (checked: boolean) => void;
}

export function Wd14OptionsFields({
  isRunning,
  generalThreshold,
  characterThreshold,
  replaceUnderscores,
  includeCharacterTags,
  includeRatingTags,
  onGeneralThresholdChange,
  onCharacterThresholdChange,
  onReplaceUnderscoresChange,
  onIncludeCharacterTagsChange,
  onIncludeRatingTagsChange,
}: Wd14OptionsFieldsProps) {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <div className="flex items-center justify-between text-xs">
            <FieldLabel className="text-xs text-muted-foreground">General Tag Threshold</FieldLabel>
            <span className="tabular-nums font-medium">{generalThreshold.toFixed(2)}</span>
          </div>
          <Slider
            min={0.15}
            max={0.75}
            step={0.05}
            value={[generalThreshold]}
            onValueChange={(vals) => {
              const next = Array.isArray(vals) ? vals[0] : vals;
              if (typeof next === "number") onGeneralThresholdChange(Number(next.toFixed(2)));
            }}
            disabled={isRunning}
          />
          <FieldDescription className="text-[11px]">
            Lower = more tags; 0.35 is standard for SDXL / Pony / Illustrious.
          </FieldDescription>
        </Field>

        <Field>
          <div className="flex items-center justify-between text-xs">
            <FieldLabel className="text-xs text-muted-foreground">
              Character Tag Threshold
            </FieldLabel>
            <span className="tabular-nums font-medium">{characterThreshold.toFixed(2)}</span>
          </div>
          <Slider
            min={0.5}
            max={0.95}
            step={0.05}
            value={[characterThreshold]}
            onValueChange={(vals) => {
              const next = Array.isArray(vals) ? vals[0] : vals;
              if (typeof next === "number") onCharacterThresholdChange(Number(next.toFixed(2)));
            }}
            disabled={isRunning || !includeCharacterTags}
          />
          <FieldDescription className="text-[11px]">
            Higher threshold prevents false character name guesses.
          </FieldDescription>
        </Field>
      </div>

      <div className="grid gap-x-3 gap-y-2.5 text-xs sm:grid-cols-2">
        <Field orientation="horizontal" className="items-center">
          <Checkbox
            id="wd14-replace-underscores"
            checked={replaceUnderscores}
            onCheckedChange={(checked) => onReplaceUnderscoresChange(checked === true)}
            disabled={isRunning}
          />
          <FieldLabel
            htmlFor="wd14-replace-underscores"
            title="Replaces underscores with spaces while preserving kaomoji (0_0, >_<)"
            className="cursor-pointer text-xs font-normal"
          >
            Replace underscores with spaces
          </FieldLabel>
        </Field>

        <Field orientation="horizontal" className="items-center">
          <Checkbox
            id="wd14-include-character"
            checked={includeCharacterTags}
            onCheckedChange={(checked) => onIncludeCharacterTagsChange(checked === true)}
            disabled={isRunning}
          />
          <FieldLabel
            htmlFor="wd14-include-character"
            className="cursor-pointer text-xs font-normal"
          >
            Include character tags
          </FieldLabel>
        </Field>

        <Field orientation="horizontal" className="items-center">
          <Checkbox
            id="wd14-include-rating"
            checked={includeRatingTags}
            onCheckedChange={(checked) => onIncludeRatingTagsChange(checked === true)}
            disabled={isRunning}
          />
          <FieldLabel htmlFor="wd14-include-rating" className="cursor-pointer text-xs font-normal">
            Include rating tag
          </FieldLabel>
        </Field>
      </div>
    </div>
  );
}
