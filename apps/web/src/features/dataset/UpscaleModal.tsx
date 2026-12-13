import { CheckCircle2, Maximize2, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  api,
  type DatasetItem,
  resolveApiUrl,
  type UpscaleJobStatus,
  type UpscaleStartRequest,
} from "@/lib/api";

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
  const [jobStatus, setJobStatus] = useState<UpscaleJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sseRef = useRef<EventSource | null>(null);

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

  const connectStream = useCallback(() => {
    sseRef.current?.close();
    const es = new EventSource(resolveApiUrl(`/api/datasets/${datasetId}/upscale/stream`));
    sseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: UpscaleJobStatus;
          item?: DatasetItem | null;
        };
        if (parsed.status) setJobStatus(parsed.status);
        if (parsed.type === "item" && parsed.item) onItemUpdated(parsed.item);
        if (
          parsed.type === "done" ||
          parsed.type === "error" ||
          parsed.status?.status === "completed" ||
          parsed.status?.status === "cancelled" ||
          parsed.status?.status === "failed"
        ) {
          es.close();
          sseRef.current = null;
          onCompleted();
        }
      } catch {
        // ignore keepalive
      }
    };
    es.onerror = () => {
      es.close();
      sseRef.current = null;
    };
  }, [datasetId, onCompleted, onItemUpdated]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([api.getSystemInfo(), api.getUpscaleStatus(datasetId)])
      .then(([sys, st]) => {
        if (!active) return;
        if (sys.environment.torch_installed) {
          setModel("realesrgan_x2");
        }
        if (st.status !== "idle") {
          setJobStatus(st);
          if (st.status === "running") connectStream();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, datasetId, connectStream]);

  useEffect(() => {
    return () => {
      sseRef.current?.close();
      sseRef.current = null;
    };
  }, []);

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

  const handleStop = async () => {
    try {
      const status = await api.stopUpscale(datasetId);
      setJobStatus(status);
      sseRef.current?.close();
      sseRef.current = null;
      onCompleted();
    } catch {
      // ignore
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isCompleted = jobStatus?.status === "completed";
  const pct =
    jobStatus && jobStatus.total > 0
      ? Math.round((jobStatus.processed / jobStatus.total) * 100)
      : 0;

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
                  if (v) setModel(v as NonNullable<UpscaleStartRequest["model"]>);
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

          {jobStatus && jobStatus.status !== "idle" && (
            <Card
              size="sm"
              className={
                isCompleted ? "border-emerald-500/40 bg-emerald-500/10" : "bg-background/60"
              }
            >
              <CardContent className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <Badge
                    variant={jobStatus.status === "failed" ? "destructive" : "secondary"}
                    className={`gap-1 capitalize ${
                      isCompleted
                        ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                        : ""
                    }`}
                  >
                    {isCompleted && <CheckCircle2 className="size-3" />}
                    {jobStatus.status}
                  </Badge>
                  <span className="tabular-nums text-muted-foreground">
                    {jobStatus.processed} / {jobStatus.total} ({pct}%)
                  </span>
                </div>
                <Progress
                  value={isCompleted ? 100 : pct}
                  className={`[&_[data-slot=progress-track]]:h-2 ${
                    jobStatus.status === "failed"
                      ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                      : isCompleted
                        ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                        : "[&_[data-slot=progress-indicator]]:bg-primary"
                  }`}
                />
                {jobStatus.message && (
                  <p
                    className={`text-xs ${
                      jobStatus.status === "failed"
                        ? "text-destructive"
                        : isCompleted
                          ? "font-medium text-emerald-700 dark:text-emerald-300"
                          : "text-muted-foreground"
                    }`}
                  >
                    {jobStatus.message}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <DialogFooter>
          {isRunning ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Run in Background
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => void handleStop()}
              >
                <Square className="size-3.5" />
                Stop Upscaling
              </Button>
            </>
          ) : isCompleted ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleStart()}>
                <RotateCcw className="size-3.5" />
                Run Again
              </Button>
              <Button type="button" size="sm" onClick={onClose}>
                <CheckCircle2 className="size-3.5" />
                Done
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
              <Button type="button" size="sm" onClick={() => void handleStart()}>
                <Maximize2 className="size-3.5" />
                Start Upscaling
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
