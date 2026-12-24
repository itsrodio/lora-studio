import { cn } from "cn";
import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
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
import { pickFirstVisibleModel } from "@/features/dataset/modelOptionHelpers";
import {
  readDatasetWorkerPrefs,
  writeDatasetWorkerPrefs,
} from "@/features/dataset/workerPrefsStorage";
import {
  WorkerEmptyTargetsNotice,
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import { filterWorkerScopeItems } from "@/features/dataset/workerScopeHelpers";
import { WorkerTaskPresets } from "@/features/dataset/WorkerTaskPresets";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { useHardwareCapabilities } from "@/hooks/useHardwareCapabilities";
import { type AutotagStartRequest, api, type DatasetItem, type QualitySpeedTier } from "@/lib/api";
import { AutotagFormFields } from "./autotag/AutotagFormFields";
import { persistMissingProjectTrigger } from "./persistProjectTrigger";
import {
  AUTOTAG_TASK_PRESETS,
  type AutotagTaskPresetId,
  isWd14Model,
  resolveAutotagCapabilities,
} from "./autotag/autotagOptions";

interface AutotagModalProps {
  open: boolean;
  datasetId: string;
  items?: DatasetItem[];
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
  items = [],
  defaultTriggerWord,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: AutotagModalProps) {
  const savedPrefs = useMemo(() => readDatasetWorkerPrefs(datasetId).autotag, [datasetId]);
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>(
    savedPrefs?.qualityTier ?? "quality",
  );
  const [manualModel, setManualModel] = useState<AutotagStartRequest["model"] | null>(
    savedPrefs?.manualModel ?? null,
  );
  const [manualQuant, setManualQuant] = useState<AutotagStartRequest["quantization"] | null>(
    savedPrefs?.manualQuant ?? null,
  );
  const [promptStyle, setPromptStyle] = useState<AutotagStartRequest["prompt_style"]>(
    savedPrefs?.promptStyle ?? "detailed",
  );
  const [triggerWord, setTriggerWord] = useState(defaultTriggerWord);
  const [overwriteExisting, setOverwriteExisting] = useState(
    savedPrefs?.overwriteExisting ?? false,
  );
  const [cleanVlmFiller, setCleanVlmFiller] = useState(savedPrefs?.cleanVlmFiller ?? true);
  const [ignoreTraits, setIgnoreTraits] = useState(savedPrefs?.ignoreTraits ?? "");
  const [customPrompt, setCustomPrompt] = useState(savedPrefs?.customPrompt ?? "");
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [activePresetId, setActivePresetId] = useState<AutotagTaskPresetId | null>(
    savedPrefs?.activePresetId ?? null,
  );
  const [fineTuneOverride, setFineTuneOverride] = useState<boolean | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [wd14GeneralThreshold, setWd14GeneralThreshold] = useState(
    savedPrefs?.wd14GeneralThreshold ?? 0.35,
  );
  const [wd14CharacterThreshold, setWd14CharacterThreshold] = useState(
    savedPrefs?.wd14CharacterThreshold ?? 0.85,
  );
  const [wd14ReplaceUnderscores, setWd14ReplaceUnderscores] = useState(
    savedPrefs?.wd14ReplaceUnderscores ?? true,
  );
  const [wd14IncludeCharacterTags, setWd14IncludeCharacterTags] = useState(
    savedPrefs?.wd14IncludeCharacterTags ?? true,
  );
  const [wd14IncludeRatingTags, setWd14IncludeRatingTags] = useState(
    savedPrefs?.wd14IncludeRatingTags ?? false,
  );

  useEffect(() => {
    writeDatasetWorkerPrefs(datasetId, {
      autotag: {
        qualityTier,
        activePresetId,
        manualModel,
        manualQuant,
        promptStyle,
        cleanVlmFiller,
        ignoreTraits,
        customPrompt,
        overwriteExisting,
        wd14GeneralThreshold,
        wd14CharacterThreshold,
        wd14ReplaceUnderscores,
        wd14IncludeCharacterTags,
        wd14IncludeRatingTags,
      },
    });
  }, [
    activePresetId,
    cleanVlmFiller,
    customPrompt,
    datasetId,
    ignoreTraits,
    manualModel,
    manualQuant,
    overwriteExisting,
    promptStyle,
    qualityTier,
    wd14CharacterThreshold,
    wd14GeneralThreshold,
    wd14IncludeCharacterTags,
    wd14IncludeRatingTags,
    wd14ReplaceUnderscores,
  ]);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);
  const fineTuneOpen = fineTuneOverride ?? !hideUnsupported;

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

  const hasVlmOption = resolved.filteredModels.visible.some((o) => o.group === "vlm");
  const hasBooruOption = resolved.filteredModels.visible.some((o) => o.group === "booru");

  const handleTierChange = (nextTier: QualitySpeedTier) => {
    setQualityTier(nextTier);
    setManualModel(null);
    setManualQuant(null);
    setActivePresetId(null);
  };

  const handleModeChange = (mode: "vlm" | "booru") => {
    setManualQuant(null);
    if (mode === "booru") {
      const next = pickFirstVisibleModel(
        ["wd14_eva02", "wd14_swinv2"],
        resolved.filteredModels.visible,
      );
      if (next) setManualModel(next);
      setPromptStyle("booru_tags");
      if (activePresetId && activePresetId !== "anime_booru") {
        setActivePresetId(null);
      }
      return;
    }

    const profileModel =
      resolved.activeProfile && !isWd14Model(resolved.activeProfile.model)
        ? (resolved.activeProfile.model as NonNullable<AutotagStartRequest["model"]>)
        : null;
    const preferredVlm: NonNullable<AutotagStartRequest["model"]>[] = [
      ...(profileModel ? [profileModel] : []),
      "qwen25vl",
      "qwen25vl3b",
      "joycaption_beta1",
      "florence2",
    ];
    const next = pickFirstVisibleModel(preferredVlm, resolved.filteredModels.visible);
    if (next) setManualModel(next);
    if (promptStyle === "booru_tags") {
      setPromptStyle("detailed");
    }
    if (activePresetId === "anime_booru") {
      setActivePresetId(null);
    }
  };

  const handleSelectTaskPreset = (id: AutotagTaskPresetId) => {
    if (activePresetId === id) {
      setActivePresetId(null);
      setCustomPrompt("");
      return;
    }
    const preset = AUTOTAG_TASK_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(id);
    setPromptStyle(preset.promptStyle);
    setCustomPrompt(preset.customPrompt);
    const currentIsCompatible =
      preset.mode === "booru"
        ? isWd14Model(resolved.effectiveModel)
        : !isWd14Model(resolved.effectiveModel) &&
          resolved.effectiveModel !== "florence2" &&
          resolved.effectiveModel !== "heuristic";
    if (!currentIsCompatible) {
      const next = pickFirstVisibleModel(preset.preferredModels, resolved.filteredModels.visible);
      if (next) {
        setManualModel(next);
        setManualQuant(null);
      }
    }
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
      setFineTuneOverride(null);
      setError(null);
    }
  }

  const clearEmptyStatus = () => {
    setJobStatus((prev) => (prev?.status === "completed" && prev.total === 0 ? null : prev));
  };

  const scopeItems = useMemo(
    () => filterWorkerScopeItems(items, onlySelected, selectedIds),
    [items, onlySelected, selectedIds],
  );

  const targetCount = overwriteExisting
    ? scopeItems.length
    : scopeItems.filter((it) => !it.caption.trim()).length;
  const noMatchingTargets = items.length > 0 && targetCount === 0;

  const handleStart = async () => {
    if (isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startAutotag(datasetId, {
        model: resolved.effectiveModel,
        quantization: resolved.effectiveQuant,
        prompt_style: promptStyle,
        overwrite_existing: overwriteExisting,
        trigger_word: triggerWord,
        clean_vlm_filler: cleanVlmFiller,
        ignore_traits: ignoreTraits.trim() || undefined,
        custom_prompt: resolved.isWd14 ? undefined : customPrompt.trim() || undefined,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
        wd14_general_threshold: wd14GeneralThreshold,
        wd14_character_threshold: wd14CharacterThreshold,
        wd14_replace_underscores: wd14ReplaceUnderscores,
        wd14_include_character_tags: wd14IncludeCharacterTags,
        wd14_include_rating_tags: wd14IncludeRatingTags,
      });
      setJobStatus(status);
      await persistMissingProjectTrigger(datasetId, defaultTriggerWord, triggerWord);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start auto-tagging");
    } finally {
      setIsStarting(false);
    }
  };

  const imageTheme = getModalityTheme("image");
  const isRunning = jobStatus?.status === "running";
  const isEmptyJobStatus = jobStatus?.status === "completed" && jobStatus.total === 0;
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = resolved.effectiveModel !== "heuristic" && vlmReady === false;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className={cn("size-4", imageTheme.iconClass)} aria-hidden="true" />
            VLM Auto-Tagging Worker
          </DialogTitle>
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

          <WorkerTaskPresets
            presets={AUTOTAG_TASK_PRESETS}
            activePresetId={activePresetId}
            onSelect={handleSelectTaskPreset}
            disabled={isRunning}
          />

          <AutotagFormFields
            isRunning={isRunning}
            hideUnsupported={hideUnsupported}
            showQuantField={resolved.showQuantField}
            isWd14={resolved.isWd14}
            fineTuneOpen={fineTuneOpen}
            onFineTuneOpenChange={setFineTuneOverride}
            hasVlmOption={hasVlmOption}
            hasBooruOption={hasBooruOption}
            onModeChange={handleModeChange}
            filterNotice={
              <HardwareFilterNotice
                variant="inline"
                hardware={capabilities?.hardware}
                hideUnsupported={hideUnsupported}
                hiddenCount={resolved.totalHiddenCount}
                unsupportedCount={resolved.totalUnsupportedCount}
                onOpenSettings={onOpenSettings}
              />
            }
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
            projectHasTrigger={Boolean(defaultTriggerWord.trim())}
            ignoreTraits={ignoreTraits}
            customPrompt={customPrompt}
            cleanVlmFiller={cleanVlmFiller}
            overwriteExisting={overwriteExisting}
            onlySelected={onlySelected}
            selectedCount={selectedIds.length}
            wd14GeneralThreshold={wd14GeneralThreshold}
            wd14CharacterThreshold={wd14CharacterThreshold}
            wd14ReplaceUnderscores={wd14ReplaceUnderscores}
            wd14IncludeCharacterTags={wd14IncludeCharacterTags}
            wd14IncludeRatingTags={wd14IncludeRatingTags}
            onModelChange={(model) => {
              setManualModel(model);
              setManualQuant(null);
            }}
            onQuantChange={setManualQuant}
            onPromptStyleChange={setPromptStyle}
            onTriggerWordChange={setTriggerWord}
            onIgnoreTraitsChange={setIgnoreTraits}
            onCustomPromptChange={(value) => {
              setCustomPrompt(value);
              setActivePresetId(null);
            }}
            onCleanVlmFillerChange={setCleanVlmFiller}
            onOverwriteExistingChange={(next) => {
              setOverwriteExisting(next);
              clearEmptyStatus();
            }}
            onOnlySelectedChange={(next) => {
              setOnlySelected(next);
              clearEmptyStatus();
            }}
            onWd14GeneralThresholdChange={setWd14GeneralThreshold}
            onWd14CharacterThresholdChange={setWd14CharacterThreshold}
            onWd14ReplaceUnderscoresChange={setWd14ReplaceUnderscores}
            onWd14IncludeCharacterTagsChange={setWd14IncludeCharacterTags}
            onWd14IncludeRatingTagsChange={setWd14IncludeRatingTags}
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

          {!isRunning && noMatchingTargets && (
            <WorkerEmptyTargetsNotice
              message={
                scopeItems.length === 0
                  ? "No active (non-excluded) images in the current selection."
                  : `All ${scopeItems.length} ${onlySelected ? "selected" : "active"} image(s) already have captions.`
              }
              actionLabel={
                scopeItems.length > 0 && !overwriteExisting ? "Overwrite existing" : undefined
              }
              onAction={
                scopeItems.length > 0 && !overwriteExisting
                  ? () => {
                      setOverwriteExisting(true);
                      clearEmptyStatus();
                    }
                  : undefined
              }
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && !(isEmptyJobStatus && noMatchingTargets) && (
            <WorkerJobProgressCard
              jobStatus={jobStatus}
              runningIndicatorClass={imageTheme.progressIndicatorClass}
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
          isStarting={isStarting}
          startDisabled={isInstalling || needsRuntime || noMatchingTargets}
          startIcon={<Sparkles className="size-3.5" />}
          startLabel={
            targetCount > 0 ? `Start Auto-Tagging (${targetCount})` : "Start Auto-Tagging"
          }
          runAgainLabel={targetCount > 0 ? `Run Again (${targetCount})` : "Run Again"}
          stopLabel="Stop & Release VRAM"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
