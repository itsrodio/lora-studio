import type { Dispatch, SetStateAction } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { TrainingConfig } from "@/lib/api";

interface TrainingSamplesCardProps {
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  effectivePromptsText: string;
  customPromptsText: string | null;
  onPromptsChange: (value: string | null) => void;
  defaultToolkitPath?: string | null;
}

export function TrainingSamplesCard({
  config,
  setConfig,
  effectivePromptsText,
  customPromptsText,
  onPromptsChange,
  defaultToolkitPath,
}: TrainingSamplesCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Validation Samples &amp; Engine</CardTitle>
        <CardDescription className="text-xs">
          Preview prompts rendered periodically to spot overfitting early.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          <Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor="train-prompts" className="text-xs">
                Validation Sample Prompts (one per line)
              </FieldLabel>
              <div className="flex items-center gap-2">
                {config.trigger_word?.trim() && (
                  <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[10px]">
                    trigger: {config.trigger_word.trim()}
                  </Badge>
                )}
                {customPromptsText !== null && (
                  <button
                    type="button"
                    onClick={() => onPromptsChange(null)}
                    className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                  >
                    Reset defaults
                  </button>
                )}
              </div>
            </div>
            <Textarea
              id="train-prompts"
              rows={3}
              value={effectivePromptsText}
              onChange={(e) => onPromptsChange(e.target.value)}
              className="text-xs"
            />
            {config.trigger_word?.trim() ? (
              <FieldDescription className="text-[11px]">
                Trigger word <code>{config.trigger_word.trim()}</code> is synced from the dataset
                and automatically prepended to any prompt line that omits it.
              </FieldDescription>
            ) : (
              <FieldDescription className="text-[11px]">
                Set a Trigger Word above (or in your dataset) to include it in validation samples
                automatically.
              </FieldDescription>
            )}
          </Field>

          <Field>
            <FieldLabel htmlFor="train-toolkit-path" className="text-xs">
              Custom ostris/ai-toolkit Path (optional)
            </FieldLabel>
            <Input
              id="train-toolkit-path"
              type="text"
              value={config.ai_toolkit_path ?? ""}
              onChange={(e) =>
                setConfig((c) => ({ ...c, ai_toolkit_path: e.target.value || undefined }))
              }
              placeholder={defaultToolkitPath ?? "C:\\ml\\ai-toolkit"}
              className="font-mono text-xs"
            />
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
