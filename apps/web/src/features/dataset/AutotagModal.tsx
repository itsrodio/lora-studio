import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { type AutotagStartRequest, api, type DatasetItem } from "@/lib/api";

interface AutotagModalProps {
  open: boolean;
  datasetId: string;
  defaultTriggerWord: string;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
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
  const [model, setModel] = useState<AutotagStartRequest["model"]>("qwen25vl3b");
  const [quantization, setQuantization] = useState<AutotagStartRequest["quantization"]>("4bit");
  const [promptStyle, setPromptStyle] = useState<AutotagStartRequest["prompt_style"]>("detailed");
  const [triggerWord, setTriggerWord] = useState(defaultTriggerWord);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [cleanVlmFiller, setCleanVlmFiller] = useState(true);
  const [ignoreTraits, setIgnoreTraits] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);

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
        model,
        quantization,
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
  const needsRuntime = model !== "heuristic" && vlmReady === false;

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
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="autotag-model" className="text-xs text-muted-foreground">
                Vision-Language Model
              </FieldLabel>
              <Select
                value={model}
                onValueChange={(v) => {
                  if (v) setModel(v as AutotagStartRequest["model"]);
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="autotag-model" className="w-full">
                  <SelectValue>
                    {MODEL_OPTIONS.find((o) => o.value === model)?.label ?? model}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {MODEL_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="autotag-quant" className="text-xs text-muted-foreground">
                Quantization
              </FieldLabel>
              <Select
                value={quantization}
                onValueChange={(v) => {
                  if (v) setQuantization(v as AutotagStartRequest["quantization"]);
                }}
                disabled={isRunning || model === "heuristic"}
              >
                <SelectTrigger id="autotag-quant" className="w-full">
                  <SelectValue>
                    {QUANT_OPTIONS.find((o) => o.value === quantization)?.label ?? quantization}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {QUANT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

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
                disabled={isRunning || model === "heuristic"}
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
                disabled={isRunning || model === "heuristic" || model === "florence2"}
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
                  Install an isolated Python 3.12 ML environment (PyTorch CUDA 12.4, Transformers,
                  bitsandbytes 4-bit) via <code>uv</code>, or switch to{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    onClick={() => setModel("heuristic")}
                    className="h-auto p-0 text-xs underline"
                  >
                    Local Heuristic
                  </Button>{" "}
                  for instant offline tagging.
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
              onOpenSettings={onOpenSettings}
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
