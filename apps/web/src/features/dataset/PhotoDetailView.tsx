import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Maximize2,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  type CropBox,
  type DatasetItem,
  type DatasetSummary,
  type ImageTransformRequest,
  resolveApiUrl,
  type TagFrequency,
} from "@/lib/api";

interface PhotoDetailViewProps {
  dataset: DatasetSummary;
  item: DatasetItem;
  items: DatasetItem[];
  datasetTags: TagFrequency[];
  imageRevision: number;
  onBack: () => void;
  onSelectPhoto: (itemId: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<void>;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onTransformImage: (itemId: string, req: ImageTransformRequest) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onOpenAutotagSingle: (itemId: string) => void;
}

const ASPECT_PRESETS: Array<{ label: string; ratio: number | null }> = [
  { label: "Free", ratio: null },
  { label: "1:1", ratio: 1 },
  { label: "4:5", ratio: 4 / 5 },
  { label: "3:4", ratio: 3 / 4 },
  { label: "4:3", ratio: 4 / 3 },
  { label: "2:3", ratio: 2 / 3 },
  { label: "3:2", ratio: 3 / 2 },
  { label: "9:16", ratio: 9 / 16 },
  { label: "16:9", ratio: 16 / 9 },
];

type ResizeHandle = "nw" | "ne" | "sw" | "se";

function buildCenteredCrop(
  imgWidth: number,
  imgHeight: number,
  targetRatio: number,
  scale: number,
  label: string,
): CropBox {
  const imgRatio = imgWidth / Math.max(imgHeight, 1);
  let w: number;
  let h: number;
  if (imgRatio > targetRatio) {
    h = scale;
    w = (h * targetRatio) / imgRatio;
  } else {
    w = scale;
    h = (w * imgRatio) / targetRatio;
  }
  w = Math.min(1, Math.max(0.08, w));
  h = Math.min(1, Math.max(0.08, h));
  return {
    x: Number(((1 - w) / 2).toFixed(4)),
    y: Number(((1 - h) / 2).toFixed(4)),
    width: Number(w.toFixed(4)),
    height: Number(h.toFixed(4)),
    aspect_label: label,
  };
}

function parseTags(caption: string): string[] {
  if (!caption.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of caption.split(",")) {
    const trimmed = raw.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PhotoDetailView({
  dataset,
  item,
  items,
  datasetTags,
  imageRevision,
  onBack,
  onSelectPhoto,
  onSaveCaption,
  onSaveCrop,
  onTransformImage,
  onToggleExclude,
  onDeletePhoto,
  onOpenAutotagSingle,
}: PhotoDetailViewProps) {
  const [toolMode, setToolMode] = useState<"view" | "crop">("view");
  const [showCropOverlay, setShowCropOverlay] = useState(true);

  // Zoom & Pan state (view mode)
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Crop state
  const [crop, setCrop] = useState<CropBox>(() =>
    item.crop ? item.crop : buildCenteredCrop(item.width, item.height, 1, 0.9, "1:1"),
  );
  const [cropScale, setCropScale] = useState(() =>
    item.crop ? Math.max(item.crop.width, item.crop.height) : 0.9,
  );
  const cropStageRef = useRef<HTMLDivElement>(null);
  const cropDragRef = useRef<
    | {
        mode: "move";
        startX: number;
        startY: number;
        orig: CropBox;
      }
    | {
        mode: "resize";
        handle: ResizeHandle;
        startX: number;
        startY: number;
        orig: CropBox;
      }
    | null
  >(null);

  // Caption & tags state
  const [captionDraft, setCaptionDraft] = useState(item.caption);
  const [newTagInput, setNewTagInput] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);
  const [savingCrop, setSavingCrop] = useState(false);
  const [transforming, setTransforming] = useState(false);

  // Sync local state when item changes
  useEffect(() => {
    setCaptionDraft(item.caption);
  }, [item.id, item.caption]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setCrop(item.crop ?? buildCenteredCrop(item.width, item.height, 1, 0.9, "1:1"));
    setCropScale(item.crop ? Math.max(item.crop.width, item.crop.height) : 0.9);
  }, [item.id, item.width, item.height, item.crop]);

  const currentIndex = useMemo(() => items.findIndex((it) => it.id === item.id), [items, item.id]);
  const prevItem = currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextItem =
    currentIndex !== -1 && currentIndex < items.length - 1 ? items[currentIndex + 1] : null;

  const isCaptionDirty = captionDraft !== item.caption;

  const handleSaveCaption = useCallback(async () => {
    if (!isCaptionDirty || savingCaption) return;
    setSavingCaption(true);
    try {
      await onSaveCaption(item.id, captionDraft);
    } finally {
      setSavingCaption(false);
    }
  }, [captionDraft, isCaptionDirty, item.id, onSaveCaption, savingCaption]);

  // Keyboard shortcuts: Left/Right to navigate, Esc to exit crop or go back, Ctrl+S to save caption
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveCaption();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (isEditable) return;

      if (e.key === "ArrowLeft" && prevItem) {
        e.preventDefault();
        onSelectPhoto(prevItem.id);
      } else if (e.key === "ArrowRight" && nextItem) {
        e.preventDefault();
        onSelectPhoto(nextItem.id);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (toolMode === "crop") {
          setToolMode("view");
        } else {
          onBack();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveCaption, nextItem, onBack, onSelectPhoto, prevItem, toolMode]);

  const imageUrl = useMemo(() => {
    const base = resolveApiUrl(item.image_url);
    return imageRevision > 0 ? `${base}?v=${imageRevision}` : base;
  }, [item.image_url, imageRevision]);

  const draftTags = useMemo(() => parseTags(captionDraft), [captionDraft]);
  const draftTagSet = useMemo(() => new Set(draftTags.map((t) => t.toLowerCase())), [draftTags]);

  const suggestedTags = useMemo(
    () => datasetTags.filter((t) => !draftTagSet.has(t.tag.toLowerCase())).slice(0, 14),
    [datasetTags, draftTagSet],
  );

  const wordCount = useMemo(() => {
    const trimmed = captionDraft.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [captionDraft]);

  const appendTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean || draftTagSet.has(clean.toLowerCase())) return;
    setCaptionDraft((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return clean;
      return trimmed.endsWith(",") ? `${trimmed} ${clean}` : `${trimmed}, ${clean}`;
    });
  };

