import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  Check,
  Copy,
  FolderPlus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  api,
  type IndexedModelInfo,
  type ModelSearchPath,
  type ModelStorageResponse,
} from "@/lib/api";
import { formatFileSize } from "@/lib/format";

interface ModelsStorageSectionProps {
  backendReady: boolean;
}

const SOURCE_LABELS: Record<NonNullable<ModelSearchPath["source"]>, string> = {
  manual: "Manual",
  hf_cache: "HF Cache",
  comfyui: "ComfyUI",
  stability_matrix: "Stability Matrix",
  a1111: "A1111",
  forge: "Forge",
};

const ARCH_LABELS: Record<IndexedModelInfo["architecture"], string> = {
  flux: "FLUX",
  sdxl: "SDXL",
  sd35: "SD3.5",
  sd15: "SD1.5",
  wan: "Wan",
  qwen: "Qwen",
  vlm: "VLM",
  unknown: "Unknown",
};

const COMPONENT_LABELS: Record<IndexedModelInfo["component"], string> = {
  checkpoint: "Checkpoint",
  transformer: "Transformer",
  unet: "UNet",
  vae: "VAE",
  text_encoder: "Text Encoder",
  lora: "LoRA",
  diffusers_pipeline: "Diffusers",
  vlm: "VLM",
  unknown: "Weights",
};

function formatGbOrMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return formatFileSize(bytes);
}

