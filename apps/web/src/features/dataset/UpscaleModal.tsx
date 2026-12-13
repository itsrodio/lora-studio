import { Maximize2 } from "lucide-react";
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
import {
  WorkerJobProgressCard,
  WorkerModalFooter,
  WorkerRuntimeInstallAlert,
} from "@/features/dataset/WorkerModalShared";
import { useDatasetWorkerJob } from "@/hooks/useDatasetWorkerJob";
import { api, type DatasetItem, type UpscaleStartRequest } from "@/lib/api";

interface UpscaleModalProps {
  open: boolean;
  datasetId: string;
  defaultThreshold: number;
  lowResCount: number;
  selectedIds: string[];
  defaultOnlySelected?: boolean;
  onClose: () => void;
  onItemUpdated: (item: DatasetItem) => void;
  onCompleted: () => void;
}

const UPSCALE_MODELS: Array<{ value: NonNullable<UpscaleStartRequest["model"]>; label: string }> = [
  { value: "realesrgan_x2", label: "Real-ESRGAN 2× (AI · Natural Photos)" },
  { value: "realesrgan_x4", label: "Real-ESRGAN 4× (AI · Heavy Upscale)" },
  { value: "ultrasharp_x4", label: "4x-UltraSharp (AI · Crisp Details)" },
  { value: "lanczos", label: "Fast Lanczos + Sharpen (Offline · No GPU)" },
];

export function UpscaleModal({
  open,
  datasetId,
  defaultThreshold,
  lowResCount,
  selectedIds,
  defaultOnlySelected = false,
  onClose,
  onItemUpdated,
  onCompleted,
}: UpscaleModalProps) {
  const [model, setModel] = useState<NonNullable<UpscaleStartRequest["model"]>>("lanczos");
  const [scale, setScale] = useState<number>(2);
  const [onlyLowRes, setOnlyLowRes] = useState(!defaultOnlySelected);
  const [minShortSide, setMinShortSide] = useState<number>(defaultThreshold);
  const [onlySelected, setOnlySelected] = useState(defaultOnlySelected && selectedIds.length > 0);
  const userChoseModelRef = useRef(false);

  const {
    jobStatus,
    setJobStatus,
    runtimeReady: upscaleAiReady,
    installStatus,
    error,
    setError,
    handleInstallRuntime,
    handleStop,
  } = useDatasetWorkerJob({
    open,
    datasetId,
    streamPath: `/api/datasets/${datasetId}/upscale/stream`,
    getStatus: api.getUpscaleStatus,
    stopJob: api.stopUpscale,
    isRuntimeReady: (sys) =>
      Boolean(sys.environment.torch_installed && sys.environment.spandrel_installed),
    onRuntimeDetected: (ready) => {
      if (ready && !userChoseModelRef.current) {
        setModel("realesrgan_x2");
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
      setOnlyLowRes(!defaultOnlySelected);
      setMinShortSide(defaultThreshold);
      setError(null);
    }
  }

  const handleStart = async () => {
    setError(null);
    try {
      const status = await api.startUpscale(datasetId, {
        model,
        scale,
        only_low_res: onlyLowRes,
        min_short_side: minShortSide,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        onClose();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start upscaler");
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed";
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = model !== "lanczos" && upscaleAiReady === false;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Maximize2 className="size-4 text-primary" />
            Dataset Image Upscaler
          </DialogTitle>
          <DialogDescription>
            Upscale low-resolution images safely with automatic original backups so you can revert
            anytime.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="upscale-model" className="text-xs text-muted-foreground">
                Upscaler Engine
              </FieldLabel>
              <Select
                value={model}
                onValueChange={(v) => {
                  if (v) {
                    userChoseModelRef.current = true;
                    setModel(v as NonNullable<UpscaleStartRequest["model"]>);
                  }
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="upscale-model" className="w-full">
                  <SelectValue>
                    {UPSCALE_MODELS.find((o) => o.value === model)?.label ?? model}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {UPSCALE_MODELS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="upscale-scale" className="text-xs text-muted-foreground">
                Output Scale
              </FieldLabel>
              <Select
                value={String(scale)}
                onValueChange={(v) => {
                  if (v) setScale(Number(v));
                }}
                disabled={isRunning}
              >
                <SelectTrigger id="upscale-scale" className="w-full">
                  <SelectValue>{scale}× Resolution</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2× Resolution (Recommended)</SelectItem>
                  <SelectItem value="3">3× Resolution</SelectItem>
                  <SelectItem value="4">4× Resolution</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="upscale-min" className="text-xs text-muted-foreground">
                Low-Res Threshold (px)
              </FieldLabel>
              <Input
                id="upscale-min"
                type="number"
                min={256}
                max={2048}
                step={64}
                value={minShortSide}
                onChange={(e) => setMinShortSide(Number(e.target.value) || defaultThreshold)}
                disabled={isRunning || !onlyLowRes}
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-4">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="upscale-lowres"
                checked={onlyLowRes}
                onCheckedChange={(c) => setOnlyLowRes(c === true)}
                disabled={isRunning}
              />
              <FieldLabel htmlFor="upscale-lowres" className="cursor-pointer text-xs font-normal">
                Only images below {minShortSide}px ({lowResCount} detected)
              </FieldLabel>
            </Field>
            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="upscale-selected"
                  checked={onlySelected}
                  onCheckedChange={(c) => setOnlySelected(c === true)}
                  disabled={isRunning}
                />
                <FieldLabel
                  htmlFor="upscale-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          <FieldDescription className="text-[11px]">
            AI models run tiled inference in an isolated subprocess so VRAM is freed immediately.
            Original files remain untouched and can be restored from Photo Editor.
          </FieldDescription>

          {needsRuntime && (
            <WorkerRuntimeInstallAlert
              title="AI Upscaler runtime (PyTorch + Spandrel) not installed yet"
              description={
                <p>
                  Install or update the isolated ML environment to enable Real-ESRGAN / UltraSharp,
                  or switch to{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    onClick={() => {
                      userChoseModelRef.current = true;
                      setModel("lanczos");
                    }}
                    className="h-auto p-0 text-xs underline"
                  >
                    Fast Lanczos
                  </Button>{" "}
                  for instant offline upscaling.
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
          startIcon={<Maximize2 className="size-3.5" />}
          startLabel="Start Upscaling"
          stopLabel="Stop Upscaling"
          onClose={onClose}
          onStart={() => void handleStart()}
          onStop={() => void handleStop()}
        />
      </DialogContent>
    </Dialog>
  );
}
