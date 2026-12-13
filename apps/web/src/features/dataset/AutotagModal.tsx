import { AlertTriangle, Download, KeyRound, Sparkles, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  type AutotagJobStatus,
  type AutotagStartRequest,
  api,
  type DatasetItem,
  type RuntimeInstallStatus,
  resolveApiUrl,
} from "@/lib/api";

interface AutotagModalProps {
  open: boolean;
  datasetId: string;
  defaultTriggerWord: string;
  selectedIds: string[];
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
  const [onlySelected, setOnlySelected] = useState(false);
  const [jobStatus, setJobStatus] = useState<AutotagJobStatus | null>(null);
  const [vlmReady, setVlmReady] = useState<boolean | null>(null);
  const [installStatus, setInstallStatus] = useState<RuntimeInstallStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const installSseRef = useRef<EventSource | null>(null);

  const connectStream = useCallback(() => {
    sseRef.current?.close();
    const es = new EventSource(resolveApiUrl(`/api/datasets/${datasetId}/autotag/stream`));
    sseRef.current = es;

    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: AutotagJobStatus;
          item?: DatasetItem | null;
        };
        if (parsed.status) {
          setJobStatus(parsed.status);
        }
        if (parsed.type === "item" && parsed.item) {
          onItemUpdated(parsed.item);
        }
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
        // ignore keepalive parse errors
      }
    };
    es.onerror = () => {
      es.close();
      sseRef.current = null;
      void api
        .getAutotagStatus(datasetId)
        .then((latest) => {
          setJobStatus(latest);
          if (latest.status !== "running") {
            onCompleted();
          }
        })
        .catch(() => {
          // ignore
        });
    };
  }, [datasetId, onItemUpdated, onCompleted]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([
      api.getSystemInfo(),
      api.getMlRuntimeStatus(),
      api.getAutotagStatus(datasetId),
    ])
      .then(([sys, rt, tagSt]) => {
        if (!active) return;
        setVlmReady(sys.environment.torch_installed && sys.environment.transformers_installed);
        if (rt.status !== "idle") setInstallStatus(rt);
        if (tagSt.status !== "idle") {
          setJobStatus(tagSt);
          if (tagSt.status === "running") {
            connectStream();
          }
        }
      })
      .catch(() => {
        // ignore transient errors
      });
    return () => {
      active = false;
    };
  }, [open, datasetId, connectStream]);

  useEffect(() => {
    return () => {
      sseRef.current?.close();
      sseRef.current = null;
      installSseRef.current?.close();
      installSseRef.current = null;
    };
  }, []);

  const connectInstallStream = () => {
    installSseRef.current?.close();
    const es = new EventSource(resolveApiUrl("/api/system/runtime/stream"));
    installSseRef.current = es;
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          status?: RuntimeInstallStatus;
        };
        if (parsed.status) {
          setInstallStatus(parsed.status);
          if (parsed.status.status === "ready") {
            setVlmReady(true);
            es.close();
            installSseRef.current = null;
          } else if (parsed.status.status === "failed") {
            es.close();
            installSseRef.current = null;
          }
        }
      } catch {
        // ignore keepalive
      }
    };
    es.onerror = () => {
      es.close();
      installSseRef.current = null;
    };
  };

  const handleInstallRuntime = async () => {
    setError(null);
    try {
      const status = await api.installVlmRuntime();
      setInstallStatus(status);
      connectInstallStream();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start VLM runtime install");
    }
  };

  const handleStart = async () => {
    setError(null);
    try {
      const status = await api.startAutotag(datasetId, {
        model,
        quantization,
        prompt_style: promptStyle,
        overwrite_existing: overwriteExisting,
        trigger_word: triggerWord,
        item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
      });
      setJobStatus(status);
      if (status.status === "running") {
        connectStream();
      } else {
        onCompleted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start auto-tagging");
    }
  };

  const handleStop = async () => {
    try {
      const status = await api.stopAutotag(datasetId);
      setJobStatus(status);
      sseRef.current?.close();
      sseRef.current = null;
      onCompleted();
    } catch {
      // ignore
    }
  };

  const isRunning = jobStatus?.status === "running";
  const isInstalling = installStatus?.status === "installing";
  const needsRuntime = model !== "heuristic" && vlmReady === false;
  const pct =
    jobStatus && jobStatus.total > 0
      ? Math.round((jobStatus.processed / jobStatus.total) * 100)
      : 0;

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

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="autotag-model" className="text-xs text-muted-foreground">
                Vision-Language Model
              </Label>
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
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="autotag-quant" className="text-xs text-muted-foreground">
                Quantization
              </Label>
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
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="autotag-style" className="text-xs text-muted-foreground">
                Caption Style
              </Label>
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
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="autotag-trigger" className="text-xs text-muted-foreground">
                Prepend Trigger Word
              </Label>
              <Input
                id="autotag-trigger"
                type="text"
                value={triggerWord}
                onChange={(e) => setTriggerWord(e.target.value)}
                placeholder="e.g. ohwx person"
                disabled={isRunning}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs">
            <Label htmlFor="autotag-overwrite" className="cursor-pointer font-normal">
              <Checkbox
                id="autotag-overwrite"
                checked={overwriteExisting}
                onCheckedChange={(checked) => setOverwriteExisting(checked === true)}
                disabled={isRunning}
              />
              Overwrite existing captions
            </Label>
            {selectedIds.length > 0 && (
              <Label htmlFor="autotag-selected" className="cursor-pointer font-normal">
                <Checkbox
                  id="autotag-selected"
                  checked={onlySelected}
                  onCheckedChange={(checked) => setOnlySelected(checked === true)}
                  disabled={isRunning}
                />
                Only selected ({selectedIds.length})
              </Label>
            )}
          </div>

          {/* One-click ML VLM Runtime Installer when PyTorch/Transformers missing */}
          {needsRuntime && (
            <Alert className="border-amber-500/35 bg-amber-500/10">
              <AlertTriangle className="text-amber-500 dark:text-amber-400" />
              <AlertTitle className="text-amber-600 dark:text-amber-300">
                PyTorch CUDA + Transformers runtime not installed yet
              </AlertTitle>
              <AlertDescription className="space-y-2.5 text-xs">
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
                {installStatus && installStatus.status !== "idle" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate pr-2 text-foreground">{installStatus.message}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {installStatus.progress}%
                      </span>
                    </div>
                    <Progress
                      value={installStatus.progress}
                      className={`[&_[data-slot=progress-track]]:h-1.5 ${
                        installStatus.status === "failed"
                          ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                          : "[&_[data-slot=progress-indicator]]:bg-amber-400"
                      }`}
                    />
                  </div>
                )}
                <div>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={isInstalling}
                    onClick={() => void handleInstallRuntime()}
                  >
                    {isInstalling ? (
                      <>
                        <Spinner className="size-3.5" />
                        Installing PyTorch CUDA + VLM...
                      </>
                    ) : (
                      <>
                        <Download className="size-3.5" />
                        Install VLM Runtime (PyTorch CUDA + 4-bit)
                      </>
                    )}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {jobStatus && jobStatus.status !== "idle" && (
            <Card size="sm" className="bg-background/60">
              <CardContent className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <Badge
                    variant={jobStatus.status === "failed" ? "destructive" : "secondary"}
                    className="capitalize"
                  >
                    {jobStatus.status}
                  </Badge>
                  <span className="tabular-nums text-muted-foreground">
                    {jobStatus.processed} / {jobStatus.total} ({pct}%)
                  </span>
                </div>
                <Progress
                  value={pct}
                  className={`[&_[data-slot=progress-track]]:h-2 ${
                    jobStatus.status === "failed"
                      ? "[&_[data-slot=progress-indicator]]:bg-destructive"
                      : jobStatus.status === "completed"
                        ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                        : "[&_[data-slot=progress-indicator]]:bg-sky-500"
                  }`}
                />
                {jobStatus.message && (
                  <p
                    className={`text-xs break-words ${
                      jobStatus.status === "failed" ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    {jobStatus.message}
                  </p>
                )}
                {jobStatus.error && jobStatus.error !== jobStatus.message && (
                  <p className="text-xs break-words text-destructive">{jobStatus.error}</p>
                )}
                {jobStatus.status === "failed" &&
                  onOpenSettings &&
                  /hf_token|hugging face|rate limit|429|401|403/i.test(
                    `${jobStatus.message ?? ""} ${jobStatus.error ?? ""}`,
                  ) && (
                    <div className="pt-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenSettings()}
                      >
                        <KeyRound className="size-3.5" />
                        Open Settings (HF_TOKEN)
                      </Button>
                    </div>
                  )}
              </CardContent>
            </Card>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          {isRunning ? (
            <Button type="button" variant="destructive" size="sm" onClick={handleStop}>
              <Square className="size-3.5" />
              Stop & Release VRAM
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleStart}
                disabled={isInstalling || needsRuntime}
              >
                <Sparkles className="size-3.5" />
                Start Auto-Tagging
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
