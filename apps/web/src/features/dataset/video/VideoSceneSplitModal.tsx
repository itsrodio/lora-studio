import { cn } from "cn";
import { Scissors } from "lucide-react";
import { useMemo, useState } from "react";
import { getModalityTheme } from "@/lib/modality-theme";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  WorkerEmptyTargetsNotice,
  WorkerJobProgressCard,
  WorkerModalFooter,
} from "@/features/dataset/WorkerModalShared";
import { filterWorkerScopeItems } from "@/features/dataset/workerScopeHelpers";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { api, type DatasetItem, type VideoSceneSplitStartRequest } from "@/lib/api";

type SourceAction = NonNullable<VideoSceneSplitStartRequest["source_action"]>;

const SENSITIVITY_PRESETS = [
  { label: "Sensitive", value: 0.18 },
  { label: "Balanced", value: 0.3 },
  { label: "Strict", value: 0.45 },
] as const;

interface VideoSceneSplitModalProps {
  open: boolean;
  datasetId: string;
  items: DatasetItem[];
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

export function VideoSceneSplitModal({
  open,
  datasetId,
  items,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onItemUpdated,
  onCompleted,
}: VideoSceneSplitModalProps) {
  const [threshold, setThreshold] = useState(0.3);
  const [minClipSec, setMinClipSec] = useState(1.5);
  const [maxClipSec, setMaxClipSec] = useState(8);
  const [onlyLongClips, setOnlyLongClips] = useState(!defaultOnlySelected);
  const [sourceAction, setSourceAction] = useState<SourceAction>("exclude");
  const [copyCaption, setCopyCaption] = useState(false);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const [isStarting, setIsStarting] = useState(false);

  const {
    jobStatus,
    setJobStatus,
    runtimeReady: ffmpegReady,
    error,
    setError,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/video-split/stream`,
    getStatus: api.getVideoSplitStatus,
    stopJob: api.stopVideoSplit,
    isRuntimeReady: (sys) => Boolean(sys.environment.ffmpeg_available),
    onItemUpdated,
    onCompleted,
    pollStatusOnStreamError: true,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      const hasSel = defaultOnlySelected && selectedIds.length > 0;
      setOnlySelected(hasSel);
      setOnlyLongClips(!hasSel);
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

  const targetItems = useMemo(() => {
    if (onlySelected || !onlyLongClips) return scopeItems;
    return scopeItems.filter((it) => (it.effective_duration_sec ?? it.duration_sec ?? 0) >= 10);
  }, [onlyLongClips, onlySelected, scopeItems]);

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const noMatchingTargets = items.length > 0 && targetItems.length === 0;
  const invalidDurationRange = maxClipSec < minClipSec;

  const handleStart = async () => {
    if (isStarting || invalidDurationRange) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startVideoSplit(datasetId, {
        threshold: Math.max(0.05, Math.min(0.95, threshold)),
        min_clip_sec: Math.max(0.5, Math.min(10, minClipSec)),
        max_clip_sec: Math.max(2, Math.min(60, maxClipSec)),
        only_long_clips: onlySelected ? false : onlyLongClips,
        min_source_duration_sec: 10,
        source_action: sourceAction,
        copy_caption: copyCaption,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start scene split");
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors
              className={cn("size-4", getModalityTheme("video").iconClass)}
              aria-hidden="true"
            />
            Scene Split Worker
          </DialogTitle>
          <DialogDescription>
            Detects visual cuts with FFmpeg and splits long clips into clean training scenes.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {ffmpegReady === false && (
            <Alert variant="destructive">
              <AlertTitle className="text-xs">FFmpeg is not available</AlertTitle>
              <AlertDescription className="text-xs">
                Install FFmpeg on PATH or repair backend dependencies to split video clips.
              </AlertDescription>
            </Alert>
          )}

          <Field>
            <FieldLabel>Cut Sensitivity Threshold</FieldLabel>
            <div className="flex flex-wrap items-center gap-1.5">
              {SENSITIVITY_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  size="xs"
                  variant={Math.abs(threshold - preset.value) < 0.01 ? "default" : "outline"}
                  disabled={isRunning}
                  onClick={() => setThreshold(preset.value)}
                >
                  {preset.label} ({preset.value.toFixed(2)})
                </Button>
              ))}
              <Input
                type="number"
                min={0.05}
                max={0.95}
                step={0.01}
                disabled={isRunning}
                value={threshold}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (Number.isFinite(val)) setThreshold(val);
                }}
                className="h-7 w-20 text-xs tabular-nums"
              />
            </div>
            <FieldDescription className="text-[11px]">
              Lower values detect subtle cuts; higher values only split hard transitions.
            </FieldDescription>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="split-min-sec">Min Clip (sec)</FieldLabel>
              <Input
                id="split-min-sec"
                type="number"
                min={0.5}
                max={10}
                step={0.5}
                disabled={isRunning}
                value={minClipSec}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (Number.isFinite(val)) setMinClipSec(val);
                }}
                className="tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="split-max-sec">Max Clip (sec)</FieldLabel>
              <Input
                id="split-max-sec"
                type="number"
                min={2}
                max={60}
                step={1}
                disabled={isRunning}
                value={maxClipSec}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (Number.isFinite(val)) setMaxClipSec(val);
                }}
                className="tabular-nums"
              />
            </Field>
          </div>
          {invalidDurationRange && (
            <p className="text-xs text-destructive">
              Max clip duration must be greater than or equal to min duration.
            </p>
          )}

          <Field>
            <FieldLabel>Original Clip After Splitting</FieldLabel>
            <Select
              value={sourceAction}
              disabled={isRunning}
              onValueChange={(next) => {
                if (next === "exclude" || next === "keep" || next === "delete") {
                  setSourceAction(next);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="exclude">Exclude original (safe, recommended)</SelectItem>
                <SelectItem value="keep">Keep original active</SelectItem>
                <SelectItem value="delete">Delete original clip</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
            {!onlySelected && (
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={onlyLongClips}
                  disabled={isRunning}
                  onCheckedChange={(checked) => setOnlyLongClips(checked === true)}
                />
                <span>Only split clips longer than 10s</span>
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={copyCaption}
                disabled={isRunning}
                onCheckedChange={(checked) => setCopyCaption(checked === true)}
              />
              <span>Copy parent clip caption to generated scenes</span>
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

          {!isRunning && noMatchingTargets && (
            <WorkerEmptyTargetsNotice
              message={
                onlyLongClips && !onlySelected
                  ? "No active clips exceed 10s. Disable the duration filter to scan all clips."
                  : "No active video clips match the current selection."
              }
              actionLabel={onlyLongClips && !onlySelected ? "Scan all clips" : undefined}
              onAction={onlyLongClips && !onlySelected ? () => setOnlyLongClips(false) : undefined}
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && (
            <WorkerJobProgressCard
              jobStatus={jobStatus}
              runningIndicatorClass={getModalityTheme("video").progressIndicatorClass}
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
          startDisabled={ffmpegReady === false || noMatchingTargets || invalidDurationRange}
          startIcon={<Scissors className="size-3.5" />}
          startLabel={
            targetItems.length > 0 ? `Split Scenes (${targetItems.length})` : "Split Scenes"
          }
          runAgainLabel={targetItems.length > 0 ? `Run Again (${targetItems.length})` : "Run Again"}
          stopLabel="Stop Worker"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
