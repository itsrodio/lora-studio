import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  FlipHorizontal,
  FlipVertical,
  GalleryHorizontalEnd,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  RotateCw,
  Save,
  Scan,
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
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import { Card, CardContent } from "@/components/ui/card";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/hooks/use-mobile";
import {
  type CropBox,
  type DatasetItem,
  type DatasetSummary,
  type ImageTransformRequest,
  resolveApiUrl,
  type TagFrequency,
} from "@/lib/api";
import {
  ASPECT_FAMILIES,
  type AspectFamily,
  buildCenteredCrop,
  type CropOrientation,
  formatAspectLabel,
  getAspectRatio,
  parseAspectLabel,
} from "@/lib/crop";
import { formatFileSize } from "@/lib/format";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";

interface PhotoDetailViewProps {
  dataset: DatasetSummary;
  item: DatasetItem;
  items: DatasetItem[];
  datasetTags: TagFrequency[];
  imageRevision: number;
  imageRevisions?: Record<string, number>;
  isActiveTab: boolean;
  initialToolMode?: "view" | "crop";
  onBack: () => void;
  onSelectPhoto: (itemId: string) => void;
  onSaveCaption: (itemId: string, caption: string) => Promise<void>;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onTransformImage: (itemId: string, req: ImageTransformRequest) => Promise<void>;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onDeletePhoto: (itemId: string) => Promise<void>;
  onOpenAutotagSingle: (itemId: string) => void;
  onOpenAutoCropSingle?: (itemId: string) => void;
  onOpenUpscaleSingle?: (itemId: string) => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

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

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round4(val: number): number {
  return Number(val.toFixed(4));
}

export function PhotoDetailView({
  dataset,
  item,
  items,
  datasetTags,
  imageRevision,
  imageRevisions,
  isActiveTab,
  initialToolMode = "view",
  onBack,
  onSelectPhoto,
  onSaveCaption,
  onSaveCrop,
  onTransformImage,
  onToggleExclude,
  onDeletePhoto,
  onOpenAutotagSingle,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
}: PhotoDetailViewProps) {
  const isLgUp = useMediaQuery("(min-width: 1024px)", true);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmApplyCropOpen, setConfirmApplyCropOpen] = useState(false);

  const rightPanel = useSyncedResizablePanel({
    side: "right",
    isActive: isActiveTab,
    enabled: isLgUp,
  });

  const [toolMode, setToolMode] = useState<"view" | "crop">(initialToolMode);
  const [showCropOverlay, setShowCropOverlay] = useState(true);
  const [showFilmstrip, setShowFilmstrip] = useState(true);

