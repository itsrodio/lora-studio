import { cn } from "cn";
import { Gauge } from "lucide-react";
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
  WorkerEmptyTargetsNotice,
  WorkerJobProgressCard,
  WorkerModalFooter,
} from "@/features/dataset/WorkerModalShared";
import { filterWorkerScopeItems } from "@/features/dataset/workerScopeHelpers";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { api, type DatasetItem } from "@/lib/api";

const FPS_PRESETS = [
  { label: "16 fps", note: "Wan 2.1", value: 16 },
  { label: "24 fps", note: "Hunyuan / LTX", value: 24 },
  { label: "12 fps", note: "Low VRAM", value: 12 },
  { label: "30 fps", note: "Smooth", value: 30 },
] as const;

interface VideoResampleFpsModalProps {
  open: boolean;
  datasetId: string;
  items: DatasetItem[];
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

export function VideoResampleFpsModal({
  open,
  datasetId,
  items,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onItemUpdated,
  onCompleted,
}: VideoResampleFpsModalProps) {
  const [targetFps, setTargetFps] = useState(16);
  const [onlyMismatched, setOnlyMismatched] = useState(true);
  const [applyTrim, setApplyTrim] = useState(true);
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
    streamPath: `/api/datasets/${datasetId}/video-fps/stream`,
    getStatus: api.getVideoFpsStatus,
    stopJob: api.stopVideoFps,
    isRuntimeReady: (sys) => Boolean(sys.environment.ffmpeg_available),
    onItemUpdated,
    onCompleted,
    pollStatusOnStreamError: true,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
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
    if (!onlyMismatched) return scopeItems;
    return scopeItems.filter((it) => it.fps === null || Math.abs((it.fps ?? 0) - targetFps) > 0.5);
  }, [onlyMismatched, scopeItems, targetFps]);

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed" && jobStatus.total > 0;
  const noMatchingTargets = items.length > 0 && targetItems.length === 0;
  const invalidFps = !Number.isFinite(targetFps) || targetFps < 4 || targetFps > 60;

  const handleStart = async () => {
    if (isStarting || invalidFps) return;
    setError(null);
    setIsStarting(true);
    try {
      const status = await api.startVideoFps(datasetId, {
        target_fps: targetFps,
        only_mismatched: onlyMismatched,
        apply_trim: applyTrim,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start FPS resampling");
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
            <Gauge
              className={cn("size-4", getModalityTheme("video").iconClass)}
              aria-hidden="true"
            />
            Resample FPS Worker
          </DialogTitle>
          <DialogDescription>
            Normalizes video frame rates with FFmpeg. Original clips are backed up so you can revert
            any clip from the inspector.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {ffmpegReady === false && (
            <Alert variant="destructive">
              <AlertTitle className="text-xs">FFmpeg is not available</AlertTitle>
              <AlertDescription className="text-xs">
                Install FFmpeg on PATH or repair backend dependencies to resample video frame rates.
              </AlertDescription>
            </Alert>
          )}

          <Field>
            <FieldLabel>Target Frame Rate (FPS)</FieldLabel>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {FPS_PRESETS.map((preset) => {
                const active = Math.abs(targetFps - preset.value) < 0.1;
                return (
                  <Button
                    key={preset.value}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    disabled={isRunning}
                    onClick={() => setTargetFps(preset.value)}
                    className="h-auto flex-col gap-0 py-1.5"
                  >
                    <span className="text-xs font-semibold tabular-nums">{preset.label}</span>
                    <span
                      className={`text-[10px] font-normal ${active ? "opacity-85" : "text-muted-foreground"}`}
                    >
                      {preset.note}
                    </span>
                  </Button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Custom FPS:</span>
              <Input
                type="number"
                min={4}
                max={60}
                step={1}
                disabled={isRunning}
                value={targetFps}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (Number.isFinite(val)) setTargetFps(val);
                }}
                className="h-7 w-20 text-xs tabular-nums"
              />
            </div>
            <FieldDescription className="text-[11px]">
              Wan 2.1 expects 16 fps; HunyuanVideo and LTX-Video typically train best at 24 fps.
            </FieldDescription>
          </Field>

          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={onlyMismatched}
                disabled={isRunning}
                onCheckedChange={(checked) => setOnlyMismatched(checked === true)}
              />
              <span>Only resample clips not matching {targetFps} fps (±0.5)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={applyTrim}
                disabled={isRunning}
                onCheckedChange={(checked) => setApplyTrim(checked === true)}
              />
              <span>Bake saved In/Out trim markers during re-encode</span>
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
                onlyMismatched
                  ? `All ${scopeItems.length} clip(s) already match ${targetFps} fps.`
                  : "No active video clips in the current selection."
              }
              actionLabel={scopeItems.length > 0 && onlyMismatched ? "Resample all" : undefined}
              onAction={
                scopeItems.length > 0 && onlyMismatched ? () => setOnlyMismatched(false) : undefined
              }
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
          startDisabled={ffmpegReady === false || noMatchingTargets || invalidFps}
          startIcon={<Gauge className="size-3.5" />}
          startLabel={
            targetItems.length > 0 ? `Resample FPS (${targetItems.length})` : "Resample FPS"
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
