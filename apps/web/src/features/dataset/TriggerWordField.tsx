import { AlertCircle, AlertTriangle, Dices } from "lucide-react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  generateRareTriggerWord,
  getProjectFormPlaceholders,
  validateTriggerWord,
} from "@/features/dataset/projectFormHelpers";
import type { ProjectModality } from "@/lib/api";

interface TriggerWordFieldProps {
  id: string;
  modality: ProjectModality;
  value: string;
  onChange: (next: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  helperText?: string;
  emptyHelperText?: string;
}

export function TriggerWordField({
  id,
  modality,
  value,
  onChange,
  autoFocus,
  disabled,
  helperText = "Default token synced to captions, export, and Training Studio.",
  emptyHelperText = "Optional. Leave blank to skip auto-inserting a trigger into captions.",
}: TriggerWordFieldProps) {
  const validation = validateTriggerWord(value);
  const placeholders = getProjectFormPlaceholders(modality);
  const hasError = Boolean(validation.error);
  const hasWarnings = !hasError && validation.warnings.length > 0;
  const isEmpty = !value.trim();

  const errorId = `${id}-error`;
  const warningsId = `${id}-warnings`;
  const helperId = `${id}-helper`;

  const describedBy = hasError ? errorId : hasWarnings ? warningsId : helperId;

  return (
    <Field data-invalid={hasError || undefined}>
      <FieldLabel htmlFor={id} className="text-xs">
        Trigger Word <span className="font-normal text-muted-foreground">(optional)</span>
      </FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          name="trigger_word"
          type="text"
          autoFocus={autoFocus}
          disabled={disabled}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholders.triggerWord}
          aria-invalid={hasError}
          aria-describedby={describedBy}
        />
        <InputGroupAddon align="inline-end">
          <Tooltip>
            <TooltipTrigger
              render={
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Generate random trigger word"
                  disabled={disabled}
                  onClick={() => onChange(generateRareTriggerWord(value))}
                />
              }
            >
              <Dices className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Generate rare trigger token</TooltipContent>
          </Tooltip>
        </InputGroupAddon>
      </InputGroup>

      {hasError ? (
        <p
          id={errorId}
          role="status"
          aria-live="polite"
          className="flex items-start gap-1.5 text-[11px] leading-snug text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{validation.error}</span>
        </p>
      ) : hasWarnings ? (
        <div
          id={warningsId}
          className="space-y-1 text-[11px] leading-snug text-amber-600 dark:text-amber-400"
        >
          {validation.warnings.map((warning) => (
            <p key={warning} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      ) : (
        <FieldDescription id={helperId} className="text-[11px]">
          {isEmpty ? emptyHelperText : helperText}
        </FieldDescription>
      )}
    </Field>
  );
}
