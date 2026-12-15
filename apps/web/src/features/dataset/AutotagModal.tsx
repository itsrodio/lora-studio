import { Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
  useHardwareCapabilities,
} from "@/hooks/useHardwareCapabilities";
import { type AutotagStartRequest, api, type DatasetItem, type QualitySpeedTier } from "@/lib/api";

interface AutotagModalProps {
  open: boolean;
  datasetId: string;
  defaultTriggerWord: string;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

const MODEL_OPTIONS: Array<{ value: NonNullable<AutotagStartRequest["model"]>; label: string }> = [
  { value: "qwen25vl3b", label: "Qwen2.5-VL-3B (4-bit · Fast 8GB)" },
  { value: "qwen25vl", label: "Qwen2.5-VL-7B (4-bit · Best)" },
  { value: "florence2", label: "Florence-2 (Ultra-Fast · Low VRAM)" },
  { value: "joycaption", label: "JoyCaption Alpha Two" },
  { value: "heuristic", label: "Local Heuristic (Fallback · No AI)" },
];

const QUANT_OPTIONS: Array<{
  value: NonNullable<AutotagStartRequest["quantization"]>;
  label: string;
}> = [
  { value: "4bit", label: "4-bit NF4 (bitsandbytes)" },
  { value: "bf16", label: "bfloat16" },
  { value: "fp16", label: "float16" },
  { value: "none", label: "None (CPU / Full)" },
];

const STYLE_OPTIONS: Array<{
  value: NonNullable<AutotagStartRequest["prompt_style"]>;
  label: string;
}> = [
  { value: "detailed", label: "Detailed Natural (Flux / SD3.5)" },
  { value: "booru_tags", label: "Comma Tags (SDXL)" },
  { value: "concise", label: "Concise One-Sentence" },
];

export function AutotagModal({
  open,
  datasetId,
  defaultTriggerWord,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: AutotagModalProps) {
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>("quality");
  const [manualModel, setManualModel] = useState<AutotagStartRequest["model"] | null>(null);
  const [manualQuant, setManualQuant] = useState<AutotagStartRequest["quantization"] | null>(null);
  const [promptStyle, setPromptStyle] = useState<AutotagStartRequest["prompt_style"]>("detailed");
  const [triggerWord, setTriggerWord] = useState(defaultTriggerWord);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [cleanVlmFiller, setCleanVlmFiller] = useState(true);
  const [ignoreTraits, setIgnoreTraits] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);

  const activeProfile = useMemo(
    () => capabilities?.dataset.autotag_profiles?.find((p) => p.tier === qualityTier) ?? null,
    [capabilities, qualityTier],
  );

  const modelCapMap = useMemo(
    () => indexCapabilities(capabilities?.dataset.autotag_models),
    [capabilities],
  );
  const filteredModels = useMemo(
    () => filterOptionsByCapability(MODEL_OPTIONS, modelCapMap, hideUnsupported),
    [hideUnsupported, modelCapMap],
  );

  const desiredModel = (manualModel ?? activeProfile?.model ?? "qwen25vl3b") as NonNullable<
    AutotagStartRequest["model"]
  >;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as NonNullable<AutotagStartRequest["model"]>;

  const quantCapMap = useMemo(
    () =>
      indexCapabilities(
        capabilities?.dataset.autotag_model_quantizations?.[effectiveModel] ??
          capabilities?.dataset.autotag_quantizations,
      ),
    [capabilities, effectiveModel],
  );
  const filteredQuants = useMemo(
    () => filterOptionsByCapability(QUANT_OPTIONS, quantCapMap, hideUnsupported),
    [hideUnsupported, quantCapMap],
  );

  const desiredQuant = (manualQuant ??
    (activeProfile && activeProfile.model === effectiveModel ? activeProfile.quantization : null) ??
    pickRecommendedOption(filteredQuants.visible, quantCapMap) ??
    "4bit") as NonNullable<AutotagStartRequest["quantization"]>;

  const effectiveQuant = (
    filteredQuants.visible.some((o) => o.value === desiredQuant)
      ? desiredQuant
      : (pickRecommendedOption(filteredQuants.visible, quantCapMap) ?? desiredQuant)
  ) as NonNullable<AutotagStartRequest["quantization"]>;

  const selectedModelCap = modelCapMap.get(effectiveModel);
  const selectedQuantCap = quantCapMap.get(effectiveQuant);
  const showQuantField = !hideUnsupported || effectiveModel !== "heuristic";
  const totalHiddenCount =
    filteredModels.hiddenCount + (effectiveModel !== "heuristic" ? filteredQuants.hiddenCount : 0);
  const totalUnsupportedCount =
    filteredModels.unsupportedCount +
    (effectiveModel !== "heuristic" ? filteredQuants.unsupportedCount : 0);

  const handleTierChange = (nextTier: QualitySpeedTier) => {
    setQualityTier(nextTier);
    setManualModel(null);
    setManualQuant(null);
  };

  const {
    jobStatus,
    setJobStatus,
    runtimeReady: vlmReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/autotag/stream`,
    getStatus: api.getAutotagStatus,
    stopJob: api.stopAutotag,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.transformers_installed),
    onItemUpdated,
    onCompleted,
    pollStatusOnStreamError: true,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setTriggerWord(defaultTriggerWord);
      setError(null);
    }
  }

  const handleStart = async () => {
    setError(null);
    try {
      const status = await api.startAutotag(datasetId, {
        model: effectiveModel,
        quantization: effectiveQuant,
        prompt_style: promptStyle,
        overwrite_existing: overwriteExisting,
        trigger_word: triggerWord,
        clean_vlm_filler: cleanVlmFiller,
        ignore_traits: ignoreTraits.trim() || undefined,
        custom_prompt: customPrompt.trim() || undefined,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start auto-tagging");
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed";
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = effectiveModel !== "heuristic" && vlmReady === false;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>VLM Auto-Tagging Worker</DialogTitle>
          <DialogDescription>
            Runs in an isolated Python subprocess so 100% of GPU VRAM is freed immediately when
            done.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {hideUnsupported && (
            <QualitySpeedControl
              compact
              value={qualityTier}
              onChange={handleTierChange}
              description={activeProfile?.description}
              hardware={capabilities?.hardware}
              disabled={isRunning}
            />
          )}

          <HardwareFilterNotice
            compact
            hardware={capabilities?.hardware}
            hideUnsupported={hideUnsupported}
            hiddenCount={totalHiddenCount}
            unsupportedCount={totalUnsupportedCount}
            onOpenSettings={onOpenSettings}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className={showQuantField ? undefined : "sm:col-span-2"}>
              <FieldLabel htmlFor="autotag-model" className="text-xs text-muted-foreground">
                Vision-Language Model
              </FieldLabel>
              <Select
                value={effectiveModel}
                onValueChange={(v) => {
                  if (v) {
                    setManualModel(v as AutotagStartRequest["model"]);
                    setManualQuant(null);
                  }
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="autotag-model" className="w-full">
                  <SelectValue>
                    {MODEL_OPTIONS.find((o) => o.value === effectiveModel)?.label ?? effectiveModel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {filteredModels.visible.map((opt) => {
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
                    if (v) setManualQuant(v as AutotagStartRequest["quantization"]);
                  }}
                  disabled={
                    isRunning ||
                    effectiveModel === "heuristic" ||
                    (hideUnsupported && filteredQuants.visible.length <= 1)
                  }
                >
                  <SelectTrigger id="autotag-quant" className="w-full">
                    <SelectValue>
                      {QUANT_OPTIONS.find((o) => o.value === effectiveQuant)?.label ??
                        effectiveQuant}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {filteredQuants.visible.map((opt) => {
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
                  if (v) setPromptStyle(v as AutotagStartRequest["prompt_style"]);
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
                onChange={(e) => setTriggerWord(e.target.value)}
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
                onChange={(e) => setIgnoreTraits(e.target.value)}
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
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="Leave blank for default LoRA prompt"
                disabled={
                  isRunning || effectiveModel === "heuristic" || effectiveModel === "florence2"
                }
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-4 text-xs">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autotag-clean-filler"
                checked={cleanVlmFiller}
                onCheckedChange={(checked) => setCleanVlmFiller(checked === true)}
                disabled={isRunning}
              />
              <FieldLabel
                htmlFor="autotag-clean-filler"
                className="cursor-pointer text-xs font-normal"
              >
                Auto-strip VLM filler phrases (&ldquo;In this image...&rdquo;)
              </FieldLabel>
            </Field>
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autotag-overwrite"
                checked={overwriteExisting}
                onCheckedChange={(checked) => setOverwriteExisting(checked === true)}
                disabled={isRunning}
              />
              <FieldLabel
                htmlFor="autotag-overwrite"
                className="cursor-pointer text-xs font-normal"
              >
                Overwrite existing captions
              </FieldLabel>
            </Field>
            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="autotag-selected"
                  checked={onlySelected}
                  onCheckedChange={(checked) => setOnlySelected(checked === true)}
                  disabled={isRunning}
                />
                <FieldLabel
                  htmlFor="autotag-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="PyTorch CUDA + Transformers runtime not installed yet"
              description={
                <p>
                  Install an isolated Python 3.12 ML environment (PyTorch CUDA, Transformers,
                  bitsandbytes 4-bit) via <code>uv</code> to run GPU VLM captioning.
                </p>
              }
              installStatus={installStatus}
              isInstalling={isInstalling}
              installButtonLabel="Install VLM Runtime (PyTorch CUDA + 4-bit)"
              installingButtonLabel="Installing PyTorch CUDA + VLM..."
              onInstall={() => void handleInstallRuntime("Failed to start VLM runtime install")}
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && (
            <WorkerJobProgressCard
              jobStatus={jobStatus}
              runningIndicatorClass="[&_[data-slot=progress-indicator]]:bg-sky-500"
              onOpenSettings={onOpenSettings ? () => onOpenSettings("huggingface") : undefined}
            />
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <WorkerModalFooter
          isRunning={isRunning}
          isCompleted={isCompleted}
          startDisabled={isInstalling || needsRuntime}
          startIcon={<Sparkles className="size-3.5" />}
          startLabel="Start Auto-Tagging"
          stopLabel="Stop & Release VRAM"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
