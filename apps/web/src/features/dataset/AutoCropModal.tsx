import { CheckCircle2, Crop, RotateCcw, Square } from "lucide-react";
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
import { Slider } from "@/components/ui/slider";
import {
  type AutoCropJobStatus,
  type AutoCropStartRequest,
  api,
  type DatasetItem,
  resolveApiUrl,
} from "@/lib/api";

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
  const [jobStatus, setJobStatus] = useState<AutoCropJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOnlySelected(defaultOnlySelected && selectedIds.length > 0);
      setError(null);
    }
  }

  const connectStream = useCallback(() => {
    sseRef.current?.close();
    const es = new EventSource(resolveApiUrl(`/api/datasets/${datasetId}/autocrop/stream`));
    sseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: AutoCropJobStatus;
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
    void Promise.all([api.getSystemInfo(), api.getAutoCropStatus(datasetId)])
      .then(([sys, st]) => {
        if (!active) return;
        if (sys.environment.torch_installed && sys.environment.transformers_installed) {
          setModel("florence2");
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

  const handleStop = async () => {
    try {
      const status = await api.stopAutoCrop(datasetId);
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
                  if (v) setModel(v as NonNullable<AutoCropStartRequest["model"]>);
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
                Stop Auto-Crop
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
                <Crop className="size-3.5" />
                Run Smart Auto-Crop
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