  const removeTag = (tagToRemove: string) => {
    const lower = tagToRemove.toLowerCase();
    const next = draftTags.filter((t) => t.toLowerCase() !== lower);
    setCaptionDraft(next.join(", "));
  };

  const hasTrigger = Boolean(
    dataset.trigger_word && captionDraft.toLowerCase().includes(dataset.trigger_word.toLowerCase()),
  );

  const toggleTriggerWord = () => {
    const trigger = dataset.trigger_word.trim();
    if (!trigger) return;
    if (hasTrigger) {
      removeTag(trigger);
    } else {
      setCaptionDraft((prev) => {
        const trimmed = prev.trim();
        return trimmed ? `${trigger}, ${trimmed}` : trigger;
      });
    }
  };

  // Crop interactions
  const applyAspectPreset = (label: string, ratio: number | null, nextScale = cropScale) => {
    if (ratio === null) {
      setCrop((prev) => ({ ...prev, aspect_label: "Free" }));
      return;
    }
    setCrop(buildCenteredCrop(item.width, item.height, ratio, nextScale, label));
  };

  const handleCropScaleChange = (nextScale: number) => {
    setCropScale(nextScale);
    const preset = ASPECT_PRESETS.find((p) => p.label === crop.aspect_label);
    if (preset && preset.ratio !== null) {
      applyAspectPreset(preset.label, preset.ratio, nextScale);
    } else {
      const ratio = (crop.width * item.width) / Math.max(crop.height * item.height, 1);
      setCrop(
        buildCenteredCrop(item.width, item.height, ratio, nextScale, crop.aspect_label ?? "Free"),
      );
    }
  };