  // Responsive stage measurement so the image & crop frame always fit cleanly
  const stageViewportRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [toolMode, showFilmstrip]);

  const fittedDimensions = useMemo(() => {
    const pad = 32;
    const availW = Math.max(120, stageSize.width - pad);
    const availH = Math.max(120, stageSize.height - pad);
    if (stageSize.width === 0 || stageSize.height === 0) return null;
    const scale = Math.min(availW / Math.max(item.width, 1), availH / Math.max(item.height, 1));
    return {
      width: Math.max(48, Math.floor(item.width * scale)),
      height: Math.max(48, Math.floor(item.height * scale)),
    };
  }, [stageSize.width, stageSize.height, item.width, item.height]);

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
  const naturalOrientation: CropOrientation = item.height >= item.width ? "portrait" : "landscape";
  const [cropOrientation, setCropOrientation] = useState<CropOrientation>(
    () => parseAspectLabel(item.crop?.aspect_label, naturalOrientation).orientation,
  );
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

  // Auto-scroll active thumbnail in filmstrip
  const activeThumbRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!showFilmstrip) return;
    activeThumbRef.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: "smooth",
    });
  }, [item.id, showFilmstrip]);

  // Track prop changes without calling setState in useEffect
  const itemSyncKey = `${item.id}:${item.width}x${item.height}:${JSON.stringify(item.crop ?? null)}`;
  const [prevItemSyncKey, setPrevItemSyncKey] = useState(itemSyncKey);
  if (itemSyncKey !== prevItemSyncKey) {
    setPrevItemSyncKey(itemSyncKey);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setCrop(item.crop ?? buildCenteredCrop(item.width, item.height, 1, 0.9, "1:1"));
    setCropScale(item.crop ? Math.max(item.crop.width, item.crop.height) : 0.9);
    setCropOrientation(parseAspectLabel(item.crop?.aspect_label, naturalOrientation).orientation);
  }

  const captionSyncKey = `${item.id}:${item.caption}`;
  const [prevCaptionSyncKey, setPrevCaptionSyncKey] = useState(captionSyncKey);
  if (captionSyncKey !== prevCaptionSyncKey) {
    setPrevCaptionSyncKey(captionSyncKey);
    setCaptionDraft(item.caption);
  }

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

  const handleSaveAndNext = useCallback(async () => {
    if (isCaptionDirty && !savingCaption) {
      setSavingCaption(true);
      try {
        await onSaveCaption(item.id, captionDraft);
      } finally {
        setSavingCaption(false);
      }
    }
    if (nextItem) {
      onSelectPhoto(nextItem.id);
    }
  }, [
    captionDraft,
    isCaptionDirty,
    item.id,
    nextItem,
    onSaveCaption,
    onSelectPhoto,
    savingCaption,
  ]);

  const runTransform = useCallback(
    async (req: ImageTransformRequest) => {
      if (transforming) return;
      setTransforming(true);
      try {
        await onTransformImage(item.id, req);
        if (req.operation === "apply_crop") {
          setToolMode("view");
        }
      } finally {
        setTransforming(false);
      }
    },
    [item.id, onTransformImage, transforming],
  );

  // Crop aspect ratio & orientation helpers
  const parsedCropAspect = useMemo(
    () => parseAspectLabel(crop.aspect_label, cropOrientation),
    [crop.aspect_label, cropOrientation],
  );

  const applyAspectFamily = useCallback(
    (family: AspectFamily, orientation = cropOrientation, nextScale = cropScale) => {
      const ratio = getAspectRatio(family, orientation);
      const label = formatAspectLabel(family, orientation);
      if (ratio === null) {
        setCrop((prev) => ({ ...prev, aspect_label: "Free" }));
        return;
      }
      setCrop(buildCenteredCrop(item.width, item.height, ratio, nextScale, label));
    },
    [cropOrientation, cropScale, item.height, item.width],
  );

  const handleOrientationChange = useCallback(
    (nextOrientation: CropOrientation) => {
      if (nextOrientation === cropOrientation) return;
      setCropOrientation(nextOrientation);

      if (parsedCropAspect.family.id === "free") {
        const curPxW = crop.width * item.width;
        const curPxH = crop.height * item.height;
        const isCurrentlyPortrait = curPxH > curPxW;
        const wantsPortrait = nextOrientation === "portrait";
        if (curPxW !== curPxH && isCurrentlyPortrait !== wantsPortrait) {
          const flippedRatio = curPxH / Math.max(curPxW, 1);
          setCrop(buildCenteredCrop(item.width, item.height, flippedRatio, cropScale, "Free"));
        }
        return;
      }

      if (parsedCropAspect.family.major !== parsedCropAspect.family.minor) {
        applyAspectFamily(parsedCropAspect.family, nextOrientation, cropScale);
      }
    },
    [
      applyAspectFamily,
      crop.height,
      crop.width,
      cropOrientation,
      cropScale,
      item.height,
      item.width,
      parsedCropAspect.family,
    ],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmDeleteOpen || confirmApplyCropOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveCaption();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSaveAndNext();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (isEditable || e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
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
      } else if (e.key === "Delete") {
        e.preventDefault();
        setConfirmDeleteOpen(true);
      } else if (key === "c") {
        e.preventDefault();
        setToolMode((m) => (m === "view" ? "crop" : "view"));
      } else if (toolMode === "crop" && key === "x") {
        e.preventDefault();
        handleOrientationChange(cropOrientation === "portrait" ? "landscape" : "portrait");
      } else if (key === "e") {
        e.preventDefault();
        void onToggleExclude(item);
      } else if (e.key === "[") {
        e.preventDefault();
        void runTransform({ operation: "rotate_ccw" });
      } else if (e.key === "]") {
        e.preventDefault();
        void runTransform({ operation: "rotate_cw" });
      } else if (toolMode === "view" && (key === "f" || e.key === "0")) {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (toolMode === "view" && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
      } else if (toolMode === "view" && e.key === "-") {
        e.preventDefault();
        setZoom((z) => {
          const next = Math.max(0.25, Number((z - 0.25).toFixed(2)));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    confirmApplyCropOpen,
    confirmDeleteOpen,
    cropOrientation,
    handleOrientationChange,
    handleSaveAndNext,
    handleSaveCaption,
    item,
    nextItem,
    onBack,
    onSelectPhoto,
    onToggleExclude,
    prevItem,
    runTransform,
    toolMode,
  ]);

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
  const handleCropScaleChange = (nextScale: number) => {
    setCropScale(nextScale);
    const ratio = getAspectRatio(parsedCropAspect.family, cropOrientation);
    if (ratio !== null) {
      applyAspectFamily(parsedCropAspect.family, cropOrientation, nextScale);
    } else {
      const curRatio = (crop.width * item.width) / Math.max(crop.height * item.height, 1);
      setCrop(
        buildCenteredCrop(
          item.width,
          item.height,
          curRatio,
          nextScale,
          crop.aspect_label ?? "Free",
        ),
      );
    }
  };

  const handleCenterCrop = () => {
    setCrop((prev) => ({
      ...prev,
      x: round4(clamp((1 - prev.width) / 2, 0, 1 - prev.width)),
      y: round4(clamp((1 - prev.height) / 2, 0, 1 - prev.height)),
    }));
  };

  const handleFullCrop = () => {
    setCropScale(1);
    const ratio = getAspectRatio(parsedCropAspect.family, cropOrientation);
    if (ratio !== null) {
      const label = formatAspectLabel(parsedCropAspect.family, cropOrientation);
      setCrop(buildCenteredCrop(item.width, item.height, ratio, 1, label));
    } else {
      setCrop({ x: 0, y: 0, width: 1, height: 1, aspect_label: "Free" });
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
      const nx = clamp(drag.orig.x + dx, 0, 1 - drag.orig.width);
      const ny = clamp(drag.orig.y + dy, 0, 1 - drag.orig.height);
      setCrop((prev) => ({
        ...prev,
        x: round4(nx),
        y: round4(ny),
      }));
      return;
    }

    const minSize = 0.08;
    const lockedRatio = parseAspectLabel(drag.orig.aspect_label, cropOrientation).ratio;
    const imgRatio = item.width / Math.max(item.height, 1);

    const origLeft = drag.orig.x;
    const origTop = drag.orig.y;
    const origRight = drag.orig.x + drag.orig.width;
    const origBottom = drag.orig.y + drag.orig.height;

    if (lockedRatio === null) {
      let left = origLeft;
      let top = origTop;
      let right = origRight;
      let bottom = origBottom;

      if (drag.handle.includes("w")) left = clamp(left + dx, 0, right - minSize);
      if (drag.handle.includes("e")) right = clamp(right + dx, left + minSize, 1);
      if (drag.handle.includes("n")) top = clamp(top + dy, 0, bottom - minSize);
      if (drag.handle.includes("s")) bottom = clamp(bottom + dy, top + minSize, 1);

      const w = Math.max(minSize, right - left);
      const h = Math.max(minSize, bottom - top);
      setCrop({
        x: round4(left),
        y: round4(top),
        width: round4(w),
        height: round4(h),
        aspect_label: "Free",
      });
      setCropScale(Number(Math.max(w, h).toFixed(2)));
      return;
    }

    // Locked aspect ratio: w / h = normRatio
    const normRatio = lockedRatio / imgRatio;
    const minW = Math.max(minSize, minSize * normRatio);
    const minH = minW / normRatio;

    const isCorner = drag.handle.length === 2;
    let x = origLeft;
    let y = origTop;
    let w = drag.orig.width;
    let h = drag.orig.height;

    if (isCorner) {
      const anchorX = drag.handle.includes("w") ? origRight : origLeft;
      const anchorY = drag.handle.includes("n") ? origBottom : origTop;
      const maxW = drag.handle.includes("w") ? anchorX : 1 - anchorX;
      const maxH = drag.handle.includes("n") ? anchorY : 1 - anchorY;
      const boundW = Math.min(maxW, maxH * normRatio);

      const rawW = drag.handle.includes("w") ? anchorX - (origLeft + dx) : origRight + dx - anchorX;
      const rawH = drag.handle.includes("n") ? anchorY - (origTop + dy) : origBottom + dy - anchorY;

      const relW = Math.abs(rawW - drag.orig.width) / Math.max(drag.orig.width, 0.01);
      const relH = Math.abs(rawH - drag.orig.height) / Math.max(drag.orig.height, 0.01);

      const targetW = relW >= relH ? rawW : rawH * normRatio;
      w = clamp(targetW, Math.min(minW, boundW), boundW);
      h = w / normRatio;
      x = drag.handle.includes("w") ? anchorX - w : anchorX;
      y = drag.handle.includes("n") ? anchorY - h : anchorY;
    } else if (drag.handle === "n" || drag.handle === "s") {
      const anchorY = drag.handle === "n" ? origBottom : origTop;
      const cx = (origLeft + origRight) / 2;
      const maxH = drag.handle === "n" ? anchorY : 1 - anchorY;
      const maxWFromCenter = 2 * Math.min(cx, 1 - cx);
      const boundH = Math.min(maxH, Math.max(maxWFromCenter, 1) / normRatio);
      const rawH = drag.handle === "n" ? anchorY - (origTop + dy) : origBottom + dy - anchorY;
      h = clamp(rawH, Math.min(minH, boundH), Math.min(maxH, 1 / normRatio));
      w = h * normRatio;
      x = clamp(cx - w / 2, 0, 1 - w);
      y = drag.handle === "n" ? anchorY - h : anchorY;
    } else {
      const anchorX = drag.handle === "w" ? origRight : origLeft;
      const cy = (origTop + origBottom) / 2;
      const maxW = drag.handle === "w" ? anchorX : 1 - anchorX;
      const rawW = drag.handle === "w" ? anchorX - (origLeft + dx) : origRight + dx - anchorX;
      w = clamp(rawW, Math.min(minW, maxW), Math.min(maxW, normRatio));
      h = w / normRatio;
      x = drag.handle === "w" ? anchorX - w : anchorX;
      y = clamp(cy - h / 2, 0, 1 - h);
    }

    setCrop({
      x: round4(clamp(x, 0, 1 - w)),
      y: round4(clamp(y, 0, 1 - h)),
      width: round4(clamp(w, minSize, 1)),
      height: round4(clamp(h, minSize, 1)),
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

  const cropPxW = Math.round(item.width * crop.width);
  const cropPxH = Math.round(item.height * crop.height);

  const stageSection = (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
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

          {/* Image Transform ButtonGroup */}
          <ButtonGroup>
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
              <TooltipContent className="flex items-center gap-2">
                <span>Rotate 90° left</span>
                <Kbd>[</Kbd>
              </TooltipContent>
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
              <TooltipContent className="flex items-center gap-2">
                <span>Rotate 90° right</span>
                <Kbd>]</Kbd>
              </TooltipContent>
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
                <FlipHorizontal className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>Flip horizontal</TooltipContent>
            </Tooltip>
          </ButtonGroup>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label="More image actions"
                  disabled={transforming}
                />
              }
            >
              <MoreHorizontal className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {onOpenAutoCropSingle && (
                <DropdownMenuItem onClick={() => onOpenAutoCropSingle(item.id)}>
                  <Crop className="size-3.5" />
                  Smart Auto-Crop Photo...
                </DropdownMenuItem>
              )}
              {onOpenUpscaleSingle && (
                <DropdownMenuItem onClick={() => onOpenUpscaleSingle(item.id)}>
                  <Maximize2 className="size-3.5" />
                  Upscale Photo...
                </DropdownMenuItem>
              )}
              {item.has_original_backup && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => void runTransform({ operation: "revert_original" })}
                  >
                    <Undo2 className="size-3.5" />
                    Revert to Original Image
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => void runTransform({ operation: "flip_vertical" })}
                className="text-amber-600 dark:text-amber-400"
              >
                <FlipVertical className="size-3.5" />
                <div className="min-w-0">
                  <div className="text-xs">Flip Vertical (Caution)</div>
                  <div className="text-[10px] text-muted-foreground">
                    Hurts gravity/orientation for people
                  </div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {item.has_original_backup && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={transforming}
                    onClick={() => void runTransform({ operation: "revert_original" })}
                    className="text-[11px] text-muted-foreground"
                  />
                }
              >
                <Undo2 className="size-3" />
                Revert
              </TooltipTrigger>
              <TooltipContent>Restore unmodified original image</TooltipContent>
            </Tooltip>
          )}

          {transforming && <Spinner className="size-3.5 text-primary" />}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Zoom controls (View mode) */}
          {toolMode === "view" && (
            <>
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
              <ButtonGroup>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Zoom out"
                        onClick={() =>
                          setZoom((z) => {
                            const next = Math.max(0.25, Number((z - 0.25).toFixed(2)));
                            if (next <= 1) setPan({ x: 0, y: 0 });
                            return next;
                          })
                        }
                      />
                    }
                  >
                    <ZoomOut className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent className="flex items-center gap-2">
                    <span>Zoom out</span>
                    <Kbd>-</Kbd>
                  </TooltipContent>
                </Tooltip>
                <ButtonGroupText className="h-6 bg-background px-2 text-[11px] tabular-nums text-muted-foreground">
                  {Math.round(zoom * 100)}%
                </ButtonGroupText>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        aria-label="Zoom in"
                        onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                      />
                    }
                  >
                    <ZoomIn className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent className="flex items-center gap-2">
                    <span>Zoom in</span>
                    <Kbd>+</Kbd>
                  </TooltipContent>
                </Tooltip>
              </ButtonGroup>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className="text-[11px]"
                    />
                  }
                >
                  Fit
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  <span>Reset zoom</span>
                  <Kbd>F</Kbd>
                </TooltipContent>
              </Tooltip>
            </>
          )}

          {items.length > 1 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={showFilmstrip ? "secondary" : "ghost"}
                    aria-label={showFilmstrip ? "Hide filmstrip" : "Show filmstrip"}
                    onClick={() => setShowFilmstrip((v) => !v)}
                  />
                }
              >
                <GalleryHorizontalEnd className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>{showFilmstrip ? "Hide filmstrip" : "Show filmstrip"}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Crop Preset Strip (Crop mode only) */}
      {toolMode === "crop" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              className="flex-wrap"
              value={[parsedCropAspect.family.id]}
              onValueChange={(values) => {
                const selectedId = values[0] as string | undefined;
                if (!selectedId) return;
                const family = ASPECT_FAMILIES.find((f) => f.id === selectedId);
                if (family) applyAspectFamily(family);
              }}
            >
              {ASPECT_FAMILIES.map((family) => (
                <ToggleGroupItem
                  key={family.id}
                  value={family.id}
                  className="px-2.5 text-[11px] tabular-nums"
                >
                  {formatAspectLabel(family, cropOrientation)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            {/* Portrait / Landscape orientation toggle */}
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[cropOrientation]}
              onValueChange={(values) => {
                const next = values[0] as CropOrientation | undefined;
                if (next) handleOrientationChange(next);
              }}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ToggleGroupItem
                      value="portrait"
                      aria-label="Portrait orientation"
                      className="px-2"
                    />
                  }
                >
                  <RectangleVertical className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  <span>Portrait (vertical)</span>
                  <Kbd>X</Kbd>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ToggleGroupItem
                      value="landscape"
                      aria-label="Landscape orientation"
                      className="px-2"
                    />
                  }
                >
                  <RectangleHorizontal className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  <span>Landscape (horizontal)</span>
                  <Kbd>X</Kbd>
                </TooltipContent>
              </Tooltip>
            </ToggleGroup>

            <ButtonGroup>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label="Center crop frame"
                      onClick={handleCenterCrop}
                    />
                  }
                >
                  <Crosshair className="size-3" />
                </TooltipTrigger>
                <TooltipContent>Center crop frame</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label="Maximize crop frame"
                      onClick={handleFullCrop}
                    />
                  }
                >
                  <Scan className="size-3" />
                </TooltipTrigger>
                <TooltipContent>Fit maximum frame (100%)</TooltipContent>
              </Tooltip>
            </ButtonGroup>
          </div>

          <div className="flex items-center gap-2">
            <Label
              htmlFor="detail-crop-scale"
              className="text-[11px] tabular-nums text-muted-foreground"
            >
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
      <ContextMenu>
        <ContextMenuTrigger className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {toolMode === "view" ? (
            <div
              ref={stageViewportRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-zinc-950/85 p-4 select-none"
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
                if (e.button !== 0 || zoom <= 1) return;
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
                className={`relative overflow-hidden rounded shadow-2xl transition-transform duration-75 motion-reduce:transition-none ${
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
                }`}
                style={{
                  width: fittedDimensions ? `${fittedDimensions.width}px` : undefined,
                  height: fittedDimensions ? `${fittedDimensions.height}px` : undefined,
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
              >
                <img
                  src={imageUrl}
                  alt={item.filename}
                  draggable={false}
                  className={
                    fittedDimensions
                      ? "block size-full object-contain"
                      : "block max-h-[65dvh] max-w-full object-contain"
                  }
                />
                {item.crop && showCropOverlay && (
                  <div
                    style={{
                      left: `${item.crop.x * 100}%`,
                      top: `${item.crop.y * 100}%`,
                      width: `${item.crop.width * 100}%`,
                      height: `${item.crop.height * 100}%`,
                    }}
                    className="pointer-events-none absolute border-2 border-dashed border-primary/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
                  >
                    <Badge className="absolute right-1.5 bottom-1.5 h-4.5 border-0 bg-black/80 px-1.5 text-[10px] font-medium tabular-nums text-primary">
                      Crop {Math.round(item.width * item.crop.width)}×
                      {Math.round(item.height * item.crop.height)}
                    </Badge>
                  </div>
                )}
              </div>

              {item.status === "excluded" && (
                <Badge className="absolute top-3 left-3 border-0 bg-zinc-900/90 text-zinc-200">
                  <EyeOff className="size-3" />
                  Excluded from training
                </Badge>
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-zinc-950/90">
              <div
                ref={stageViewportRef}
                className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
              >
                <div
                  ref={cropStageRef}
                  className="relative select-none"
                  style={
                    fittedDimensions
                      ? {
                          width: `${fittedDimensions.width}px`,
                          height: `${fittedDimensions.height}px`,
                        }
                      : undefined
                  }
                >
                  {/* Full-brightness image so cropped area is 100% crisp */}
                  <img
                    src={imageUrl}
                    alt={item.filename}
                    draggable={false}
                    className={
                      fittedDimensions
                        ? "block size-full rounded-xs object-contain"
                        : "block max-h-[58dvh] max-w-full rounded-xs object-contain"
                    }
                  />

                  {/* Dimmed scrim strictly outside the crop window, clipped to image bounds */}
                  <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xs">
                    <div
                      style={{
                        left: `${crop.x * 100}%`,
                        top: `${crop.y * 100}%`,
                        width: `${crop.width * 100}%`,
                        height: `${crop.height * 100}%`,
                      }}
                      className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]"
                    />
                  </div>

                  {/* Interactive Draggable & 8-handle Resizable Crop Window */}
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
                    className="absolute cursor-grab border-2 border-primary active:cursor-grabbing"
                  >
                    {/* Rule-of-thirds grid */}
                    <div className="pointer-events-none grid size-full grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/20" />
                      ))}
                    </div>

                    {/* 4 Corner handles (24x24 hit targets) */}
                    {(["nw", "ne", "sw", "se"] as const).map((handle) => {
                      const posClass =
                        handle === "nw"
                          ? "-top-3 -left-3 cursor-nwse-resize"
                          : handle === "ne"
                            ? "-top-3 -right-3 cursor-nesw-resize"
                            : handle === "sw"
                              ? "-bottom-3 -left-3 cursor-nesw-resize"
                              : "-bottom-3 -right-3 cursor-nwse-resize";
                      return (
                        <div
                          key={handle}
                          onPointerDown={(e) => startCropResize(handle, e)}
                          onPointerMove={onCropPointerMove}
                          onPointerUp={onCropPointerUp}
                          className={`absolute flex size-6 items-center justify-center ${posClass}`}
                        >
                          <span className="size-3 rounded-[3px] border border-zinc-950 bg-primary shadow-sm" />
                        </div>
                      );
                    })}

                    {/* 4 Edge handles */}
                    {(["n", "s", "w", "e"] as const).map((handle) => {
                      const isHorizontal = handle === "n" || handle === "s";
                      const posClass =
                        handle === "n"
                          ? "-top-3 left-1/2 -translate-x-1/2 cursor-ns-resize"
                          : handle === "s"
                            ? "-bottom-3 left-1/2 -translate-x-1/2 cursor-ns-resize"
                            : handle === "w"
                              ? "top-1/2 -left-3 -translate-y-1/2 cursor-ew-resize"
                              : "top-1/2 -right-3 -translate-y-1/2 cursor-ew-resize";
                      return (
                        <div
                          key={handle}
                          onPointerDown={(e) => startCropResize(handle, e)}
                          onPointerMove={onCropPointerMove}
                          onPointerUp={onCropPointerUp}
                          className={`absolute flex size-6 items-center justify-center ${posClass}`}
                        >
                          <span
                            className={`rounded-full border border-zinc-950 bg-primary shadow-sm ${
                              isHorizontal ? "h-1.5 w-5" : "h-5 w-1.5"
                            }`}
                          />
                        </div>
                      );
                    })}

                    <Badge className="pointer-events-none absolute right-1.5 bottom-1.5 h-4.5 border-0 bg-black/80 px-1.5 text-[10px] font-medium tabular-nums text-primary backdrop-blur-xs">
                      {cropPxW}×{cropPxH}px ({crop.aspect_label ?? "Free"})
                    </Badge>
                  </div>
                </div>
              </div>

              {/* Crop Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card/80 px-3 py-2">
                <div className="text-xs tabular-nums text-muted-foreground">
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
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={savingCrop || transforming}
                          onClick={() => setConfirmApplyCropOpen(true)}
                        />
                      }
                    >
                      <Scissors className="size-3" />
                      Crop Image File...
                    </TooltipTrigger>
                    <TooltipContent>
                      Permanently overwrite the image file on disk with this crop
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="xs"
                          disabled={savingCrop || transforming}
                          onClick={() => void handleSaveCropFrame()}
                        />
                      }
                    >
                      <Check className="size-3" />
                      {savingCrop ? "Saving..." : "Save Crop Frame"}
                    </TooltipTrigger>
                    <TooltipContent>
                      Non-destructive crop used by VLM Auto-Tag, Buckets, Export, and Training
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>
            </div>
          )}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem onClick={() => setToolMode((m) => (m === "view" ? "crop" : "view"))}>
            {toolMode === "view" ? <Crop /> : <Maximize2 />}
            {toolMode === "view" ? "Switch to Crop Mode" : "Switch to View Mode"}
            <ContextMenuShortcut>C</ContextMenuShortcut>
          </ContextMenuItem>
          {item.crop && toolMode === "view" && (
            <ContextMenuCheckboxItem
              checked={showCropOverlay}
              onCheckedChange={(checked) => setShowCropOverlay(Boolean(checked))}
            >
              Show Crop Frame
            </ContextMenuCheckboxItem>
          )}
          {toolMode === "view" && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              >
                <ZoomIn />
                Zoom In
                <ContextMenuShortcut>+</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() =>
                  setZoom((z) => {
                    const next = Math.max(0.25, Number((z - 0.25).toFixed(2)));
                    if (next <= 1) setPan({ x: 0, y: 0 });
                    return next;
                  })
                }
              >
                <ZoomOut />
                Zoom Out
                <ContextMenuShortcut>-</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem
                disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <Maximize2 />
                Reset Zoom (Fit)
                <ContextMenuShortcut>F</ContextMenuShortcut>
              </ContextMenuItem>
            </>
          )}
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={transforming}>
              <RotateCw />
              Transform Image
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-48">
              <ContextMenuItem
                disabled={transforming}
                onClick={() => void runTransform({ operation: "rotate_ccw" })}
              >
                <RotateCcw />
                Rotate 90° Left
                <ContextMenuShortcut>[</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem
                disabled={transforming}
                onClick={() => void runTransform({ operation: "rotate_cw" })}
              >
                <RotateCw />
                Rotate 90° Right
                <ContextMenuShortcut>]</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                disabled={transforming}
                onClick={() => void runTransform({ operation: "flip_horizontal" })}
              >
                <FlipHorizontal />
                Flip Horizontal
              </ContextMenuItem>
              <ContextMenuItem
                disabled={transforming}
                onClick={() => void runTransform({ operation: "flip_vertical" })}
              >
                <FlipVertical />
                Flip Vertical
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem onClick={() => onOpenAutotagSingle(item.id)}>
            <Sparkles />
            VLM Auto-Tag Photo
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!captionDraft.trim()}
            onClick={() => {
              void navigator.clipboard.writeText(captionDraft);
              toast.success("Caption copied");
            }}
          >
            <Copy />
            Copy Caption
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              void navigator.clipboard.writeText(item.filename);
              toast.success("Filename copied");
            }}
          >
            <FileText />
            Copy Filename
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => void onToggleExclude(item)}>
            {item.status === "excluded" ? <Eye /> : <EyeOff />}
            {item.status === "excluded" ? "Include in Training" : "Exclude from Training"}
            <ContextMenuShortcut>E</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem variant="destructive" onClick={() => setConfirmDeleteOpen(true)}>
            <Trash2 />
            Remove Photo
            <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {/* Bottom Filmstrip for fast photo switching */}
      {showFilmstrip && items.length > 1 && (
        <div
          aria-label="Dataset filmstrip"
          className="flex h-16 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-border/70 bg-background/80 px-3 py-1.5 [scroll-snap-type:x_proximity]"
        >
          {items.map((entry) => {
            const isCurrent = entry.id === item.id;
            const rev = imageRevisions?.[entry.id] ?? 0;
            const src = `${resolveApiUrl(entry.thumb_url)}${rev > 0 ? `?v=${rev}` : ""}`;
            return (
              <button
                key={entry.id}
                ref={isCurrent ? activeThumbRef : undefined}
                type="button"
                aria-label={`Open ${entry.filename}`}
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => onSelectPhoto(entry.id)}
                className={`relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-md bg-muted transition-[box-shadow,opacity,transform] duration-150 outline-none [scroll-snap-align:center] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                  isCurrent
                    ? "ring-2 ring-primary opacity-100"
                    : "ring-1 ring-border/70 opacity-65 hover:opacity-100 hover:ring-foreground/40"
                } ${entry.status === "excluded" ? "grayscale" : ""}`}
              >
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="block size-full object-cover"
                />
                {entry.crop && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-primary shadow"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );

  const metadataInspectorContent = (
    <ScrollArea className="h-full min-h-0 flex-1 bg-card/40">
      <div className="space-y-5 p-4">
        {/* Caption Editor */}
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="photo-detail-caption" className="text-xs font-semibold">
              Caption / Prompt Text
            </FieldLabel>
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
              {savingCaption ? "Saving..." : "Save Caption"}
              <Kbd className="ml-1 hidden sm:inline-flex">Ctrl+S</Kbd>
            </Button>
            {nextItem && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingCaption}
                      onClick={() => void handleSaveAndNext()}
                    />
                  }
                >
                  <span>{isCaptionDirty ? "Save & Next" : "Next"}</span>
                  <ArrowRight className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  <span>Save caption and go to next photo</span>
                  <Kbd>Ctrl+Enter</Kbd>
                </TooltipContent>
              </Tooltip>
            )}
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
        </Field>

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
            <Button type="submit" size="xs" variant="secondary" disabled={!newTagInput.trim()}>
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
                <Badge key={tag} variant="secondary" className="h-6 gap-1 pr-1 pl-2 text-[11px]">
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
        <Card size="sm" className="bg-muted/30">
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
                {item.crop_loss_pct >= 15 && <AlertTriangle className="size-3 text-amber-500" />}
                <span
                  className={
                    item.crop_loss_pct >= 15 ? "font-medium text-amber-500 dark:text-amber-400" : ""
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
    </ScrollArea>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      {/* Unified Studio Workspace Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button type="button" variant="ghost" size="xs" onClick={onBack} className="shrink-0">
            <ArrowLeft className="size-3.5" />
            <span className="hidden sm:inline">Back</span>
          </Button>
          <Separator orientation="vertical" className="h-4" />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap text-xs">
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbLink
                  render={<button type="button" onClick={onBack} />}
                  className="max-w-32 cursor-pointer truncate sm:max-w-44"
                >
                  {dataset.name}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage
                  className="max-w-48 truncate font-medium sm:max-w-72"
                  title={item.filename}
                >
                  {item.filename}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <ButtonGroup>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    aria-label="Previous photo"
                    disabled={!prevItem}
                    onClick={() => prevItem && onSelectPhoto(prevItem.id)}
                  />
                }
              >
                <ChevronLeft className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent className="flex items-center gap-2">
                <span>Previous photo</span>
                <Kbd>←</Kbd>
              </TooltipContent>
            </Tooltip>
            <ButtonGroupText className="h-6 bg-background px-2 text-[11px] tabular-nums text-muted-foreground">
              {currentIndex >= 0 ? `${currentIndex + 1} / ${items.length}` : "—"}
            </ButtonGroupText>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    aria-label="Next photo"
                    disabled={!nextItem}
                    onClick={() => nextItem && onSelectPhoto(nextItem.id)}
                  />
                }
              >
                <ChevronRight className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent className="flex items-center gap-2">
                <span>Next photo</span>
                <Kbd>→</Kbd>
              </TooltipContent>
            </Tooltip>
          </ButtonGroup>

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenAutotagSingle(item.id)}
          >
            <Sparkles className="size-3" />
            <span className="hidden sm:inline">Auto-Tag</span>
          </Button>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void onToggleExclude(item)}
                />
              }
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
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>
                {item.status === "excluded" ? "Include in training" : "Exclude from training"}
              </span>
              <Kbd>E</Kbd>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Delete photo"
                  className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  onClick={() => setConfirmDeleteOpen(true)}
                />
              }
            >
              <Trash2 className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>Remove photo from dataset</span>
              <Kbd>Del</Kbd>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={
                    (isLgUp ? rightPanel.isOpen : inspectorSheetOpen) ? "secondary" : "ghost"
                  }
                  aria-label="Toggle photo details panel"
                  onClick={() => {
                    if (isLgUp) rightPanel.toggle();
                    else setInspectorSheetOpen((v) => !v);
                  }}
                />
              }
            >
              <PanelRight className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>
              {(isLgUp ? rightPanel.isOpen : inspectorSheetOpen)
                ? "Hide details panel"
                : "Show details panel"}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Main Split Workspace */}
      {isLgUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="photo-stage" minSize="40%" className="min-h-0 overflow-hidden">
            {stageSection}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            id="photo-right-inspector"
            panelRef={rightPanel.panelRef}
            defaultSize={rightPanel.defaultSize}
            minSize={rightPanel.minSize}
            maxSize={rightPanel.maxSize}
            collapsedSize={0}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={rightPanel.onResize}
            className="min-h-0 overflow-hidden"
          >
            {metadataInspectorContent}
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        stageSection
      )}

      {/* Mobile / Narrow Details Sheet (<lg) */}
      {!isLgUp && (
        <Sheet open={inspectorSheetOpen} onOpenChange={setInspectorSheetOpen}>
          <SheetContent side="right" className="w-88 gap-0 p-0 sm:max-w-sm" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Photo Details</SheetTitle>
            </SheetHeader>
            {metadataInspectorContent}
          </SheetContent>
        </Sheet>
      )}

      {/* Confirm Destructive Crop File */}
      <AlertDialog open={confirmApplyCropOpen} onOpenChange={setConfirmApplyCropOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently crop image file?</AlertDialogTitle>
            <AlertDialogDescription>
              This will overwrite &ldquo;{item.filename}&rdquo; on disk to{" "}
              <span className="font-medium text-foreground">
                {cropPxW}×{cropPxH}px
              </span>{" "}
              and cannot be undone. Use &ldquo;Save Crop Frame&rdquo; instead to keep the original
              image intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmApplyCropOpen(false);
                void runTransform({ operation: "apply_crop", crop });
              }}
            >
              Crop Permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Delete Photo */}
      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove photo from dataset?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{item.filename}&rdquo; and its caption will be removed from &ldquo;
              {dataset.name}&rdquo;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmDeleteOpen(false);
                void onDeletePhoto(item.id);
              }}
            >
              Remove Photo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
