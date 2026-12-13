import { Crop } from "lucide-react";
import { useRef, useState } from "react";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import {
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { type AutoCropStartRequest, api, type DatasetItem } from "@/lib/api";

interface AutoCropModalProps {
  open: boolean;
  datasetId: string;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

const MODEL_OPTIONS: Array<{ value: NonNullable<AutoCropStartRequest["model"]>; label: string }> = [
  { value: "florence2", label: "Florence-2 Subject Grounding (AI · Best)" },
  { value: "heuristic", label: "Fast Local Saliency (Offline · No GPU)" },
];

const ASPECT_OPTIONS: Array<{ value: NonNullable<AutoCropStartRequest["aspect"]>; label: string }> =
  [
    { value: "auto_bucket", label: "Auto (Closest Trainer Bucket)" },
    { value: "1:1", label: "1:1 Square" },
    { value: "4:5", label: "4:5 Portrait" },
    { value: "3:4", label: "3:4 Portrait" },
    { value: "2:3", label: "2:3 Portrait" },
    { value: "9:16", label: "9:16 Vertical" },
    { value: "5:4", label: "5:4 Landscape" },
    { value: "4:3", label: "4:3 Landscape" },
    { value: "3:2", label: "3:2 Landscape" },
    { value: "16:9", label: "16:9 Widescreen" },
  ];

export function AutoCropModal({
  open,
  datasetId,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onItemUpdated,
  onCompleted,
}: AutoCropModalProps) {
  const [model, setModel] = useState<NonNullable<AutoCropStartRequest["model"]>>("heuristic");
  const [aspect, setAspect] = useState<NonNullable<AutoCropStartRequest["aspect"]>>("auto_bucket");
  const [subjectPrompt, setSubjectPrompt] = useState("person, face");
  const [padding, setPadding] = useState(0.18);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const userChoseModelRef = useRef(false);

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
    streamPath: `/api/datasets/${datasetId}/autocrop/stream`,
    getStatus: api.getAutoCropStatus,
    stopJob: api.stopAutoCrop,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.transformers_installed),
    onRuntimeDetected: (ready) => {
      if (ready && !userChoseModelRef.current) {
        setModel("florence2");
      }
    },
    onItemUpdated,
    onCompleted,
  });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setError(null);
    }
  }

  const handleStart = async () => {
    setError(null);
    try {
      const status = await api.startAutoCrop(datasetId, {
        model,
        aspect,
        subject_prompt: subjectPrompt.trim() || "person, face",
        padding,
        overwrite_existing: overwriteExisting,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start auto-crop");
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed";
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = model === "florence2" && vlmReady === false;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Crop className="size-4 text-primary" />
            Smart Auto-Crop
          </DialogTitle>
          <DialogDescription>
            Automatically frames subjects with breathing room and saves non-destructive crop frames
            that you can still adjust manually.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="autocrop-model" className="text-xs text-muted-foreground">
                Detection Engine
              </FieldLabel>
              <Select
                value={model}
                onValueChange={(v) => {
                  if (v) {
                    userChoseModelRef.current = true;
                    setModel(v as NonNullable<AutoCropStartRequest["model"]>);
                  }
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="autocrop-model" className="w-full">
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
              <FieldLabel htmlFor="autocrop-aspect" className="text-xs text-muted-foreground">
                Target Aspect Ratio
              </FieldLabel>
              <Select
                value={aspect}
                onValueChange={(v) => {
                  if (v) setAspect(v as NonNullable<AutoCropStartRequest["aspect"]>);
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="autocrop-aspect" className="w-full">
                  <SelectValue>
                    {ASPECT_OPTIONS.find((o) => o.value === aspect)?.label ?? aspect}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ASPECT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="autocrop-subject" className="text-xs text-muted-foreground">
                Target Subject (Florence-2)
              </FieldLabel>
              <Input
                id="autocrop-subject"
                type="text"
                value={subjectPrompt}
                onChange={(e) => setSubjectPrompt(e.target.value)}
                placeholder="person, face"
                disabled={isRunning || model !== "florence2"}
              />
            </Field>
          </div>

          <Field>
            <div className="flex items-center justify-between text-xs">
              <FieldLabel className="text-xs text-muted-foreground">
                Margin / Breathing Room
              </FieldLabel>
              <span className="tabular-nums font-medium">{Math.round(padding * 100)}%</span>
            </div>
            <Slider
              min={0}
              max={0.45}
              step={0.02}
              value={[padding]}
              onValueChange={(vals) => {
                const next = Array.isArray(vals) ? vals[0] : vals;
                if (typeof next === "number") setPadding(next);
              }}
              disabled={isRunning}
            />
            <FieldDescription className="text-[11px]">
              Leaves background context around the subject so LoRA learns natural lighting and
              edges.
            </FieldDescription>
          </Field>

          <div className="flex flex-wrap gap-4">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="autocrop-overwrite"
                checked={overwriteExisting}
                onCheckedChange={(c) => setOverwriteExisting(c === true)}
                disabled={isRunning}
              />
              <FieldLabel
                htmlFor="autocrop-overwrite"
                className="cursor-pointer text-xs font-normal"
              >
                Overwrite existing crop frames
              </FieldLabel>
            </Field>
            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="autocrop-selected"
                  checked={onlySelected}
                  onCheckedChange={(c) => setOnlySelected(c === true)}
                  disabled={isRunning}
                />
                <FieldLabel
                  htmlFor="autocrop-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="PyTorch + Transformers runtime not installed yet"
              description={
                <p>
                  Install the isolated ML runtime for Florence-2 subject grounding, or switch to{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    onClick={() => {
                      userChoseModelRef.current = true;
                      setModel("heuristic");
                    }}
                    className="h-auto p-0 text-xs underline"
                  >
                    Fast Local Saliency
                  </Button>{" "}
                  for instant offline cropping.
                </p>
              }
              installStatus={installStatus}
              isInstalling={isInstalling}
              onInstall={() => void handleInstallRuntime()}
            />
          )}

          {jobStatus && jobStatus.status !== "idle" && (
            <WorkerJobProgressCard jobStatus={jobStatus} />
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
          startIcon={<Crop className="size-3.5" />}
          startLabel="Run Smart Auto-Crop"
          stopLabel="Stop Auto-Crop"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
