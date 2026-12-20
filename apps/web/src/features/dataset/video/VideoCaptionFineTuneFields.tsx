import { ChevronDown, ChevronRight } from "lucide-react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { HardwareCapabilitiesResponse, KeyframeStrategy } from "@/lib/api";
import {
  VIDEO_CAPTION_MODEL_OPTIONS,
  VIDEO_CAPTION_QUANT_OPTIONS,
  VIDEO_CAPTION_STYLE_OPTIONS,
  type VideoCaptionModel,
  type VideoCaptionModelOption,
  type VideoCaptionQuant,
  type VideoCaptionStyle,
} from "./videoCaptionOptions";

interface VideoCaptionFineTuneFieldsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isRunning: boolean;
  hardware: HardwareCapabilitiesResponse["hardware"] | undefined;
  hideUnsupported: boolean;
  totalHiddenCount: number;
  totalUnsupportedCount: number;
  onOpenSettings?: (scope?: SettingsScope) => void;
  effectiveModel: VideoCaptionModel;
  effectiveQuant: VideoCaptionQuant;
  visibleModels: VideoCaptionModelOption[];
  visibleQuants: Array<{ value: VideoCaptionQuant; label: string }>;
  showQuantField: boolean;
  promptStyle: VideoCaptionStyle;
  samplingStrategy: KeyframeStrategy;
  ignoreTraits: string;
  customPrompt: string;
  useTrimRange: boolean;
  cleanVlmFiller: boolean;
  onModelChange: (model: VideoCaptionModel) => void;
  onQuantChange: (quant: VideoCaptionQuant) => void;
  onPromptStyleChange: (style: VideoCaptionStyle) => void;
  onSamplingStrategyChange: (strategy: KeyframeStrategy) => void;
  onIgnoreTraitsChange: (value: string) => void;
  onCustomPromptChange: (value: string) => void;
  onUseTrimRangeChange: (checked: boolean) => void;
  onCleanVlmFillerChange: (checked: boolean) => void;
}

export function VideoCaptionFineTuneFields({
  open,
  onOpenChange,
  isRunning,
  hardware,
  hideUnsupported,
  totalHiddenCount,
  totalUnsupportedCount,
  onOpenSettings,
  effectiveModel,
  effectiveQuant,
  visibleModels,
  visibleQuants,
  showQuantField,
  promptStyle,
  samplingStrategy,
  ignoreTraits,
  customPrompt,
  useTrimRange,
  cleanVlmFiller,
  onModelChange,
  onQuantChange,
  onPromptStyleChange,
  onSamplingStrategyChange,
  onIgnoreTraitsChange,
  onCustomPromptChange,
  onUseTrimRangeChange,
  onCleanVlmFillerChange,
}: VideoCaptionFineTuneFieldsProps) {
  const activeModelOption = VIDEO_CAPTION_MODEL_OPTIONS.find((o) => o.value === effectiveModel);

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
        <CollapsibleTrigger className="flex cursor-pointer items-center gap-1.5 text-xs font-medium hover:text-foreground">
          {open ? (
            <ChevronDown className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" />
          )}
          <span>Fine-tune Model &amp; Prompt</span>
        </CollapsibleTrigger>
        <HardwareFilterNotice
          variant="inline"
          hardware={hardware}
          hideUnsupported={hideUnsupported}
          hiddenCount={totalHiddenCount}
          unsupportedCount={totalUnsupportedCount}
          onOpenSettings={onOpenSettings}
        />
      </div>

      <CollapsibleContent className="mt-3 space-y-3 rounded-lg border border-border/60 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel>VLM Model</FieldLabel>
            <Select
              value={effectiveModel}
              disabled={isRunning}
              onValueChange={(next) => {
                const match = VIDEO_CAPTION_MODEL_OPTIONS.find((o) => o.value === next);
                if (match) onModelChange(match.value);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue>
                  {activeModelOption ? (
                    <ModelSelectValue
                      name={activeModelOption.name}
                      chips={activeModelOption.chips}
                    />
                  ) : (
                    effectiveModel
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {visibleModels.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    <ModelSelectItemContent name={opt.name} chips={opt.chips} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {showQuantField && (
            <Field>
              <FieldLabel>Quantization</FieldLabel>
              <Select
                value={effectiveQuant}
                disabled={isRunning}
                onValueChange={(next) => {
                  const match = VIDEO_CAPTION_QUANT_OPTIONS.find((o) => o.value === next);
                  if (match) onQuantChange(match.value);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {visibleQuants.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel>Caption Style</FieldLabel>
            <Select
              value={promptStyle}
              disabled={isRunning}
              onValueChange={(next) => {
                const match = VIDEO_CAPTION_STYLE_OPTIONS.find((o) => o.value === next);
                if (match) onPromptStyleChange(match.value);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIDEO_CAPTION_STYLE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Frame Sampling</FieldLabel>
            <Select
              value={samplingStrategy}
              disabled={isRunning}
              onValueChange={(next) => {
                if (next === "uniform" || next === "scene") {
                  onSamplingStrategyChange(next);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="uniform">Uniform spacing</SelectItem>
                <SelectItem value="scene">Scene-aware frames</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="vcap-ignore">Ignore Intrinsic Traits</FieldLabel>
          <Input
            id="vcap-ignore"
            value={ignoreTraits}
            disabled={isRunning}
            placeholder="e.g. red hair, blue jacket, film grain"
            onChange={(e) => onIgnoreTraitsChange(e.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="vcap-prompt">Custom Prompt Override</FieldLabel>
          <Textarea
            id="vcap-prompt"
            rows={3}
            value={customPrompt}
            disabled={isRunning}
            placeholder="Optional custom instruction sent with sampled video frames..."
            onChange={(e) => onCustomPromptChange(e.target.value)}
          />
          <FieldDescription className="text-[11px]">
            Leave empty to use the selected caption style prompt.
          </FieldDescription>
        </Field>

        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox
              checked={useTrimRange}
              disabled={isRunning}
              onCheckedChange={(checked) => onUseTrimRangeChange(checked === true)}
            />
            <span>Respect saved In/Out trim range</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox
              checked={cleanVlmFiller}
              disabled={isRunning}
              onCheckedChange={(checked) => onCleanVlmFillerChange(checked === true)}
            />
            <span>Strip VLM filler phrases</span>
          </label>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
