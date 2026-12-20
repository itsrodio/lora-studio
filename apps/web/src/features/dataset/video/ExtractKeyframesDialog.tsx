import {
  Check,
  CheckSquare,
  Download,
  FolderOutput,
  Images,
  RefreshCw,
  Square,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  api,
  type DatasetItem,
  type DatasetSummary,
  type KeyframePreviewResponse,
  type KeyframeStrategy,
  resolveApiUrl,
} from "@/lib/api";
import { formatDurationSec } from "@/lib/format";

const FRAME_COUNT_OPTIONS = [4, 6, 8, 12, 16] as const;
const RESOLUTION_OPTIONS = [512, 768, 1024] as const;

function defaultProjectName(filename: string): string {
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  return `${stem} Keyframes`.slice(0, 120);
}

interface ExtractKeyframesDialogProps {
  item: DatasetItem | null;
  datasets: DatasetSummary[];
  onClose: () => void;
  onRefreshDatasets: () => Promise<void>;
  onOpenDataset?: (datasetId: string) => void;
}

export function ExtractKeyframesDialog({
  item,
  datasets,
  onClose,
  onRefreshDatasets,
  onOpenDataset,
}: ExtractKeyframesDialogProps) {
  const imageDatasets = useMemo(() => datasets.filter((d) => d.modality === "image"), [datasets]);
  const imageDatasetsRef = useRef(imageDatasets);
  useEffect(() => {
    imageDatasetsRef.current = imageDatasets;
  }, [imageDatasets]);
  const itemRef = useRef(item);
  useEffect(() => {
    itemRef.current = item;
  }, [item]);
  const itemId = item?.id ?? null;

  const [count, setCount] = useState<number>(8);
  const [strategy, setStrategy] = useState<KeyframeStrategy>("uniform");
  const [useTrimRange, setUseTrimRange] = useState(true);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<KeyframePreviewResponse | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());

  const [destTab, setDestTab] = useState<"project" | "export">("project");
  const [projectMode, setProjectMode] = useState<"new" | "existing">("new");
  const [newName, setNewName] = useState("");
  const [triggerWord, setTriggerWord] = useState("");
  const [targetResolution, setTargetResolution] = useState<number>(1024);
  const [existingDatasetId, setExistingDatasetId] = useState("");
  const [copyCaption, setCopyCaption] = useState(false);

  const [folderPath, setFolderPath] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const fetchPreview = useCallback(
    async (
      clip: DatasetItem,
      opts: { count: number; strategy: KeyframeStrategy; useTrimRange: boolean },
    ) => {
      setLoading(true);
      try {
        const res = await api.previewVideoKeyframes(clip.dataset_id, clip.id, {
          count: opts.count,
          strategy: opts.strategy,
          use_trim_range: opts.useTrimRange,
        });
        setPreview(res);
        setSelectedIndices(new Set(res.frames.map((f) => f.index)));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to extract keyframes");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const current = itemRef.current;
    if (!itemId || !current) {
      setPreview(null);
      setSelectedIndices(new Set());
      return;
    }
    const useTrim = Boolean(current.is_trimmed);
    setCount(8);
    setStrategy("uniform");
    setUseTrimRange(useTrim);
    setNewName(defaultProjectName(current.filename));
    setTriggerWord("");
    setCopyCaption(false);
    setDestTab("project");
    setProjectMode("new");
    setExistingDatasetId(imageDatasetsRef.current[0]?.id ?? "");
    void fetchPreview(current, { count: 8, strategy: "uniform", useTrimRange: useTrim });
  }, [itemId, fetchPreview]);

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const selectedList = useMemo(
    () => Array.from(selectedIndices).sort((a, b) => a - b),
    [selectedIndices],
  );

  const handleCommitToProject = async () => {
    if (!item || !preview || selectedList.length === 0) return;
    if (projectMode === "existing" && !existingDatasetId) {
      toast.error("Select an existing Image LoRA project");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.commitVideoKeyframesToDataset(item.dataset_id, item.id, {
        session_id: preview.session_id,
        selected_indices: selectedList,
        target_dataset_id: projectMode === "existing" ? existingDatasetId : undefined,
        new_dataset_name:
          projectMode === "new" ? newName.trim() || defaultProjectName(item.filename) : undefined,
        trigger_word: projectMode === "new" ? triggerWord.trim() : "",
        target_resolution: projectMode === "new" ? targetResolution : 1024,
        copy_clip_caption: copyCaption,
      });
      await onRefreshDatasets();
      toast.success(
        `Added ${res.imported_count} frame(s) to "${res.dataset.name}"`,
        onOpenDataset
          ? {
              action: {
                label: "Open project",
                onClick: () => {
                  onClose();
                  onOpenDataset(res.dataset.id);
                },
              },
            }
          : undefined,
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add keyframes to project");
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportZip = async () => {
    if (!item || !preview || selectedList.length === 0) return;
    setSubmitting(true);
    try {
      const res = await api.exportVideoKeyframesZip(item.dataset_id, item.id, {
        session_id: preview.session_id,
        selected_indices: selectedList,
      });
      toast.success(`Downloaded ${res.filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to download keyframes ZIP");
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportFolder = async () => {
    if (!item || !preview || selectedList.length === 0) return;
    if (!folderPath.trim()) {
      toast.error("Enter a destination folder path");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.exportVideoKeyframesFolder(item.dataset_id, item.id, {
        session_id: preview.session_id,
        selected_indices: selectedList,
        destination_path: folderPath.trim(),
      });
      toast.success(`Exported ${res.exported_count} frame(s) to ${res.output_path}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export keyframes to folder");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Images className="size-4 text-violet-500" aria-hidden="true" />
            <span className="truncate">Extract Keyframes — {item?.filename ?? "Clip"}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Sample representative frames for VLM tagging, an Image LoRA project, or local export.
          </DialogDescription>
        </DialogHeader>

        {item && (
          <div className="space-y-4">
            {/* Sampling controls */}
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground">Frames</span>
                <Select
                  value={String(count)}
                  onValueChange={(v) => {
                    if (v) setCount(Number(v));
                  }}
                  disabled={loading || submitting}
                >
                  <SelectTrigger className="h-8 w-20 text-xs">
                    <SelectValue>{count}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {FRAME_COUNT_OPTIONS.map((n) => (
                      <SelectItem key={n} value={String(n)} className="text-xs">
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <span className="text-[11px] font-medium text-muted-foreground">Strategy</span>
                <div className="flex rounded-md border border-border bg-background p-0.5">
                  {(["uniform", "scene"] as const).map((s) => (
                    <Button
                      key={s}
                      type="button"
                      size="xs"
                      variant={strategy === s ? "secondary" : "ghost"}
                      className="h-7 px-2.5 text-xs"
                      disabled={loading || submitting}
                      onClick={() => setStrategy(s)}
                    >
                      {s === "uniform" ? "Uniform" : "Scene Changes"}
                    </Button>
                  ))}
                </div>
              </div>

              {item.is_trimmed && (
                <label className="flex h-8 cursor-pointer items-center gap-1.5 px-1 text-xs">
                  <Checkbox
                    checked={useTrimRange}
                    disabled={loading || submitting}
                    onCheckedChange={(checked) => setUseTrimRange(Boolean(checked))}
                  />
                  <span>Use trim range</span>
                </label>
              )}

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto h-8 text-xs"
                disabled={loading || submitting}
                onClick={() => void fetchPreview(item, { count, strategy, useTrimRange })}
              >
                {loading ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
                Re-extract
              </Button>
            </div>

            {/* Frame preview grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {preview
                    ? `${selectedList.length} of ${preview.frames.length} selected (${formatDurationSec(preview.trim_start_sec)} – ${formatDurationSec(preview.trim_end_sec)})`
                    : "Extracting frames..."}
                </span>
                {preview && preview.frames.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setSelectedIndices(new Set(preview.frames.map((f) => f.index)))
                      }
                    >
                      <CheckSquare className="size-3" />
                      Select all
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setSelectedIndices(new Set())}
                    >
                      <Square className="size-3" />
                      Clear
                    </Button>
                  </div>
                )}
              </div>

              {loading && !preview ? (
                <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-border">
                  <Spinner className="size-6 text-primary" />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(preview?.frames ?? []).map((frame) => {
                    const checked = selectedIndices.has(frame.index);
                    return (
                      <button
                        key={`${preview?.session_id}-${frame.index}`}
                        type="button"
                        onClick={() => toggleIndex(frame.index)}
                        aria-pressed={checked}
                        className={`group relative overflow-hidden rounded-lg border text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          checked
                            ? "border-primary ring-2 ring-primary/40"
                            : "border-border opacity-60 hover:opacity-100"
                        }`}
                      >
                        <AspectRatio ratio={16 / 9} className="bg-black">
                          <img
                            src={resolveApiUrl(frame.preview_url)}
                            alt={`Keyframe at ${formatDurationSec(frame.timestamp_sec)}`}
                            className="size-full object-contain"
                          />
                        </AspectRatio>
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-1.5 left-1.5 flex size-4 items-center justify-center rounded border shadow-sm ${
                            checked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-white/80 bg-black/50 text-transparent"
                          }`}
                        >
                          <Check className="size-3" strokeWidth={2.5} />
                        </span>
                        <div className="pointer-events-none absolute right-1.5 bottom-1.5 flex items-center gap-1">
                          <Badge className="h-4 border-0 bg-black/75 px-1 text-[10px] tabular-nums text-white">
                            {formatDurationSec(frame.timestamp_sec)}
                          </Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Destination tabs */}
            <Tabs
              value={destTab}
              onValueChange={(v) => setDestTab(v === "export" ? "export" : "project")}
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="project" className="text-xs">
                  <Images className="size-3.5" />
                  Image LoRA Project
                </TabsTrigger>
                <TabsTrigger value="export" className="text-xs">
                  <FolderOutput className="size-3.5" />
                  Local Folder / ZIP
                </TabsTrigger>
              </TabsList>

              <TabsContent value="project" className="space-y-3 pt-3">
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={projectMode === "new" ? "secondary" : "outline"}
                    onClick={() => setProjectMode("new")}
                  >
                    New Image project
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={projectMode === "existing" ? "secondary" : "outline"}
                    disabled={imageDatasets.length === 0}
                    onClick={() => setProjectMode("existing")}
                  >
                    Existing Image project ({imageDatasets.length})
                  </Button>
                </div>

                {projectMode === "new" ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field className="sm:col-span-2">
                      <FieldLabel htmlFor="kf-proj-name" className="text-xs">
                        Project Name
                      </FieldLabel>
                      <Input
                        id="kf-proj-name"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="kf-proj-res" className="text-xs">
                        Target Resolution
                      </FieldLabel>
                      <Select
                        value={String(targetResolution)}
                        onValueChange={(v) => {
                          if (v) setTargetResolution(Number(v));
                        }}
                      >
                        <SelectTrigger id="kf-proj-res" className="h-8 text-xs">
                          <SelectValue>{targetResolution}px</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {RESOLUTION_OPTIONS.map((r) => (
                            <SelectItem key={r} value={String(r)} className="text-xs">
                              {r}px
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field className="sm:col-span-3">
                      <FieldLabel htmlFor="kf-proj-trigger" className="text-xs">
                        Trigger Word (optional)
                      </FieldLabel>
                      <Input
                        id="kf-proj-trigger"
                        value={triggerWord}
                        onChange={(e) => setTriggerWord(e.target.value)}
                        placeholder="ohwx person"
                        className="h-8 text-xs"
                      />
                    </Field>
                  </div>
                ) : (
                  <Field>
                    <FieldLabel htmlFor="kf-existing-proj" className="text-xs">
                      Destination Image LoRA Project
                    </FieldLabel>
                    <Select
                      value={existingDatasetId}
                      onValueChange={(v) => {
                        if (v) setExistingDatasetId(v);
                      }}
                    >
                      <SelectTrigger id="kf-existing-proj" className="h-8 text-xs">
                        <SelectValue>
                          {imageDatasets.find((d) => d.id === existingDatasetId)?.name ??
                            "Select project..."}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {imageDatasets.map((ds) => (
                          <SelectItem key={ds.id} value={ds.id} className="text-xs">
                            {ds.name} ({ds.item_count} imgs)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                {item.caption.trim() && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <Checkbox
                      checked={copyCaption}
                      onCheckedChange={(checked) => setCopyCaption(Boolean(checked))}
                    />
                    <span>Copy clip caption to extracted frames</span>
                  </label>
                )}
              </TabsContent>

              <TabsContent value="export" className="space-y-3 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-xs text-muted-foreground">
                    Download selected PNG keyframes as a ZIP archive.
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={submitting || loading || !preview || selectedList.length === 0}
                    onClick={() => void handleExportZip()}
                  >
                    {submitting ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <Download className="size-3.5" />
                    )}
                    Download ZIP ({selectedList.length})
                  </Button>
                </div>

                <Field>
                  <FieldLabel htmlFor="kf-export-folder" className="text-xs">
                    Or save PNGs to a local folder
                  </FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id="kf-export-folder"
                      value={folderPath}
                      onChange={(e) => setFolderPath(e.target.value)}
                      placeholder="C:\Users\...\keyframes"
                      className="h-8 flex-1 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        submitting ||
                        loading ||
                        !preview ||
                        selectedList.length === 0 ||
                        !folderPath.trim()
                      }
                      onClick={() => void handleExportFolder()}
                    >
                      <FolderOutput className="size-3.5" />
                      Export Folder
                    </Button>
                  </div>
                </Field>
              </TabsContent>
            </Tabs>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            Close
          </Button>
          {destTab === "project" && (
            <Button
              type="button"
              disabled={submitting || loading || !preview || selectedList.length === 0}
              onClick={() => void handleCommitToProject()}
            >
              {submitting ? <Spinner className="size-3.5" /> : <Images className="size-3.5" />}
              Add {selectedList.length} Frame{selectedList.length === 1 ? "" : "s"} to Project
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
