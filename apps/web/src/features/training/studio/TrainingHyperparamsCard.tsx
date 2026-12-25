import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { HardwareProfile, OptionCapability, TrainingConfig } from "@/lib/api";
import { DTYPE_OPTIONS, OPTIMIZER_OPTIONS, STEP_PRESETS } from "./trainingConfigHelpers";
import {
  clampLearningRate,
  clampLoraDimension,
  DEFAULT_LEARNING_RATE,
  LEARNING_RATE_STEP,
  LORA_DIMENSION_STEP,
  MAX_LORA_DIMENSION,
  MAX_LEARNING_RATE,
  MIN_LORA_DIMENSION,
  MIN_LEARNING_RATE,
} from "./trainingParamLimits";
import { TrainingNumberInput } from "./TrainingNumberInput";

interface CapabilitySelectFieldProps<T extends string> {
  id: string;
  label: string;
  value: T;
  displayLabel: string;
  options: Array<{ value: T; label: string }>;
  capMap: Map<string, OptionCapability>;
  selectedCap?: OptionCapability;
  warningTag: string;
  disabled: boolean;
  onChange: (value: T) => void;
}

function CapabilitySelectField<T extends string>({
  id,
  label,
  value,
  displayLabel,
  options,
  capMap,
  selectedCap,
  warningTag,
  disabled,
  onChange,
}: CapabilitySelectFieldProps<T>) {
  return (
    <Field>
      <FieldLabel htmlFor={id} className="text-xs">
        {label}
      </FieldLabel>
      <Select value={value} onValueChange={(v) => v && onChange(v as T)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue>{displayLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => {
            const cap = capMap.get(opt.value);
            const tag =
              cap?.support === "unsupported"
                ? " · Unsupported"
                : cap?.support === "warning"
                  ? warningTag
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
      {selectedCap?.reason && (
        <p
          className={`text-[11px] leading-snug ${
            selectedCap.support === "unsupported"
              ? "text-destructive"
              : "text-amber-600 dark:text-amber-400"
          }`}
        >
          {selectedCap.reason}
        </p>
      )}
    </Field>
  );
}

interface TrainingHyperparamsCardProps {
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  recommendedSteps: number;
  selectedBaseModelName?: string;
  hideUnsupported: boolean;
  hardware?: HardwareProfile;
  loraRankMax: number;
  loraAlphaMax: number;
  effectiveOptimizer: NonNullable<TrainingConfig["optimizer"]>;
  effectiveDtype: NonNullable<TrainingConfig["dtype"]>;
  visibleOptimizers: Array<{ value: NonNullable<TrainingConfig["optimizer"]>; label: string }>;
  visibleDtypes: Array<{ value: NonNullable<TrainingConfig["dtype"]>; label: string }>;
  optimizerCapMap: Map<string, OptionCapability>;
  dtypeCapMap: Map<string, OptionCapability>;
  selectedOptimizerCap?: OptionCapability;
  selectedDtypeCap?: OptionCapability;
  headerNotice?: ReactNode;
}

export function TrainingHyperparamsCard({
  config,
  setConfig,
  recommendedSteps,
  selectedBaseModelName,
  hideUnsupported,
  hardware,
  loraRankMax,
  loraAlphaMax,
  effectiveOptimizer,
  effectiveDtype,
  visibleOptimizers,
  visibleDtypes,
  optimizerCapMap,
  dtypeCapMap,
  selectedOptimizerCap,
  selectedDtypeCap,
  headerNotice,
}: TrainingHyperparamsCardProps) {
  const lowVramRig =
    Boolean(hardware) &&
    (hardware?.gpu_vendor === "cpu" ||
      (hardware?.gpu_vendor !== "apple" &&
        (hardware?.vram_total_mb ?? 0) > 0 &&
        (hardware?.vram_total_mb ?? 0) < 14.5 * 1024) ||
      (hardware?.gpu_vendor === "apple" &&
        (hardware?.ram_total_mb ?? 0) > 0 &&
        (hardware?.ram_total_mb ?? 0) < 32 * 1024));
  const autoManageMemory = hideUnsupported && lowVramRig;
  const clampedRank = clampLoraDimension(config.lora_rank ?? 16, loraRankMax);
  const clampedAlpha = clampLoraDimension(config.lora_alpha ?? 16, loraAlphaMax);
  const clampedLearningRate = clampLearningRate(config.learning_rate ?? DEFAULT_LEARNING_RATE);

  const dryRunToggle = {
    id: "opt-dry-run",
    label: "Dry-Run Verification",
    description: "Test crop export, YAML generation, and telemetry without GPU training.",
    checked: Boolean(config.dry_run),
    onChange: (checked: boolean) => setConfig((c) => ({ ...c, dry_run: checked })),
  };

  const memoryToggles: ReadonlyArray<{
    id: string;
    label: string;
    description: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
  }> = [
    {
      id: "opt-quantize",
      label: "Quantize base model",
      description: "4-bit / 8-bit quantization for lower VRAM footprint.",
      checked: Boolean(config.quantize),
      onChange: (checked) => setConfig((c) => ({ ...c, quantize: checked })),
    },
    {
      id: "opt-low-vram",
      label: "Low-VRAM offloading",
      description: "Offload inactive layers to system RAM during training.",
      checked: Boolean(config.low_vram),
      onChange: (checked) => setConfig((c) => ({ ...c, low_vram: checked })),
    },
    {
      id: "opt-grad-ckpt",
      label: "Gradient checkpointing",
      description: "Trades small compute overhead for substantial VRAM savings.",
      checked: Boolean(config.gradient_checkpointing),
      onChange: (checked) => setConfig((c) => ({ ...c, gradient_checkpointing: checked })),
    },
    dryRunToggle,
  ];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm">Hyperparameters &amp; Memory</CardTitle>
          {headerNotice}
        </div>
        <CardDescription className="text-xs">
          Configure LoRA network capacity, learning schedule, and VRAM optimizations.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="train-rank" className="text-xs">
                LoRA Rank (linear)
              </FieldLabel>
              <TrainingNumberInput
                id="train-rank"
                min={MIN_LORA_DIMENSION}
                max={loraRankMax}
                step={LORA_DIMENSION_STEP}
                integer
                value={clampedRank}
                onCommit={(lora_rank) => setConfig((c) => ({ ...c, lora_rank }))}
              />
              {hideUnsupported && loraRankMax < MAX_LORA_DIMENSION && (
                <p className="text-[11px] leading-snug text-muted-foreground">
                  Smart Filter caps Rank at {loraRankMax} for{" "}
                  {selectedBaseModelName ?? "this model"} on detected hardware.
                </p>
              )}
              {lowVramRig && clampedRank > 32 && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
                  Rank &gt;32 increases VRAM usage on ≤12 GB rigs.
                </p>
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor="train-alpha" className="text-xs">
                LoRA Alpha
              </FieldLabel>
              <TrainingNumberInput
                id="train-alpha"
                min={MIN_LORA_DIMENSION}
                max={loraAlphaMax}
                step={LORA_DIMENSION_STEP}
                integer
                value={clampedAlpha}
                onCommit={(lora_alpha) => setConfig((c) => ({ ...c, lora_alpha }))}
              />
              {hideUnsupported && loraAlphaMax < MAX_LORA_DIMENSION && (
                <p className="text-[11px] leading-snug text-muted-foreground">
                  Smart Filter caps Alpha at {loraAlphaMax} for{" "}
                  {selectedBaseModelName ?? "this model"} on detected hardware.
                </p>
              )}
            </Field>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="train-steps" className="text-xs">
                  Total Steps
                </FieldLabel>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, steps: recommendedSteps }))}
                  className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                >
                  Auto ({recommendedSteps})
                </button>
              </div>
              <Input
                id="train-steps"
                type="number"
                min={10}
                max={50000}
                step={1}
                value={config.steps ?? 1000}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((c) => ({
                    ...c,
                    steps: Number.isFinite(val) ? Math.trunc(val) : c.steps,
                  }));
                }}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {STEP_PRESETS.map((preset) => {
                  const active = config.steps === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, steps: preset }))}
                      className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition ${
                        active
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="train-lr" className="text-xs">
                Learning Rate
              </FieldLabel>
              <TrainingNumberInput
                id="train-lr"
                min={MIN_LEARNING_RATE}
                max={MAX_LEARNING_RATE}
                step={LEARNING_RATE_STEP}
                value={clampedLearningRate}
                onCommit={(learning_rate) => setConfig((c) => ({ ...c, learning_rate }))}
              />
            </Field>

            <CapabilitySelectField
              id="train-optimizer"
              label="Optimizer"
              value={effectiveOptimizer}
              displayLabel={
                OPTIMIZER_OPTIONS.find((o) => o.value === effectiveOptimizer)?.label ??
                effectiveOptimizer
              }
              options={visibleOptimizers}
              capMap={optimizerCapMap}
              selectedCap={selectedOptimizerCap}
              warningTag=" · Higher VRAM"
              disabled={hideUnsupported && visibleOptimizers.length <= 1}
              onChange={(optimizer) => setConfig((c) => ({ ...c, optimizer }))}
            />

            <CapabilitySelectField
              id="train-dtype"
              label="Precision"
              value={effectiveDtype}
              displayLabel={
                DTYPE_OPTIONS.find((o) => o.value === effectiveDtype)?.label ?? effectiveDtype
              }
              options={visibleDtypes}
              capMap={dtypeCapMap}
              selectedCap={selectedDtypeCap}
              warningTag=""
              disabled={hideUnsupported && visibleDtypes.length <= 1}
              onChange={(dtype) => setConfig((c) => ({ ...c, dtype }))}
            />
          </div>

          <FieldSeparator />

          {autoManageMemory ? (
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/30 px-3 py-2.5">
                <p className="text-xs font-medium text-foreground">
                  Memory optimizations auto-managed
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {config.quantize && (
                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                      Quantize
                    </Badge>
                  )}
                  {config.low_vram && (
                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                      Low-VRAM offload
                    </Badge>
                  )}
                  {config.gradient_checkpointing && (
                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                      Gradient checkpointing
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">
                  Protected by Smart Filter for detected hardware — switch to Advanced Mode in
                  Settings to override.
                </p>
              </div>
              <Field
                key={dryRunToggle.id}
                orientation="horizontal"
                className="justify-between gap-3 self-center"
              >
                <FieldContent>
                  <FieldLabel htmlFor={dryRunToggle.id} className="text-xs font-medium">
                    {dryRunToggle.label}
                  </FieldLabel>
                  <FieldDescription className="text-xs">
                    {dryRunToggle.description}
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id={dryRunToggle.id}
                  size="sm"
                  checked={dryRunToggle.checked}
                  onCheckedChange={dryRunToggle.onChange}
                />
              </Field>
            </div>
          ) : (
            <div className="grid gap-3.5 sm:grid-cols-2">
              {memoryToggles.map((toggle) => (
                <Field key={toggle.id} orientation="horizontal" className="justify-between gap-3">
                  <FieldContent>
                    <FieldLabel htmlFor={toggle.id} className="text-xs font-medium">
                      {toggle.label}
                    </FieldLabel>
                    <FieldDescription className="text-xs">{toggle.description}</FieldDescription>
                  </FieldContent>
                  <Switch
                    id={toggle.id}
                    size="sm"
                    checked={toggle.checked}
                    onCheckedChange={toggle.onChange}
                  />
                </Field>
              ))}
            </div>
          )}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