  const startCropMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropDragRef.current = {
      mode: "move",
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...crop },
    };
  };

  const startCropResize = (handle: ResizeHandle, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropDragRef.current = {
      mode: "resize",
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...crop },
    };
  };

  const onCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    const stage = cropStageRef.current;
    if (!drag || !stage) return;

    const rect = stage.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / Math.max(rect.width, 1);
    const dy = (e.clientY - drag.startY) / Math.max(rect.height, 1);

    if (drag.mode === "move") {
      const nx = Math.max(0, Math.min(1 - drag.orig.width, drag.orig.x + dx));
      const ny = Math.max(0, Math.min(1 - drag.orig.height, drag.orig.y + dy));
      setCrop((prev) => ({
        ...prev,
        x: Number(nx.toFixed(4)),
        y: Number(ny.toFixed(4)),
      }));
      return;
    }

    const minSize = 0.08;
    const preset = ASPECT_PRESETS.find((p) => p.label === drag.orig.aspect_label);
    const lockedRatio = preset?.ratio ?? null;
    const imgRatio = item.width / Math.max(item.height, 1);

    let left = drag.orig.x;
    let top = drag.orig.y;
    let right = drag.orig.x + drag.orig.width;
    let bottom = drag.orig.y + drag.orig.height;

    if (drag.handle.includes("w")) left = Math.max(0, Math.min(right - minSize, left + dx));
    if (drag.handle.includes("e")) right = Math.min(1, Math.max(left + minSize, right + dx));
    if (drag.handle.includes("n")) top = Math.max(0, Math.min(bottom - minSize, top + dy));
    if (drag.handle.includes("s")) bottom = Math.min(1, Math.max(top + minSize, bottom + dy));

    let w = right - left;
    let h = bottom - top;

    if (lockedRatio !== null) {
      // Maintain locked aspect ratio in pixel coordinates: (w * imgW) / (h * imgH) = lockedRatio
      const targetH = (w * imgRatio) / lockedRatio;
      if (
        targetH <= 1 &&
        (drag.handle.includes("s") ? top + targetH <= 1 : bottom - targetH >= 0)
      ) {
        h = Math.max(minSize, targetH);
        if (drag.handle.includes("n")) top = bottom - h;
      } else {
        const clampedW = (h * lockedRatio) / imgRatio;
        w = Math.max(minSize, Math.min(1, clampedW));
        if (drag.handle.includes("w")) left = Math.max(0, right - w);
      }
      w = Math.min(w, 1 - left);
      h = Math.min(h, 1 - top);
    }

    setCrop({
      x: Number(Math.max(0, left).toFixed(4)),
      y: Number(Math.max(0, top).toFixed(4)),
      width: Number(Math.max(minSize, w).toFixed(4)),
      height: Number(Math.max(minSize, h).toFixed(4)),
      aspect_label: drag.orig.aspect_label ?? "Free",
    });
    setCropScale(Number(Math.max(w, h).toFixed(2)));
  };

  const onCropPointerUp = () => {
    cropDragRef.current = null;
  };

  const handleSaveCropFrame = async () => {
    setSavingCrop(true);
    try {
      await onSaveCrop(item.id, crop);
      setToolMode("view");
    } finally {
      setSavingCrop(false);
    }
  };

  const handleClearCropFrame = async () => {
    setSavingCrop(true);
    try {
      await onSaveCrop(item.id, null);
    } finally {
      setSavingCrop(false);
    }
  };

  const runTransform = async (req: ImageTransformRequest) => {
    setTransforming(true);
    try {
      await onTransformImage(item.id, req);
      if (req.operation === "apply_crop") {
        setToolMode("view");
      }
    } finally {
      setTransforming(false);
    }
  };

  const cropPxW = Math.round(item.width * crop.width);
  const cropPxH = Math.round(item.height * crop.height);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      {/* Top Breadcrumb & Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/60 px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onBack} className="shrink-0">
            <ArrowLeft className="size-4" />
            <span className="hidden sm:inline">Back</span>
          </Button>
          <Separator orientation="vertical" className="h-4" />
          <nav
            aria-label="Photo breadcrumb"
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
          >
            <button
              type="button"
              onClick={onBack}
              className="max-w-32 shrink-0 cursor-pointer truncate hover:text-foreground sm:max-w-44"
            >
              {dataset.name}
            </button>
            <span className="opacity-50">/</span>
            <span className="truncate font-medium text-foreground" title={item.filename}>
              {item.filename}
            </span>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Prev / Next Navigation */}
          <div className="flex items-center gap-1 rounded-md border border-border bg-background/60 p-0.5">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Previous photo"
                    disabled={!prevItem}
                    onClick={() => prevItem && onSelectPhoto(prevItem.id)}
                  />
                }
              >
                <ChevronLeft className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>Previous photo (←)</TooltipContent>
            </Tooltip>
            <span className="px-1.5 text-[11px] tabular-nums text-muted-foreground">
              {currentIndex >= 0 ? `${currentIndex + 1} / ${items.length}` : "—"}
            </span>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Next photo"
                    disabled={!nextItem}
                    onClick={() => nextItem && onSelectPhoto(nextItem.id)}
                  />
                }
              >
                <ChevronRight className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>Next photo (→)</TooltipContent>
            </Tooltip>
          </div>

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenAutotagSingle(item.id)}
          >
            <Sparkles className="size-3" />
            <span className="hidden sm:inline">Auto-Tag</span>
          </Button>

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void onToggleExclude(item)}
          >
            {item.status === "excluded" ? (
              <>
                <Eye className="size-3" />
                <span className="hidden sm:inline">Include</span>
              </>
            ) : (
              <>
                <EyeOff className="size-3" />
                <span className="hidden sm:inline">Exclude</span>
              </>
            )}
          </Button>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Delete photo"
                  className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  onClick={() => void onDeletePhoto(item.id)}
                />
              }
            >
              <Trash2 className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>Remove photo from dataset</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left/Center: Interactive Image Stage & Tools */}
        <section className="flex min-h-[42dvh] flex-1 flex-col overflow-hidden bg-muted/20 lg:min-h-0">
          {/* Image Tools Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/70 px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                value={[toolMode]}
                onValueChange={(vals) => {
                  const next = vals[0] as "view" | "crop" | undefined;
                  if (next) setToolMode(next);
                }}
              >
                <ToggleGroupItem value="view" className="text-xs">
                  <Maximize2 className="size-3" />
                  View
                </ToggleGroupItem>
                <ToggleGroupItem value="crop" className="text-xs">
                  <Crop className="size-3" />
                  Crop
                </ToggleGroupItem>
              </ToggleGroup>

              <Separator orientation="vertical" className="hidden h-4 sm:block" />

              {/* Image Transform Buttons */}
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Rotate 90 degrees counter-clockwise"
                        disabled={transforming}
                        onClick={() => void runTransform({ operation: "rotate_ccw" })}
                      />
                    }
                  >
                    <RotateCcw className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Rotate 90° left</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Rotate 90 degrees clockwise"
                        disabled={transforming}
                        onClick={() => void runTransform({ operation: "rotate_cw" })}
                      />
                    }
                  >
                    <RotateCw className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Rotate 90° right</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Flip horizontal"
                        disabled={transforming}
                        onClick={() => void runTransform({ operation: "flip_horizontal" })}
                      />
                    }
                  >
                    <FlipHorizontal2 className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Flip horizontal</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Flip vertical"
                        disabled={transforming}
                        onClick={() => void runTransform({ operation: "flip_vertical" })}
                      />
                    }
                  >
                    <FlipVertical2 className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Flip vertical</TooltipContent>
                </Tooltip>
                {transforming && <Spinner className="ml-1 size-3.5 text-primary" />}
              </div>
            </div>

            {/* Right side of image toolbar: Zoom controls (View mode) */}
            {toolMode === "view" && (
              <div className="flex items-center gap-1">
                {item.crop && (
                  <Button
                    type="button"
                    size="xs"
                    variant={showCropOverlay ? "secondary" : "ghost"}
                    onClick={() => setShowCropOverlay((v) => !v)}
                    className="text-[11px]"
                  >
                    <Crop className="size-3" />
                    Frame
                  </Button>
                )}
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                >
                  <ZoomOut className="size-3.5" />
                </Button>
                <span className="w-11 text-center text-[11px] tabular-nums text-muted-foreground">
                  {Math.round(zoom * 100)}%
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                >
                  <ZoomIn className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="text-[11px]"
                >
                  Fit
                </Button>
              </div>
            )}
          </div>

          {/* Crop Preset Strip (Crop mode only) */}
          {toolMode === "crop" && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/50 px-3 py-2">
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                className="flex-wrap"
                value={crop.aspect_label ? [crop.aspect_label] : ["Free"]}
                onValueChange={(values) => {
                  const selected = values[0] as string | undefined;
                  if (!selected) return;
                  const preset = ASPECT_PRESETS.find((p) => p.label === selected);
                  if (preset) applyAspectPreset(preset.label, preset.ratio);
                }}
              >
                {ASPECT_PRESETS.map((preset) => (
                  <ToggleGroupItem
                    key={preset.label}
                    value={preset.label}
                    className="px-2 text-[11px]"
                  >
                    {preset.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              <div className="flex items-center gap-2">
                <Label htmlFor="detail-crop-scale" className="text-[11px] text-muted-foreground">
                  Scale {Math.round(cropScale * 100)}%
                </Label>
                <Slider
                  id="detail-crop-scale"
                  min={0.2}
                  max={1}
                  step={0.01}
                  value={[cropScale]}
                  onValueChange={(vals) => {
                    const next = Array.isArray(vals) ? vals[0] : vals;
                    if (typeof next === "number") handleCropScaleChange(next);
                  }}
                  className="w-28"
                />
              </div>
            </div>
          )}

          {/* Canvas Area */}
          {toolMode === "view" ? (
            <div
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-zinc-950/80 p-4 select-none"
              onWheel={(e) => {
                if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
                const delta = e.deltaY < 0 ? 0.15 : -0.15;
                setZoom((z) => {
                  const next = Math.max(0.25, Math.min(4, Number((z + delta).toFixed(2))));
                  if (next <= 1) setPan({ x: 0, y: 0 });
                  return next;
                });
              }}
              onPointerDown={(e) => {
                if (zoom <= 1) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                panDragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                };
              }}
              onPointerMove={(e) => {
                if (!panDragRef.current) return;
                setPan({
                  x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
                  y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
                });
              }}
              onPointerUp={() => {
                panDragRef.current = null;
              }}
              onDoubleClick={() => {
                if (zoom === 1) {
                  setZoom(2);
                } else {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }
              }}
            >
              <div
                className={`relative inline-block max-h-full max-w-full transition-transform duration-75 ${
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
                }`}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
              >
                <img
                  src={imageUrl}
                  alt={item.filename}
                  draggable={false}
                  className="block max-h-[calc(100dvh-16rem)] max-w-full rounded object-contain shadow-2xl"
                />
                {item.crop && showCropOverlay && (
                  <div
                    style={{
                      left: `${item.crop.x * 100}%`,
                      top: `${item.crop.y * 100}%`,
                      width: `${item.crop.width * 100}%`,
                      height: `${item.crop.height * 100}%`,
                    }}
                    className="pointer-events-none absolute border-2 border-dashed border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
                  >
                    <Badge className="absolute right-1 bottom-1 h-4.5 bg-black/80 px-1.5 text-[10px] text-emerald-300">
                      Crop {Math.round(item.width * item.crop.width)}×
                      {Math.round(item.height * item.crop.height)}
                    </Badge>
                  </div>
                )}
              </div>

              {item.status === "excluded" && (
                <Badge className="absolute top-3 left-3 bg-zinc-900/90 text-zinc-200">
                  <EyeOff className="size-3" />
                  Excluded from training
                </Badge>
              )}
            </div>
          ) : (
            /* Interactive Crop Stage */
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-zinc-950/90">
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
                <div
                  ref={cropStageRef}
                  className="relative inline-block max-h-full max-w-full select-none"
                >
                  <img
                    src={imageUrl}
                    alt={item.filename}
                    draggable={false}
                    className="block max-h-[calc(100dvh-21rem)] max-w-full object-contain opacity-45"
                  />

                  {/* Draggable & Resizable Crop Window */}
                  <div
                    onPointerDown={startCropMove}
                    onPointerMove={onCropPointerMove}
                    onPointerUp={onCropPointerUp}
                    style={{
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.width * 100}%`,
                      height: `${crop.height * 100}%`,
                    }}
                    className="absolute cursor-grab border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] active:cursor-grabbing"
                  >
                    {/* Rule of thirds grid */}
                    <div className="pointer-events-none grid size-full grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/20" />
                      ))}
                    </div>

                    {/* Corner resize handles */}
                    {(["nw", "ne", "sw", "se"] as const).map((handle) => {
                      const posClass =
                        handle === "nw"
                          ? "-top-1.5 -left-1.5 cursor-nwse-resize"
                          : handle === "ne"
                            ? "-top-1.5 -right-1.5 cursor-nesw-resize"
                            : handle === "sw"
                              ? "-bottom-1.5 -left-1.5 cursor-nesw-resize"
                              : "-bottom-1.5 -right-1.5 cursor-nwse-resize";
                      return (
                        <div
                          key={handle}
                          onPointerDown={(e) => startCropResize(handle, e)}
                          onPointerMove={onCropPointerMove}
                          onPointerUp={onCropPointerUp}
                          className={`absolute size-3 rounded-xs border border-emerald-950 bg-emerald-400 ${posClass}`}
                        />
                      );
                    })}

                    <Badge className="pointer-events-none absolute right-1.5 bottom-1.5 h-4.5 bg-black/80 px-1.5 text-[10px] text-emerald-300">
                      {cropPxW}×{cropPxH}px ({crop.aspect_label ?? "Free"})
                    </Badge>
                  </div>
                </div>
              </div>

              {/* Crop Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card/80 px-3 py-2">
                <div className="text-xs text-muted-foreground">
                  {item.width}×{item.height} →{" "}
                  <span className="font-medium text-foreground">
                    {cropPxW}×{cropPxH}px
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.crop && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={savingCrop || transforming}
                      onClick={() => void handleClearCropFrame()}
                    >
                      <Undo2 className="size-3" />
                      Clear Frame
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={savingCrop || transforming}
                    onClick={() => void runTransform({ operation: "apply_crop", crop })}
                  >
                    <Scissors className="size-3" />
                    Crop Image File
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={savingCrop || transforming}
                    onClick={() => void handleSaveCropFrame()}
                  >
                    <Check className="size-3" />
                    {savingCrop ? "Saving..." : "Save Crop Frame"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Side Panel: Caption, Tags & Metadata */}
        <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-card/40 lg:w-88 lg:border-t-0 lg:border-l xl:w-96">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-gutter:stable]">
            <div className="space-y-5">
              {/* Caption Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="photo-detail-caption" className="text-xs font-semibold">
                    Caption / Prompt Text
                  </Label>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
                    {isCaptionDirty && (
                      <Badge
                        variant="outline"
                        className="h-4 border-amber-500/50 px-1.5 text-[10px] text-amber-500"
                      >
                        Unsaved
                      </Badge>
                    )}
                    <span>
                      {wordCount}w · {captionDraft.length}c
                    </span>
                  </div>
                </div>

                <Textarea
                  id="photo-detail-caption"
                  rows={7}
                  value={captionDraft}
                  onChange={(e) => setCaptionDraft(e.target.value)}
                  placeholder="Describe the photo or add comma-separated tags..."
                  className="min-h-32 text-xs leading-relaxed"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    className="flex-1"
                    disabled={!isCaptionDirty || savingCaption}
                    onClick={() => void handleSaveCaption()}
                  >
                    <Save className="size-3.5" />
                    {savingCaption ? "Saving..." : "Save Caption (Ctrl+S)"}
                  </Button>
                  {isCaptionDirty && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setCaptionDraft(item.caption)}
                    >
                      Revert
                    </Button>
                  )}
                </div>

                {dataset.trigger_word && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="w-full"
                    onClick={toggleTriggerWord}
                  >
                    <Tag className="size-3" />
                    {hasTrigger
                      ? `Remove trigger "${dataset.trigger_word}"`
                      : `Prepend trigger "${dataset.trigger_word}"`}
                  </Button>
                )}
              </div>

              <Separator />

              {/* Interactive Tag Chips */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold">Tags ({draftTags.length})</h3>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    appendTag(newTagInput);
                    setNewTagInput("");
                  }}
                  className="flex gap-1.5"
                >
                  <Input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder="Add tag and press Enter..."
                    className="h-7 flex-1 text-xs"
                  />
                  <Button
                    type="submit"
                    size="xs"
                    variant="secondary"
                    disabled={!newTagInput.trim()}
                  >
                    <Plus className="size-3" />
                    Add
                  </Button>
                </form>

                {draftTags.length === 0 ? (
                  <p className="text-[11px] italic text-muted-foreground">
                    No tags yet. Type a comma-separated caption or add tags above.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {draftTags.map((tag) => (
                      <Badge
                        key={tag}
                        variant="secondary"
                        className="h-6 gap-1 pr-1 pl-2 text-[11px]"
                      >
                        <span className="max-w-44 truncate">{tag}</span>
                        <button
                          type="button"
                          aria-label={`Remove tag ${tag}`}
                          onClick={() => removeTag(tag)}
                          className="cursor-pointer rounded-full p-0.5 hover:bg-foreground/15"
                        >
                          <X className="size-2.5" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}

                {suggestedTags.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] text-muted-foreground">Quick add from dataset:</div>
                    <div className="flex flex-wrap gap-1">
                      {suggestedTags.map((entry) => (
                        <Badge
                          key={entry.tag}
                          variant="outline"
                          render={<button type="button" onClick={() => appendTag(entry.tag)} />}
                          className="h-5 cursor-pointer gap-1 px-1.5 text-[10px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
                        >
                          <Plus className="size-2.5 opacity-60" />
                          <span className="max-w-28 truncate">{entry.tag}</span>
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <Separator />

              {/* Photo Metadata */}
              <Card size="sm" className="bg-background/50">
                <CardContent className="space-y-2 text-xs">
                  <div className="font-semibold text-foreground">Image Details</div>
                  <dl className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px]">
                    <dt className="text-muted-foreground">Resolution</dt>
                    <dd className="text-right font-medium tabular-nums">
                      {item.width} × {item.height}px
                    </dd>
                    <dt className="text-muted-foreground">Aspect Ratio</dt>
                    <dd className="text-right tabular-nums">{item.aspect_ratio}</dd>
                    <dt className="text-muted-foreground">File Size</dt>
                    <dd className="text-right tabular-nums">{formatFileSize(item.file_size)}</dd>
                    <dt className="text-muted-foreground">LoRA Bucket</dt>
                    <dd className="text-right font-medium">{item.bucket_label}</dd>
                    <dt className="text-muted-foreground">Crop Loss</dt>
                    <dd className="flex items-center justify-end gap-1 tabular-nums">
                      {item.crop_loss_pct >= 15 && (
                        <AlertTriangle className="size-3 text-amber-500" />
                      )}
                      <span
                        className={
                          item.crop_loss_pct >= 15
                            ? "font-medium text-amber-500 dark:text-amber-400"
                            : ""
                        }
                      >
                        {item.crop_loss_pct}%
                      </span>
                    </dd>
                    <dt className="text-muted-foreground">Status</dt>
                    <dd className="text-right capitalize">{item.status}</dd>
                    <dt className="text-muted-foreground">Crop Frame</dt>
                    <dd className="text-right tabular-nums">
                      {item.crop
                        ? `${Math.round(item.width * item.crop.width)}×${Math.round(item.height * item.crop.height)}`
                        : "None"}
                    </dd>
                  </dl>
                </CardContent>
              </Card>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
