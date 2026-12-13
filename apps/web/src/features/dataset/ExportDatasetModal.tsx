import { AlertTriangle, Archive, CheckCircle2, Download, FolderOutput } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  api,
  type DatasetAnalyticsResponse,
  type DatasetExportRequest,
  type DatasetItem,
  type DatasetSummary,
} from "@/lib/api";
import { formatFileSize } from "@/lib/format";

interface ExportDatasetModalProps {
  open: boolean;
  dataset: DatasetSummary;
  items: DatasetItem[];
  analytics: DatasetAnalyticsResponse | null;
  selectedIds: string[];
  onClose: () => void;
}

type ExportTarget = "zip" | "folder";
type ExportFormat = NonNullable<DatasetExportRequest["format"]>;
type ExportImageFormat = NonNullable<DatasetExportRequest["image_format"]>;

const FORMAT_OPTIONS: Array<{ value: ExportFormat; label: string; hint: string }> = [
  {
    value: "flat",
    label: "Flat (ai-toolkit / OneTrainer / SimpleTuner)",
    hint: "image.png + image.txt sidecar pairs in the root folder.",
  },
  {
    value: "kohya",
    label: "Kohya_ss ({repeats}_{concept}/)",
    hint: "Places images and .txt captions inside a repeats_concept subfolder.",
  },
  {
    value: "huggingface",
    label: "HuggingFace ImageFolder (metadata.jsonl)",
    hint: "Exports images alongside a metadata.jsonl manifest.",
  },
];

const IMAGE_FORMAT_OPTIONS: Array<{ value: ExportImageFormat; label: string }> = [
  { value: "original", label: "Original (keep format, re-encode if cropped)" },
  { value: "png", label: "PNG (lossless)" },
  { value: "jpg", label: "JPEG (95% quality)" },
  { value: "webp", label: "WebP (95% quality)" },
];

const MAX_RES_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "none", label: "Keep original size" },
  { value: "2048", label: "Max 2048px long side" },
  { value: "1536", label: "Max 1536px long side" },
  { value: "1024", label: "Max 1024px long side" },
];

const CYRILLIC_MAP: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  і: "i",
  ї: "yi",
  є: "ye",
  ґ: "g",
};

function slugifyPreview(name: string, fallback = "dataset"): string {
  const translit = name
    .trim()
    .split("")
    .map((ch) => {
      const low = ch.toLowerCase();
      if (low in CYRILLIC_MAP) {
        const mapped = CYRILLIC_MAP[low];
        return ch === ch.toUpperCase() && mapped
          ? mapped[0].toUpperCase() + mapped.slice(1)
          : mapped;
      }
      return ch;
    })
    .join("");
  const cleaned = translit
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .replace(/_{2,}/g, "_");
  return cleaned || fallback;
}