export function ModelsStorageSection({ backendReady }: ModelsStorageSectionProps) {
  const [storage, setStorage] = useState<ModelStorageResponse | null>(null);
  const [loading, setLoading] = useState(backendReady);
  const [error, setError] = useState<string | null>(null);

  const [managedInput, setManagedInput] = useState("");
  const [savingManaged, setSavingManaged] = useState(false);

  const [newPathInput, setNewPathInput] = useState("");
  const [addingPath, setAddingPath] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busyPathId, setBusyPathId] = useState<string | null>(null);

  const [modelFilter, setModelFilter] = useState("");
  const [copiedModelId, setCopiedModelId] = useState<string | null>(null);

  useEffect(() => {
    if (!backendReady) return;
    let active = true;
    api
      .getModelStorage()
      .then((data) => {
        if (!active) return;
        setStorage(data);
        setManagedInput(data.managed_models_dir ?? "");
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load model storage settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [backendReady]);

  const managedDirty =
    storage !== null && managedInput.trim() !== (storage.managed_models_dir ?? "").trim();

  const filteredModels = useMemo(() => {
    const models = storage?.models ?? [];
    const q = modelFilter.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.filename.toLowerCase().includes(q) ||
        m.architecture.toLowerCase().includes(q) ||
        m.component.toLowerCase().includes(q) ||
        (m.hf_repo ?? "").toLowerCase().includes(q),
    );
  }, [modelFilter, storage?.models]);

  const handleSaveManagedDir = async () => {
    setSavingManaged(true);
    setError(null);
    try {
      const updated = await api.updateModelStorage({
        managed_models_dir: managedInput.trim() || null,
      });
      setStorage(updated);
      setManagedInput(updated.managed_models_dir ?? "");
      toast.success(
        updated.managed_models_dir
          ? "Managed model storage updated"
          : "Managed model storage reset to system HF cache",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update managed storage";
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingManaged(false);
    }
  };

  const handleResetManagedDir = async () => {
    setSavingManaged(true);
    setError(null);
    try {
      const updated = await api.updateModelStorage({ managed_models_dir: null });
      setStorage(updated);
      setManagedInput("");
      toast.success("Using system Hugging Face cache");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reset managed storage";
      setError(msg);
    } finally {
      setSavingManaged(false);
    }
  };

  const handleAddPath = async () => {
    const trimmed = newPathInput.trim();
    if (!trimmed) return;
    setAddingPath(true);
    setError(null);
    try {
      const updated = await api.addModelPath({ path: trimmed, source: "manual" });
      setStorage(updated);
      setNewPathInput("");
      toast.success("Model folder added and indexed");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to add folder";
      setError(msg);
      toast.error(msg);
    } finally {
      setAddingPath(false);
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    setError(null);
    try {
      const res = await api.discoverModelPaths();
      setStorage(res.storage);
      if ((res.added_paths ?? 0) > 0) {
        toast.success(
          `Found ${res.added_paths} new folder${res.added_paths === 1 ? "" : "s"} (${res.scanned_models ?? 0} models indexed)`,
        );
      } else {
        toast.info(`No new folders found (${res.scanned_models ?? 0} models indexed)`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Auto-detection failed";
      setError(msg);
      toast.error(msg);
    } finally {
      setDiscovering(false);
    }
  };

  const handleRescan = async () => {
    setScanning(true);
    setError(null);
    try {
      const updated = await api.scanModelPaths();
      setStorage(updated);
      toast.success(`Indexed ${updated.total_models ?? 0} local models`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Rescan failed";
      setError(msg);
      toast.error(msg);
    } finally {
      setScanning(false);
    }
  };

  const handleTogglePath = async (pathId: string, enabled: boolean) => {
    setBusyPathId(pathId);
    try {
      const updated = await api.toggleModelPath(pathId, { enabled });
      setStorage(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update folder");
    } finally {
      setBusyPathId(null);
    }
  };

  const handleRemovePath = async (pathId: string) => {
    setBusyPathId(pathId);
    try {
      const updated = await api.removeModelPath(pathId);
      setStorage(updated);
      toast.success("Model folder removed from registry");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove folder");
    } finally {
      setBusyPathId(null);
    }
  };

  const handleCopyModelPath = async (model: IndexedModelInfo) => {
    try {
      await navigator.clipboard.writeText(model.path);
      setCopiedModelId(model.id);
      toast.success("Model path copied");
      window.setTimeout(() => setCopiedModelId(null), 1800);
    } catch {
      toast.error("Failed to copy model path");
    }
  };

  if (!backendReady) {
    return (
      <Alert>
        <AlertCircle className="size-3.5" />
        <AlertDescription className="text-xs">
          Model storage settings become available once the local backend is connected.
        </AlertDescription>
      </Alert>
    );
  }

  if (loading && !storage) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
        <Spinner className="mr-2 size-4" />
        Loading model registry...
      </div>
    );
  }

  const paths = storage?.paths ?? [];
  const totalModels = storage?.total_models ?? 0;
  const totalSizeBytes = storage?.total_size_bytes ?? 0;

  return (
    <FieldGroup>
      {/* 1. Managed Storage (HF_HOME) */}
      <Field>
        <FieldLabel htmlFor="settings-managed-models-dir" className="text-xs font-medium">
          Managed Downloads Folder (HF_HOME)
        </FieldLabel>
        <div className="flex items-center gap-1.5">
          <Input
            id="settings-managed-models-dir"
            value={managedInput}
            onChange={(e) => setManagedInput(e.target.value)}
            placeholder={storage?.effective_hf_home ?? "~/.cache/huggingface"}
            className="flex-1 font-mono text-xs"
            spellCheck={false}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={savingManaged || !managedDirty}
            onClick={() => void handleSaveManagedDir()}
          >
            {savingManaged && <Spinner className="size-3.5" />}
            Save
          </Button>
          {storage?.managed_models_dir && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={savingManaged}
              onClick={() => void handleResetManagedDir()}
            >
              Reset
            </Button>
          )}
        </div>
        <FieldDescription className="text-xs leading-relaxed">
          Active cache:{" "}
          <code className="break-all">{storage?.effective_hf_home ?? "~/.cache/huggingface"}</code>.
          Stored outside the app binary so weights persist across updates and stay shared with{" "}
          <code>diffusers</code> and <code>ai-toolkit</code>.
        </FieldDescription>
      </Field>

      <FieldSeparator />

      {/* 2. External Search Paths (Hybrid Virtual Registry — no symlinks) */}
      <Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <FieldTitle className="text-xs">External Model Folders</FieldTitle>
            <FieldDescription className="text-xs">
              Index existing ComfyUI, HF cache, Stability Matrix, or WebUI folders without symlinks
              or copying weights.
            </FieldDescription>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={discovering || scanning}
              onClick={() => void handleDiscover()}
            >
              {discovering ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}
              Auto-detect
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={scanning || discovering || paths.length === 0}
              onClick={() => void handleRescan()}
            >
              {scanning ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
              Rescan
            </Button>
          </div>
        </div>

        {/* Manual add path input */}
        <div className="mt-2 flex items-center gap-1.5">
          <Input
            value={newPathInput}
            onChange={(e) => setNewPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAddPath();
              }
            }}
            placeholder="Add folder path (e.g. D:\ComfyUI\models)"
            className="flex-1 font-mono text-xs"
            spellCheck={false}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={addingPath || !newPathInput.trim()}
            onClick={() => void handleAddPath()}
          >
            {addingPath ? <Spinner className="size-3.5" /> : <FolderPlus className="size-3.5" />}
            Add
          </Button>
        </div>

        {/* Configured paths list */}
        {paths.length === 0 ? (
          <div className="mt-2 rounded-lg border border-dashed bg-muted/15 px-3 py-4 text-center text-xs text-muted-foreground">
            No external model folders configured yet. Click <strong>Auto-detect</strong> to find
            Hugging Face, ComfyUI, Stability Matrix, or WebUI directories automatically.
          </div>
        ) : (
          <div className="mt-2 space-y-1.5">
            {paths.map((item) => {
              const busy = busyPathId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium">{item.label}</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {SOURCE_LABELS[item.source ?? "manual"]}
                      </Badge>
                      {item.exists === false ? (
                        <Badge variant="destructive" className="gap-1 text-[10px]">
                          <AlertTriangle className="size-2.5" />
                          Missing
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] tabular-nums">
                          {item.model_count ?? 0}{" "}
                          {(item.model_count ?? 0) === 1 ? "model" : "models"}
                        </Badge>
                      )}
                    </div>
                    <div
                      className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
                      title={item.path}
                    >
                      {item.path}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Switch
                      aria-label={`Toggle ${item.label}`}
                      disabled={busy}
                      checked={Boolean(item.enabled)}
                      onCheckedChange={(checked) => void handleTogglePath(item.id, checked)}
                    />
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            disabled={busy}
                            aria-label={`Remove ${item.label}`}
                            onClick={() => void handleRemovePath(item.id)}
                          />
                        }
                      >
                        <Trash2 className="size-3.5 text-muted-foreground" />
                      </TooltipTrigger>
                      <TooltipContent>Remove folder</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Field>

      <FieldSeparator />

      {/* 3. Virtual Model Registry (Header-indexed models) */}
      <Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FieldTitle className="flex items-center gap-1.5 text-xs">
              <Boxes className="size-3.5 text-muted-foreground" />
              Indexed Local Models
            </FieldTitle>
            <Badge variant="secondary" className="text-[10px] tabular-nums">
              {totalModels} · {formatGbOrMb(totalSizeBytes)}
            </Badge>
          </div>
          {totalModels > 4 && (
            <div className="relative w-44">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder="Filter models..."
                className="h-7 pl-7 text-xs"
              />
            </div>
          )}
        </div>
        <FieldDescription className="text-xs">
          Classified via fast <code>.safetensors</code> header reads, <code>model_index.json</code>,
          and <code>config.json</code> (sharded HF models are grouped automatically).
        </FieldDescription>

        {filteredModels.length > 0 && (
          <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {filteredModels.map((model) => {
              const showComponent = model.component !== "vlm" || model.architecture !== "vlm";
              return (
                <div
                  key={model.id}
                  className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium" title={model.path}>
                      {model.hf_repo ?? model.filename}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {model.architecture !== "unknown" && (
                        <Badge variant="secondary" className="text-[10px]">
                          {ARCH_LABELS[model.architecture]}
                        </Badge>
                      )}
                      {showComponent && (
                        <Badge variant="outline" className="text-[10px]">
                          {COMPONENT_LABELS[model.component]}
                        </Badge>
                      )}
                      {model.format === "transformers" && (
                        <Badge variant="outline" className="text-[10px]">
                          HF Snapshot
                        </Badge>
                      )}
                      {model.precision !== "unknown" && (
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {model.precision}
                        </Badge>
                      )}
                      <span className="text-[10px] tabular-nums text-muted-foreground">
                        {formatGbOrMb(model.size_bytes)}
                      </span>
                    </div>
                  </div>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="shrink-0"
                          aria-label={`Copy path for ${model.hf_repo ?? model.filename}`}
                          onClick={() => void handleCopyModelPath(model)}
                        />
                      }
                    >
                      {copiedModelId === model.id ? (
                        <Check className="size-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="size-3.5 text-muted-foreground" />
                      )}
                    </TooltipTrigger>
                    <TooltipContent>
                      {copiedModelId === model.id ? "Copied!" : "Copy local path"}
                    </TooltipContent>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        )}
      </Field>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-3.5" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
    </FieldGroup>
  );
}
