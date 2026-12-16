import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  api,
  type DatasetAnalyticsResponse,
  type DatasetExportRequest,
  type DatasetItem,
  type DatasetSummary,
} from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import {
  buildDefaultZipName,
  buildPreviewLayout,
  countCroppedExportItems,
  countMatchingExportItems,
  type ExportFormat,
  type ExportImageFormat,
  type ExportTarget,
  resolveZipPreview,
} from "./exportDatasetUtils";

interface UseExportDatasetFormParams {
  dataset: DatasetSummary;
  items: DatasetItem[];
  analytics: DatasetAnalyticsResponse | null;
  selectedIds: string[];
  onClose: () => void;
}

export function useExportDatasetForm({
  dataset,
  items,
  analytics,
  selectedIds,
  onClose,
}: UseExportDatasetFormParams) {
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

  const matchingCount = useMemo(
    () =>
      countMatchingExportItems(items, {
        onlySelected,
        selectedSet,
        includeExcluded,
        onlyTagged,
      }),
    [items, onlySelected, selectedSet, includeExcluded, onlyTagged],
  );

  const croppedCount = useMemo(
    () => countCroppedExportItems(items, includeExcluded),
    [items, includeExcluded],
  );

  const defaultZipName = useMemo(
    () => buildDefaultZipName(dataset, matchingCount, format, exportDateStr),
    [dataset, exportDateStr, format, matchingCount],
  );

  const resolvedZipPreview = useMemo(
    () => resolveZipPreview(customFilename, defaultZipName),
    [customFilename, defaultZipName],
  );

  const previewLayout = useMemo(
    () =>
      buildPreviewLayout({
        dataset,
        format,
        imageFormat,
        includeManifest,
        kohyaRepeats,
        renameSequential,
      }),
    [dataset, format, imageFormat, includeManifest, kohyaRepeats, renameSequential],
  );

  const preflightWarnings = useMemo(
    () => (analytics?.warnings ?? []).filter((w) => w.severity !== "info").slice(0, 4),
    [analytics],
  );

  const handleTargetChange = (nextTarget: ExportTarget) => {
    setTarget(nextTarget);
    setError(null);
    setLastFolderResult(null);
  };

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

  return {
    target,
    handleTargetChange,
    format,
    setFormat,
    imageFormat,
    setImageFormat,
    maxResChoice,
    setMaxResChoice,
    applyCrops,
    setApplyCrops,
    includeExcluded,
    setIncludeExcluded,
    onlyTagged,
    setOnlyTagged,
    renameSequential,
    setRenameSequential,
    includeManifest,
    setIncludeManifest,
    onlySelected,
    setOnlySelected,
    kohyaRepeats,
    setKohyaRepeats,
    customFilename,
    setCustomFilename,
    destinationPath,
    setDestinationPath,
    exporting,
    error,
    lastFolderResult,
    matchingCount,
    croppedCount,
    defaultZipName,
    resolvedZipPreview,
    previewLayout,
    preflightWarnings,
    handleExport,
  };
}
