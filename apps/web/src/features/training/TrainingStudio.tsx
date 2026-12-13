import { AlertTriangle, FileCode2, Flame, Play, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { TrainingMonitor } from "@/features/training/TrainingMonitor";
import {
  api,
  type DatasetSummary,
  type TrainingConfig,
  type TrainingJob,
  type TrainingPresetsResponse,
  type VramPreset,
  type YamlPreviewResponse,
} from "@/lib/api";
import {
  readStoredEnum,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredString,
} from "@/lib/ui-state";

interface TrainingStudioProps {
  initialDatasetId?: string | null;
}

const OPTIMIZER_OPTIONS: Array<{ value: NonNullable<TrainingConfig["optimizer"]>; label: string }> =
  [
    { value: "adamw8bit", label: "adamw8bit (Recommended)" },
    { value: "prodigy", label: "prodigy (Adaptive LR)" },
    { value: "adamw", label: "adamw" },
  ];

const DTYPE_OPTIONS: Array<{ value: NonNullable<TrainingConfig["dtype"]>; label: string }> = [
  { value: "bf16", label: "bfloat16" },
  { value: "fp16", label: "float16" },
];

export function TrainingStudio({ initialDatasetId }: TrainingStudioProps) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [presetsData, setPresetsData] = useState<TrainingPresetsResponse | null>(null);
  const [jobs, setJobs] = useState<TrainingJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(() =>
    readStoredString(UI_STORAGE_KEYS.trainingJobId),
  );
  const [mode, setMode] = useState<"configure" | "monitor">(() => {
    const savedMode = readStoredEnum(
      UI_STORAGE_KEYS.trainingMode,
      ["configure", "monitor"] as const,
      "configure",
    );
    const savedJobId = readStoredString(UI_STORAGE_KEYS.trainingJobId);
    return savedMode === "monitor" && savedJobId ? "monitor" : "configure";
  });

  const [config, setConfig] = useState<TrainingConfig>({
    dataset_id: initialDatasetId ?? "",
    name: "my-photo-lora-v1",
    base_model: "flux-dev",
    trigger_word: "",
    lora_rank: 16,
    lora_alpha: 16,
    steps: 1000,
    learning_rate: 0.0001,
    batch_size: 1,
    gradient_accumulation: 1,
    resolution: [512, 768, 1024],
    optimizer: "adamw8bit",
    dtype: "bf16",
    quantize: true,
    low_vram: true,
    gradient_checkpointing: true,
    cache_text_embeddings: true,
    sample_every: 250,
    save_every: 250,
    sample_prompts: [
      "studio portrait photo, natural lighting, sharp focus",
      "candid outdoor photograph, golden hour, 85mm lens",
    ],
    seed: 42,
    dry_run: false,
  });

  const [promptsText, setPromptsText] = useState(
    "studio portrait photo, natural lighting, sharp focus\ncandid outdoor photograph, golden hour, 85mm lens",
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [yamlPreview, setYamlPreview] = useState<YamlPreviewResponse | null>(null);
  const [yamlOpen, setYamlOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = useCallback((preset: VramPreset) => {
    setActivePresetId(preset.id);
    setConfig((prev) => ({
      ...prev,
      ...preset.overrides,
    }));
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [dsList, presetRes, jobList] = await Promise.all([
        api.listDatasets(),
        api.getTrainingPresets(),
        api.listTrainingJobs(),
      ]);
      setDatasets(dsList);
      setPresetsData(presetRes);
      setJobs(jobList);

      setSelectedJobId((prev) => {
        if (prev && jobList.some((j) => j.id === prev)) return prev;
        if (prev) setMode("configure");
        return null;
      });

      const recommended = presetRes.presets.find((p) => p.recommended) ?? presetRes.presets[0];
      if (recommended) {
        setActivePresetId((cur) => {
          if (!cur) {
            setConfig((prev) => ({
              ...prev,
              ...recommended.overrides,
              dry_run: !presetRes.ai_toolkit_installed,
            }));
            return recommended.id;
          }
          return cur;
        });
      }

      setConfig((prev) => {
        const chosenId = initialDatasetId || prev.dataset_id || dsList[0]?.id || "";
        const chosenDs = dsList.find((d) => d.id === chosenId);
        return {
          ...prev,
          dataset_id: chosenId,
          trigger_word: prev.trigger_word || chosenDs?.trigger_word || "",
        };
      });
    } catch {
      // handled globally
    }
  }, [initialDatasetId]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.trainingMode, mode);
  }, [mode]);

  useEffect(() => {
    writeStoredString(UI_STORAGE_KEYS.trainingJobId, selectedJobId);
  }, [selectedJobId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!initialDatasetId) return;
    const ds = datasets.find((d) => d.id === initialDatasetId);
    setConfig((prev) => ({
      ...prev,
      dataset_id: initialDatasetId,
      trigger_word: ds?.trigger_word ?? prev.trigger_word,
    }));
    setMode("configure");
  }, [initialDatasetId, datasets]);

  const buildEffectiveConfig = (): TrainingConfig => ({
    ...config,
    sample_prompts: promptsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  });

  const handlePreviewYaml = async () => {
    setError(null);
    try {
      const res = await api.previewTrainingYaml(buildEffectiveConfig());
      setYamlPreview(res);
      setYamlOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate YAML preview");
    }
  };

  const handleStartTraining = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!config.dataset_id) {
      setError("Select a dataset with at least one image first.");
      return;
    }
    setStarting(true);
    try {
      const job = await api.startTrainingJob(buildEffectiveConfig());
      setJobs((prev) => [job, ...prev]);
      setSelectedJobId(job.id);
      setMode("monitor");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to launch training job");
    } finally {
      setStarting(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await api.deleteTrainingJob(jobId);
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (selectedJobId === jobId) {
        setSelectedJobId(null);
        setMode("configure");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cannot delete job");
    }
  };

  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const selectedDataset = datasets.find((d) => d.id === config.dataset_id);
  const selectedBaseModel = (presetsData?.models ?? []).find((m) => m.id === config.base_model);

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      {/* Left Runs History Sidebar */}
      <aside className="flex w-full shrink-0 flex-col border-b border-border bg-card/40 lg:w-72 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Training Runs</h2>
          <Button
            type="button"
            size="xs"
            onClick={() => {
              setMode("configure");
              setSelectedJobId(null);
            }}
          >
            <Plus className="size-3.5" />
            New Run
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-1.5 p-2">
            {jobs.length === 0 ? (
              <Empty className="p-4">
                <EmptyHeader>
                  <EmptyDescription className="text-xs">
                    No LoRA training runs yet. Configure your first photo LoRA on the right.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              jobs.map((job) => {
                const active = mode === "monitor" && selectedJobId === job.id;
                return (
                  <div
                    key={job.id}
                    onClick={() => {
                      setSelectedJobId(job.id);
                      setMode("monitor");
                    }}
                    className={`group flex cursor-pointer items-start justify-between rounded-lg border p-2.5 transition ${
                      active
                        ? "border-primary/50 bg-accent text-accent-foreground"
                        : "border-transparent hover:bg-muted/50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{job.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span
                          className={`inline-block size-1.5 rounded-full ${
                            job.status === "running"
                              ? "bg-sky-400"
                              : job.status === "completed"
                                ? "bg-emerald-400"
                                : job.status === "failed"
                                  ? "bg-rose-400"
                                  : "bg-zinc-400"
                          }`}
                        />
                        <span className="capitalize">{job.status}</span>
                        <span>·</span>
                        <span>
                          {job.current_step}/{job.total_steps}
                        </span>
                      </div>
                    </div>
                    {job.status !== "running" && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete run ${job.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteJob(job.id);
                        }}
                        className="text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>
      </aside>

      {/* Main Content */}
      <section className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl">
          {mode === "monitor" && selectedJob ? (
            <TrainingMonitor
              key={selectedJob.id}
              job={selectedJob}
              onJobUpdated={(fresh) =>
                setJobs((prev) => prev.map((j) => (j.id === fresh.id ? fresh : j)))
              }
            />
          ) : (
            <form onSubmit={(e) => void handleStartTraining(e)} className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="flex items-center gap-2 text-xl font-semibold">
                    <Flame className="size-5 text-amber-500" />
                    Photo LoRA Training Studio (ostris/ai-toolkit)
                  </h1>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Exports curated images &amp; crops + .txt captions, generates a validated
                    ai-toolkit YAML config, and streams live loss &amp; preview samples.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handlePreviewYaml()}
                  >
                    <FileCode2 className="size-3.5" />
                    Preview YAML
                  </Button>
                  <Button type="submit" size="sm" disabled={starting}>
                    <Play className="size-3.5" />
                    {starting ? "Launching..." : "Start Training"}
                  </Button>
                </div>
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">{error}</AlertDescription>
                </Alert>
              )}

              {/* Engine status banner */}
              {presetsData && !presetsData.ai_toolkit_installed && (
                <Alert className="border-amber-500/30 bg-amber-500/5">
                  <AlertTriangle className="text-amber-500 dark:text-amber-400" />
                  <AlertTitle className="text-amber-600 dark:text-amber-300">
                    ostris/ai-toolkit not detected in local engines folder
                  </AlertTitle>
                  <AlertDescription className="text-xs">
                    Provide a custom <code>ai-toolkit</code> folder path below, or keep{" "}
                    <strong>Dry-Run Pipeline Verification</strong> enabled to test dataset crop
                    export, YAML translation, live loss charting, sample previews, and{" "}
                    <code>.safetensors</code> export right away.
                  </AlertDescription>
                </Alert>
              )}

              {/* Hardware-Profiler VRAM Presets */}
              {presetsData && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">VRAM Hardware Presets</h2>
                    <span className="text-xs text-muted-foreground">
                      Detected:{" "}
                      {presetsData.detected_gpu
                        ? `${presetsData.detected_gpu} (${(presetsData.detected_vram_mb / 1024).toFixed(1)} GB)`
                        : "CPU"}
                    </span>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    {presetsData.presets.map((preset) => {
                      const active = activePresetId === preset.id;
                      return (
                        <Card
                          key={preset.id}
                          size="sm"
                          onClick={() => applyPreset(preset)}
                          className={`cursor-pointer transition ${
                            active
                              ? "bg-primary/10 ring-2 ring-primary"
                              : "hover:ring-foreground/30"
                          }`}
                        >
                          <CardContent className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-semibold">{preset.label}</span>
                              {preset.recommended && (
                                <Badge
                                  variant="outline"
                                  className="h-4.5 border-emerald-500/30 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-500 dark:text-emerald-400"
                                >
                                  Auto
                                </Badge>
                              )}
                            </div>
                            <p className="text-[11px] leading-snug text-muted-foreground">
                              {preset.description}
                            </p>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Run Identity & Dataset */}
              <Card>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="train-name" className="text-xs text-muted-foreground">
                      Run Name
                    </Label>
                    <Input
                      id="train-name"
                      type="text"
                      required
                      value={config.name}
                      onChange={(e) => setConfig((c) => ({ ...c, name: e.target.value }))}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-dataset" className="text-xs text-muted-foreground">
                      Source Dataset
                    </Label>
                    <Select
                      value={config.dataset_id}
                      onValueChange={(value) => {
                        if (!value) return;
                        const ds = datasets.find((d) => d.id === value);
                        setConfig((c) => ({
                          ...c,
                          dataset_id: value,
                          trigger_word: ds?.trigger_word || c.trigger_word,
                        }));
                      }}
                    >
                      <SelectTrigger id="train-dataset" className="w-full">
                        <SelectValue placeholder="Select dataset...">
                          {selectedDataset
                            ? `${selectedDataset.name} (${selectedDataset.item_count} images)`
                            : "Select dataset..."}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {datasets.map((ds) => (
                          <SelectItem key={ds.id} value={ds.id}>
                            {ds.name} ({ds.item_count} images)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-base-model" className="text-xs text-muted-foreground">
                      Base Model
                    </Label>
                    <Select
                      value={config.base_model}
                      onValueChange={(value) => {
                        if (!value) return;
                        setConfig((c) => ({
                          ...c,
                          base_model: value as TrainingConfig["base_model"],
                        }));
                      }}
                    >
                      <SelectTrigger id="train-base-model" className="w-full">
                        <SelectValue>
                          {selectedBaseModel
                            ? `${selectedBaseModel.name} (min ${selectedBaseModel.min_vram_gb} GB VRAM)`
                            : config.base_model}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {(presetsData?.models ?? []).map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.name} (min {m.min_vram_gb} GB VRAM)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-trigger" className="text-xs text-muted-foreground">
                      Trigger Word
                    </Label>
                    <Input
                      id="train-trigger"
                      type="text"
                      value={config.trigger_word ?? ""}
                      onChange={(e) => setConfig((c) => ({ ...c, trigger_word: e.target.value }))}
                      placeholder="e.g. ohwx person"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Hyperparameters */}
              <Card>
                <CardContent className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="train-rank" className="text-xs text-muted-foreground">
                      LoRA Rank (linear)
                    </Label>
                    <Input
                      id="train-rank"
                      type="number"
                      min={4}
                      max={128}
                      step={4}
                      value={config.lora_rank ?? 16}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, lora_rank: Number(e.target.value) }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-alpha" className="text-xs text-muted-foreground">
                      LoRA Alpha
                    </Label>
                    <Input
                      id="train-alpha"
                      type="number"
                      min={4}
                      max={128}
                      step={4}
                      value={config.lora_alpha ?? 16}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, lora_alpha: Number(e.target.value) }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-steps" className="text-xs text-muted-foreground">
                      Total Steps
                    </Label>
                    <Input
                      id="train-steps"
                      type="number"
                      min={10}
                      max={50000}
                      step={50}
                      value={config.steps ?? 1000}
                      onChange={(e) => setConfig((c) => ({ ...c, steps: Number(e.target.value) }))}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-lr" className="text-xs text-muted-foreground">
                      Learning Rate
                    </Label>
                    <Input
                      id="train-lr"
                      type="number"
                      step={0.00001}
                      value={config.learning_rate ?? 0.0001}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, learning_rate: Number(e.target.value) }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-optimizer" className="text-xs text-muted-foreground">
                      Optimizer
                    </Label>
                    <Select
                      value={config.optimizer ?? "adamw8bit"}
                      onValueChange={(value) => {
                        if (!value) return;
                        setConfig((c) => ({
                          ...c,
                          optimizer: value as TrainingConfig["optimizer"],
                        }));
                      }}
                    >
                      <SelectTrigger id="train-optimizer" className="w-full">
                        <SelectValue>
                          {OPTIMIZER_OPTIONS.find(
                            (o) => o.value === (config.optimizer ?? "adamw8bit"),
                          )?.label ?? config.optimizer}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {OPTIMIZER_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-dtype" className="text-xs text-muted-foreground">
                      Precision
                    </Label>
                    <Select
                      value={config.dtype ?? "bf16"}
                      onValueChange={(value) => {
                        if (!value) return;
                        setConfig((c) => ({
                          ...c,
                          dtype: value as TrainingConfig["dtype"],
                        }));
                      }}
                    >
                      <SelectTrigger id="train-dtype" className="w-full">
                        <SelectValue>
                          {DTYPE_OPTIONS.find((o) => o.value === (config.dtype ?? "bf16"))?.label ??
                            config.dtype}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {DTYPE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-wrap gap-5 pt-2 text-xs sm:col-span-3">
                    <Label htmlFor="opt-quantize" className="cursor-pointer font-normal">
                      <Switch
                        id="opt-quantize"
                        size="sm"
                        checked={Boolean(config.quantize)}
                        onCheckedChange={(checked) =>
                          setConfig((c) => ({ ...c, quantize: checked }))
                        }
                      />
                      Quantize base model (4-bit/8-bit)
                    </Label>
                    <Label htmlFor="opt-low-vram" className="cursor-pointer font-normal">
                      <Switch
                        id="opt-low-vram"
                        size="sm"
                        checked={Boolean(config.low_vram)}
                        onCheckedChange={(checked) =>
                          setConfig((c) => ({ ...c, low_vram: checked }))
                        }
                      />
                      Low-VRAM offloading
                    </Label>
                    <Label htmlFor="opt-grad-ckpt" className="cursor-pointer font-normal">
                      <Switch
                        id="opt-grad-ckpt"
                        size="sm"
                        checked={Boolean(config.gradient_checkpointing)}
                        onCheckedChange={(checked) =>
                          setConfig((c) => ({ ...c, gradient_checkpointing: checked }))
                        }
                      />
                      Gradient checkpointing
                    </Label>
                    <Label htmlFor="opt-dry-run" className="cursor-pointer font-normal">
                      <Switch
                        id="opt-dry-run"
                        size="sm"
                        checked={Boolean(config.dry_run)}
                        onCheckedChange={(checked) =>
                          setConfig((c) => ({ ...c, dry_run: checked }))
                        }
                      />
                      Dry-Run Pipeline Verification
                    </Label>
                  </div>
                </CardContent>
              </Card>

              {/* Sample Prompts & Engine Path */}
              <Card>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="train-prompts" className="text-xs text-muted-foreground">
                      Validation Sample Prompts (one per line)
                    </Label>
                    <Textarea
                      id="train-prompts"
                      rows={3}
                      value={promptsText}
                      onChange={(e) => setPromptsText(e.target.value)}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="train-toolkit-path" className="text-xs text-muted-foreground">
                      Custom ostris/ai-toolkit Path (optional)
                    </Label>
                    <Input
                      id="train-toolkit-path"
                      type="text"
                      value={config.ai_toolkit_path ?? ""}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, ai_toolkit_path: e.target.value || undefined }))
                      }
                      placeholder={presetsData?.ai_toolkit_path ?? "C:\\ml\\ai-toolkit"}
                      className="font-mono text-xs"
                    />
                  </div>
                </CardContent>
              </Card>
            </form>
          )}
        </div>
      </section>

      {/* YAML Preview Modal */}
      <Dialog open={yamlOpen} onOpenChange={setYamlOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>ostris/ai-toolkit YAML Preview</DialogTitle>
            <DialogDescription>
              Auto-generated from your Pydantic training configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(yamlPreview?.warnings ?? []).length > 0 && (
              <Alert className="border-amber-500/30 bg-amber-500/10">
                <AlertTriangle className="text-amber-500 dark:text-amber-400" />
                <AlertDescription className="space-y-1 text-xs text-amber-600 dark:text-amber-300">
                  {(yamlPreview?.warnings ?? []).map((w) => (
                    <div key={w}>• {w}</div>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            <ScrollArea className="max-h-[60vh] rounded-lg bg-zinc-950">
              <pre className="p-4 font-mono text-xs text-zinc-200">
                {yamlPreview?.yaml_content ?? ""}
              </pre>
            </ScrollArea>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