export function ExportDatasetModal({
  open,
  dataset,
  items,
  analytics,
  selectedIds,
  onClose,
}: ExportDatasetModalProps) {
  const [target, setTarget] = useState<ExportTarget>("zip");
  const [format, setFormat] = useState<ExportFormat>("flat");
  const [imageFormat, setImageFormat] = useState<ExportImageFormat>("original");
  const [maxResChoice, setMaxResChoice] = useState<string>("none");
  const [applyCrops, setApplyCrops] = useState(true);
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [renameSequential, setRenameSequential] = useState(false);
  const [includeManifest, setIncludeManifest] = useState(true);
  const [onlySelected, setOnlySelected] = useState(false);
  const [kohyaRepeats, setKohyaRepeats] = useState(10);
  const [customFilename, setCustomFilename] = useState("");
  const [exportDateStr] = useState(() => new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const [destinationPath, setDestinationPath] = useState("");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFolderResult, setLastFolderResult] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const matchingCount = useMemo(() => {
    let list = items;
    if (onlySelected && selectedSet.size > 0) {
      list = list.filter((it) => selectedSet.has(it.id));
    }
    if (!includeExcluded) {
      list = list.filter((it) => it.status !== "excluded");
    }
    if (onlyTagged) {
      list = list.filter((it) => it.caption.trim() !== "");
    }
    return list.length;
  }, [items, onlySelected, selectedSet, includeExcluded, onlyTagged]);

  const croppedCount = useMemo(
    () =>
      items.filter((it) => Boolean(it.crop) && (includeExcluded || it.status !== "excluded"))
        .length,
    [items, includeExcluded],
  );

  const defaultZipName = useMemo(() => {
    const dsSlug = slugifyPreview(dataset.name, slugifyPreview(dataset.trigger_word, dataset.id));
    const parts = [dsSlug];
    if (dataset.trigger_word.trim()) {
      const trigSlug = slugifyPreview(dataset.trigger_word, "");
      if (trigSlug && !dsSlug.toLowerCase().includes(trigSlug.toLowerCase())) {
        parts.push(trigSlug);
      }
    }
    parts.push(`${matchingCount}img`, format, exportDateStr);
    return `${parts.join("_")}.zip`;
  }, [dataset.id, dataset.name, dataset.trigger_word, exportDateStr, format, matchingCount]);

  const resolvedZipPreview = useMemo(() => {
    if (!customFilename.trim()) return defaultZipName;
    const raw = customFilename.trim().replace(/\.zip$/i, "");
    return `${slugifyPreview(raw, "dataset_export")}.zip`;
  }, [customFilename, defaultZipName]);

  const previewLayout = useMemo(() => {
    const ext = imageFormat === "original" ? "png" : imageFormat;
    const stem = renameSequential ? "0001" : "photo_01";
    const manifestSuffix = includeManifest ? " + lora_studio_manifest.json" : "";
    if (format === "kohya") {
      const folder = `${Math.max(1, kohyaRepeats)}_${slugifyPreview(dataset.trigger_word || dataset.name, "concept")}`;
      return `${folder}/${stem}.${ext} + ${stem}.txt${manifestSuffix}`;
    }
    if (format === "huggingface") {
      return `${stem}.${ext} + metadata.jsonl${manifestSuffix}`;
    }
    return `${stem}.${ext} + ${stem}.txt${manifestSuffix}`;
  }, [
    dataset.name,
    dataset.trigger_word,
    format,
    imageFormat,
    includeManifest,
    kohyaRepeats,
    renameSequential,
  ]);

  const preflightWarnings = useMemo(
    () => (analytics?.warnings ?? []).filter((w) => w.severity !== "info").slice(0, 4),
    [analytics],
  );

  const handleExport = async () => {
    setError(null);
    setLastFolderResult(null);
    if (matchingCount === 0) {
      setError("No images match the selected export filters.");
      return;
    }
    if (target === "folder" && !destinationPath.trim()) {
      setError("Enter a destination folder path on disk.");
      return;
    }

    const basePayload: DatasetExportRequest = {
      format,
      image_format: imageFormat,
      apply_crops: applyCrops,
      include_excluded: includeExcluded,
      only_tagged: onlyTagged,
      rename_sequential: renameSequential,
      kohya_repeats: Math.max(1, Math.min(500, Number.isFinite(kohyaRepeats) ? kohyaRepeats : 10)),
      max_resolution: maxResChoice === "none" ? undefined : Number(maxResChoice),
      include_manifest: includeManifest,
      custom_filename: customFilename.trim() || undefined,
      item_ids: onlySelected && selectedIds.length > 0 ? selectedIds : undefined,
    };

    setExporting(true);
    try {
      if (target === "zip") {
        const res = await api.exportDatasetZip(dataset.id, basePayload, resolvedZipPreview);
        toast.success(`Exported ${res.filename} (${formatFileSize(res.size)})`);
        onClose();
      } else {
        const res = await api.exportDatasetFolder(dataset.id, {
          ...basePayload,
          destination_path: destinationPath.trim(),
        });
        setLastFolderResult(res.output_path);
        toast.success(
          `Exported ${res.exported_count} image(s) (${formatFileSize(res.total_bytes)}) to folder`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dataset export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !exporting) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Export Prepared Dataset</DialogTitle>
          <DialogDescription>
            Package &ldquo;{dataset.name}&rdquo; with captions, saved crops, and an optional LoRA
            Studio manifest for instant re-import.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          {preflightWarnings.length > 0 && (
            <Alert className="border-amber-500/35 bg-amber-500/5">
              <AlertTriangle className="text-amber-500" />
              <AlertTitle className="text-xs text-amber-600 dark:text-amber-400">
                Pre-flight Dataset Checks ({preflightWarnings.length})
              </AlertTitle>
              <AlertDescription className="mt-1 space-y-0.5 text-[11px]">
                {preflightWarnings.map((w) => (
                  <div key={w.code}>• {w.title}</div>
                ))}
              </AlertDescription>
            </Alert>
          )}

          <Tabs
            value={target}
            onValueChange={(v) => {
              setTarget(v as ExportTarget);
              setError(null);
              setLastFolderResult(null);
            }}
          >
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="zip" className="text-xs">
                <Archive className="size-3.5" />
                ZIP Archive
              </TabsTrigger>
              <TabsTrigger value="folder" className="text-xs">
                <FolderOutput className="size-3.5" />
                Local Folder
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="export-format" className="text-xs text-muted-foreground">
                Dataset Layout
              </FieldLabel>
              <Select
                value={format}
                onValueChange={(v) => {
                  if (v) setFormat(v as ExportFormat);
                }}
                disabled={exporting}
              >
                <SelectTrigger id="export-format" className="w-full">
                  <SelectValue>
                    {FORMAT_OPTIONS.find((o) => o.value === format)?.label ?? format}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription className="text-[11px]">
                {FORMAT_OPTIONS.find((o) => o.value === format)?.hint}
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="export-image-format" className="text-xs text-muted-foreground">
                Image Format
              </FieldLabel>
              <Select
                value={imageFormat}
                onValueChange={(v) => {
                  if (v) setImageFormat(v as ExportImageFormat);
                }}
                disabled={exporting}
              >
                <SelectTrigger id="export-image-format" className="w-full">
                  <SelectValue>
                    {IMAGE_FORMAT_OPTIONS.find((o) => o.value === imageFormat)?.label ??
                      imageFormat}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {IMAGE_FORMAT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="export-max-res" className="text-xs text-muted-foreground">
                Downscale Oversized Photos
              </FieldLabel>
              <Select
                value={maxResChoice}
                onValueChange={(v) => {
                  if (v) setMaxResChoice(v);
                }}
                disabled={exporting}
              >
                <SelectTrigger id="export-max-res" className="w-full">
                  <SelectValue>
                    {MAX_RES_OPTIONS.find((o) => o.value === maxResChoice)?.label ?? maxResChoice}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {MAX_RES_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {format === "kohya" && (
              <Field>
                <FieldLabel
                  htmlFor="export-kohya-repeats"
                  className="text-xs text-muted-foreground"
                >
                  Kohya Repeats
                </FieldLabel>
                <Input
                  id="export-kohya-repeats"
                  type="number"
                  min={1}
                  max={500}
                  value={kohyaRepeats}
                  onChange={(e) => setKohyaRepeats(Number(e.target.value) || 1)}
                  disabled={exporting}
                />
              </Field>
            )}

            {target === "zip" && (
              <Field className={format === "kohya" ? "" : "sm:col-span-2"}>
                <FieldLabel htmlFor="export-zip-name" className="text-xs text-muted-foreground">
                  Archive Filename (optional)
                </FieldLabel>
                <Input
                  id="export-zip-name"
                  type="text"
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  placeholder={defaultZipName}
                  disabled={exporting}
                />
              </Field>
            )}
          </div>

          {target === "folder" && (
            <Field>
              <FieldLabel htmlFor="export-dest-path" className="text-xs text-muted-foreground">
                Destination Folder Path
              </FieldLabel>
              <Input
                id="export-dest-path"
                type="text"
                value={destinationPath}
                onChange={(e) => setDestinationPath(e.target.value)}
                placeholder="e.g. D:\loras\datasets\my_dataset"
                disabled={exporting}
              />
              <FieldDescription className="text-[11px]">
                Created automatically if it does not exist.
              </FieldDescription>
            </Field>
          )}

          <div className="grid gap-2.5 sm:grid-cols-2">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="export-apply-crops"
                checked={applyCrops}
                onCheckedChange={(checked) => setApplyCrops(checked === true)}
                disabled={exporting}
              />
              <FieldLabel
                htmlFor="export-apply-crops"
                className="cursor-pointer text-xs font-normal"
              >
                Apply saved crop frames{croppedCount > 0 ? ` (${croppedCount})` : ""}
              </FieldLabel>
            </Field>

            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="export-only-tagged"
                checked={onlyTagged}
                onCheckedChange={(checked) => setOnlyTagged(checked === true)}
                disabled={exporting}
              />
              <FieldLabel
                htmlFor="export-only-tagged"
                className="cursor-pointer text-xs font-normal"
              >
                Only captioned images
              </FieldLabel>
            </Field>

            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="export-include-excluded"
                checked={includeExcluded}
                onCheckedChange={(checked) => setIncludeExcluded(checked === true)}
                disabled={exporting}
              />
              <FieldLabel
                htmlFor="export-include-excluded"
                className="cursor-pointer text-xs font-normal"
              >
                Include excluded images
              </FieldLabel>
            </Field>

            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="export-rename-seq"
                checked={renameSequential}
                onCheckedChange={(checked) => setRenameSequential(checked === true)}
                disabled={exporting}
              />
              <FieldLabel
                htmlFor="export-rename-seq"
                className="cursor-pointer text-xs font-normal"
              >
                Sequential names (0001...)
              </FieldLabel>
            </Field>

            <Field orientation="horizontal" className="w-auto sm:col-span-2">
              <Checkbox
                id="export-include-manifest"
                checked={includeManifest}
                onCheckedChange={(checked) => setIncludeManifest(checked === true)}
                disabled={exporting}
              />
              <FieldLabel
                htmlFor="export-include-manifest"
                className="cursor-pointer text-xs font-normal"
              >
                Include LoRA Studio manifest (enables 1-click collection re-import)
              </FieldLabel>
            </Field>

            {selectedIds.length > 0 && (
              <Field orientation="horizontal" className="w-auto sm:col-span-2">
                <Checkbox
                  id="export-only-selected"
                  checked={onlySelected}
                  onCheckedChange={(checked) => setOnlySelected(checked === true)}
                  disabled={exporting}
                />
                <FieldLabel
                  htmlFor="export-only-selected"
                  className="cursor-pointer text-xs font-normal"
                >
                  Only selected ({selectedIds.length})
                </FieldLabel>
              </Field>
            )}
          </div>

          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[11px] text-muted-foreground">
                    {target === "zip" ? "Archive filename & layout" : "Output structure"}
                  </div>
                  {target === "zip" && (
                    <div className="truncate font-mono text-[11px] font-medium text-primary">
                      {resolvedZipPreview}
                    </div>
                  )}
                  <div className="truncate font-mono text-[11px] text-foreground">
                    {previewLayout}
                  </div>
                </div>
                <Badge
                  variant={matchingCount > 0 ? "secondary" : "outline"}
                  className="shrink-0 tabular-nums"
                >
                  {matchingCount} / {dataset.item_count} img
                </Badge>
              </div>
            </CardContent>
          </Card>

          {error && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {lastFolderResult && (
            <Alert className="border-emerald-500/35 bg-emerald-500/10">
              <CheckCircle2 className="text-emerald-500" />
              <AlertDescription className="text-xs">
                Exported to <span className="font-mono">{lastFolderResult}</span>
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={exporting}>
            {lastFolderResult ? "Done" : "Cancel"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={exporting || matchingCount === 0}
            onClick={() => void handleExport()}
          >
            {exporting ? (
              <>
                <Spinner className="size-3.5" />
                Exporting...
              </>
            ) : target === "zip" ? (
              <>
                <Download className="size-3.5" />
                Download ZIP
              </>
            ) : (
              <>
                <FolderOutput className="size-3.5" />
                Export to Folder
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
