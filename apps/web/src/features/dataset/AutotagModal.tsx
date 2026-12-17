import { Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import {
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { useHardwareCapabilities } from "@/hooks/useHardwareCapabilities";
import { type AutotagStartRequest, api, type DatasetItem, type QualitySpeedTier } from "@/lib/api";
import { AutotagFormFields } from "./autotag/AutotagFormFields";
import { resolveAutotagCapabilities } from "./autotag/autotagOptions";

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

  const resolved = useMemo(
    () =>
      resolveAutotagCapabilities({
        capabilities,
        hideUnsupported,
        qualityTier,
        manualModel,
        manualQuant,
      }),
    [capabilities, hideUnsupported, manualModel, manualQuant, qualityTier],
  );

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
  const [prevDefaultTriggerWord, setPrevDefaultTriggerWord] = useState(defaultTriggerWord);
  if (open !== prevOpen || defaultTriggerWord !== prevDefaultTriggerWord) {
    setPrevOpen(open);
    setPrevDefaultTriggerWord(defaultTriggerWord);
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
        model: resolved.effectiveModel,
        quantization: resolved.effectiveQuant,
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
  const needsRuntime = resolved.effectiveModel !== "heuristic" && vlmReady === false;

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
              description={resolved.activeProfile?.description}
              hardware={capabilities?.hardware}
              disabled={isRunning}
            />
          )}

          <HardwareFilterNotice
            compact
            hardware={capabilities?.hardware}
            hideUnsupported={hideUnsupported}
            hiddenCount={resolved.totalHiddenCount}
            unsupportedCount={resolved.totalUnsupportedCount}
            onOpenSettings={onOpenSettings}
          />

          <AutotagFormFields
            isRunning={isRunning}
            hideUnsupported={hideUnsupported}
            showQuantField={resolved.showQuantField}
            effectiveModel={resolved.effectiveModel}
            effectiveQuant={resolved.effectiveQuant}
            visibleModels={resolved.filteredModels.visible}
            visibleQuants={resolved.filteredQuants.visible}
            modelCapMap={resolved.modelCapMap}
            quantCapMap={resolved.quantCapMap}
            selectedModelCap={resolved.selectedModelCap}
            selectedQuantCap={resolved.selectedQuantCap}
            promptStyle={promptStyle}
            triggerWord={triggerWord}
            ignoreTraits={ignoreTraits}
            customPrompt={customPrompt}
            cleanVlmFiller={cleanVlmFiller}
            overwriteExisting={overwriteExisting}
            onlySelected={onlySelected}
            selectedCount={selectedIds.length}
            onModelChange={(model) => {
              setManualModel(model);
              setManualQuant(null);
            }}
            onQuantChange={setManualQuant}
            onPromptStyleChange={setPromptStyle}
            onTriggerWordChange={setTriggerWord}
            onIgnoreTraitsChange={setIgnoreTraits}
            onCustomPromptChange={setCustomPrompt}
            onCleanVlmFillerChange={setCleanVlmFiller}
            onOverwriteExistingChange={setOverwriteExisting}
            onOnlySelectedChange={setOnlySelected}
          />

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="PyTorch GPU + Transformers runtime not installed yet"
              description={
                <p>
                  Install an isolated Python 3.12 ML environment (PyTorch CUDA/ROCm, Transformers,
                  VLM helpers) via <code>uv</code> to run GPU VLM captioning.
                </p>
              }
              installStatus={installStatus}
              isInstalling={isInstalling}
              installButtonLabel="Install VLM Runtime (PyTorch + VLM)"
              installingButtonLabel="Installing PyTorch + VLM..."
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
