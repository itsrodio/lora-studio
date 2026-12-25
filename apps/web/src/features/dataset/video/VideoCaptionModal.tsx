import { cn } from "cn";
import { Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { persistMissingProjectTrigger } from "@/features/dataset/persistProjectTrigger";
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
import { api, type DatasetItem, type KeyframeStrategy, type QualitySpeedTier } from "@/lib/api";
import { VideoCaptionFineTuneFields } from "./VideoCaptionFineTuneFields";
import {
  resolveVideoCaptionCapabilities,
  VIDEO_CAPTION_PRESETS,
  type VideoCaptionModel,
  type VideoCaptionPresetId,
  type VideoCaptionQuant,
  type VideoCaptionStyle,
} from "./videoCaptionOptions";

const FRAME_COUNT_OPTIONS = [4, 6, 8] as const;

interface VideoCaptionModalProps {
  open: boolean;
  datasetId: string;
  items: DatasetItem[];
  defaultTriggerWord: string;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onOpenSettings?: (scope?: SettingsScope) => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

export function VideoCaptionModal({
  open,
  datasetId,
  items,
  defaultTriggerWord,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onOpenSettings,
  onItemUpdated,
  onCompleted,
}: VideoCaptionModalProps) {
  const [qualityTier, setQualityTier] = useState<QualitySpeedTier>("quality");
  const [manualModel, setManualModel] = useState<VideoCaptionModel | null>(null);
  const [manualQuant, setManualQuant] = useState<VideoCaptionQuant | null>(null);
  const [promptStyle, setPromptStyle] = useState<VideoCaptionStyle>("detailed");
  const [frameCount, setFrameCount] = useState(6);
  const [samplingStrategy, setSamplingStrategy] = useState<KeyframeStrategy>("uniform");
  const [useTrimRange, setUseTrimRange] = useState(true);
  const [triggerWord, setTriggerWord] = useState(defaultTriggerWord);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [cleanVlmFiller, setCleanVlmFiller] = useState(true);
  const [ignoreTraits, setIgnoreTraits] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [activePresetId, setActivePresetId] = useState<VideoCaptionPresetId | null>(null);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [fineTuneOverride, setFineTuneOverride] = useState<boolean | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const { capabilities, hideUnsupported } = useHardwareCapabilities(open);
  const fineTuneOpen = fineTuneOverride ?? !hideUnsupported;

  const resolved = useMemo(
    () =>
      resolveVideoCaptionCapabilities({
        capabilities,
        hideUnsupported,
        qualityTier,
        manualModel,
        manualQuant,
      }),
    [capabilities, hideUnsupported, manualModel, manualQuant, qualityTier],
  );

  const {
    jobStatus,
    setJobStatus,
    systemInfo,
    runtimeReady: vlmReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/video-caption/stream`,
    getStatus: api.getVideoCaptionStatus,
    stopJob: api.stopVideoCaption,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.transformers_installed),
    onItemUpdated,
    onCompleted,
    pollStatusOnStreamError: true,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  const [prevTrigger, setPrevTrigger] = useState(defaultTriggerWord);
  if (open !== prevOpen || defaultTriggerWord !== prevTrigger) {
    setPrevOpen(open);
    setPrevTrigger(defaultTriggerWord);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setTriggerWord(defaultTriggerWord);
      setFineTuneOverride(null);
      setError(null);
    }
  }

  const scopeItems = useMemo(
    () =>
      filterWorkerScopeItems(items, onlySelected, selectedIds).filter(
        (it) => it.media_type === "video",
      ),
    [items, onlySelected, selectedIds],
  );
  const targetCount = overwriteExisting
    ? scopeItems.length
    : scopeItems.filter((it) => !it.caption.trim()).length;
  const noMatchingTargets = items.length > 0 && targetCount === 0;

  const ffmpegAvailable = systemInfo ? Boolean(systemInfo.environment.ffmpeg_available) : null;
  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = resolved.effectiveModel !== "heuristic" && vlmReady === false;

  const handleSelectPreset = (id: VideoCaptionPresetId) => {
    if (activePresetId === id) {
      setActivePresetId(null);
      setCustomPrompt("");
      return;
    }
    const preset = VIDEO_CAPTION_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(id);
    setPromptStyle(preset.promptStyle);
    setCustomPrompt(preset.customPrompt);
  };

  const handleStart = async () => {
    if (isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startVideoCaption(datasetId, {
        model: resolved.effectiveModel,
        quantization: resolved.effectiveQuant,
        prompt_style: promptStyle,
        frame_count: frameCount,
        sampling_strategy: samplingStrategy,
        use_trim_range: useTrimRange,
        overwrite_existing: overwriteExisting,
        trigger_word: triggerWord,
        clean_vlm_filler: cleanVlmFiller,
        ignore_traits: ignoreTraits.trim() || undefined,
        custom_prompt: customPrompt.trim() || undefined,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      await persistMissingProjectTrigger(datasetId, defaultTriggerWord, triggerWord);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start video captioning");
    } finally {
      setIsStarting(false);
    }
  };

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
            <Sparkles
              className={cn("size-4", getModalityTheme("video").iconClass)}
              aria-hidden="true"
            />
            Video Captioning Worker
          </DialogTitle>
          <DialogDescription>
            Samples ordered frames from each clip and captions subject, scene, and motion in an
            isolated subprocess.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {ffmpegAvailable === false && (
            <Alert variant="destructive">
              <AlertTitle className="text-xs">FFmpeg is not available</AlertTitle>
              <AlertDescription className="text-xs">
                Install FFmpeg or repair backend dependencies to sample frames from video clips.
              </AlertDescription>
            </Alert>
          )}

          {hideUnsupported && (
            <QualitySpeedControl
              compact
              value={qualityTier}
              onChange={(nextTier) => {
                setQualityTier(nextTier);
                setManualModel(null);
                setManualQuant(null);
                setActivePresetId(null);
              }}
              description={resolved.activeProfile?.description}
              hardware={capabilities?.hardware}
              disabled={isRunning}
            />
          )}

          <WorkerTaskPresets
            presets={VIDEO_CAPTION_PRESETS}
            activePresetId={activePresetId}
            onSelect={handleSelectPreset}
            disabled={isRunning}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="vcap-trigger">Trigger Word</FieldLabel>
              <Input
                id="vcap-trigger"
                value={triggerWord}
                disabled={isRunning}
                placeholder="e.g. vtok"
                onChange={(e) => setTriggerWord(e.target.value)}
              />
              {!defaultTriggerWord.trim() && (
                <FieldDescription className="text-[11px]">
                  Optional. Entering a trigger word here also saves it to project settings.
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel>Frames per Clip</FieldLabel>
              <div className="flex items-center gap-1.5">
                {FRAME_COUNT_OPTIONS.map((cnt) => (
                  <Button
                    key={cnt}
                    type="button"
                    size="sm"
                    variant={frameCount === cnt ? "default" : "outline"}
                    disabled={isRunning}
                    onClick={() => setFrameCount(cnt)}
                    className="flex-1 tabular-nums"
                  >
                    {cnt} frames
                  </Button>
                ))}
              </div>
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={overwriteExisting}
                disabled={isRunning}
                onCheckedChange={(checked) => setOverwriteExisting(checked === true)}
              />
              <span>Overwrite existing captions</span>
            </label>
            {selectedIds.length > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={onlySelected}
                  disabled={isRunning}
                  onCheckedChange={(checked) => setOnlySelected(checked === true)}
                />
                <span>Only selected clips ({selectedIds.length})</span>
              </label>
            )}
          </div>

          <VideoCaptionFineTuneFields
            open={fineTuneOpen}
            onOpenChange={setFineTuneOverride}
            isRunning={isRunning}
            hardware={capabilities?.hardware}
            hideUnsupported={hideUnsupported}
            totalHiddenCount={resolved.totalHiddenCount}
            totalUnsupportedCount={resolved.totalUnsupportedCount}
            onOpenSettings={onOpenSettings}
            effectiveModel={resolved.effectiveModel}
            effectiveQuant={resolved.effectiveQuant}
            visibleModels={resolved.filteredModels.visible}
            visibleQuants={resolved.filteredQuants.visible}
            showQuantField={resolved.showQuantField}
            promptStyle={promptStyle}
            samplingStrategy={samplingStrategy}
            ignoreTraits={ignoreTraits}
            customPrompt={customPrompt}
            useTrimRange={useTrimRange}
            cleanVlmFiller={cleanVlmFiller}
            onModelChange={(model) => {
              setManualModel(model);
              setManualQuant(null);
            }}
            onQuantChange={setManualQuant}
            onPromptStyleChange={setPromptStyle}
            onSamplingStrategyChange={setSamplingStrategy}
            onIgnoreTraitsChange={setIgnoreTraits}
            onCustomPromptChange={(value) => {
              setCustomPrompt(value);
              setActivePresetId(null);
            }}
            onUseTrimRangeChange={setUseTrimRange}
            onCleanVlmFillerChange={setCleanVlmFiller}
          />

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="PyTorch GPU + Transformers runtime not installed yet"
              description={
                <p>
                  Install the isolated Python 3.12 ML environment to run multi-frame GPU video
                  captioning, or switch to Local Heuristic for offline testing.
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
                  ? "No active video clips in the current selection."
                  : `All ${scopeItems.length} ${onlySelected ? "selected" : "active"} clip(s) already have captions.`
              }
              actionLabel={
                scopeItems.length > 0 && !overwriteExisting ? "Overwrite existing" : undefined
              }
              onAction={
                scopeItems.length > 0 && !overwriteExisting
                  ? () => setOverwriteExisting(true)
                  : undefined
              }
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && (
            <WorkerJobProgressCard
              jobStatus={jobStatus}
              runningIndicatorClass={getModalityTheme("video").progressIndicatorClass}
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
          startDisabled={
            ffmpegAvailable === false || isInstalling || needsRuntime || noMatchingTargets
          }
          startIcon={<Sparkles className="size-3.5" />}
          startLabel={targetCount > 0 ? `Caption Clips (${targetCount})` : "Caption Clips"}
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
