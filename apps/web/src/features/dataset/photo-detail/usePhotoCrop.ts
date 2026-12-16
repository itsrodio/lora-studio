import type { PointerEvent } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  clamp,
  computeMovedCrop,
  computeResizedCrop,
  type CropDragState,
  type ResizeHandle,
  round4,
} from "@/features/dataset/photo-detail/photoCropGeometry";
import type { CropBox } from "@/lib/api";
import {
  type AspectFamily,
  buildCenteredCrop,
  type CropOrientation,
  formatAspectLabel,
  getAspectRatio,
  parseAspectLabel,
} from "@/lib/crop";

interface UsePhotoCropParams {
  itemSyncKey: string;
  itemId: string;
  imageWidth: number;
  imageHeight: number;
  initialCrop: CropBox | null | undefined;
  onSaveCrop: (itemId: string, crop: CropBox | null) => Promise<void>;
  onSavedCloseToView: () => void;
}

/**
 * Manage interactive crop-frame state, presets, pointer dragging/resizing, and save/clear actions.
 */
export function usePhotoCrop({
  itemSyncKey,
  itemId,
  imageWidth,
  imageHeight,
  initialCrop,
  onSaveCrop,
  onSavedCloseToView,
}: UsePhotoCropParams) {
  const naturalOrientation: CropOrientation = imageHeight >= imageWidth ? "portrait" : "landscape";
  const [cropOrientation, setCropOrientation] = useState<CropOrientation>(
    () => parseAspectLabel(initialCrop?.aspect_label, naturalOrientation).orientation,
  );
  const [crop, setCrop] = useState<CropBox>(() =>
    initialCrop ? initialCrop : buildCenteredCrop(imageWidth, imageHeight, 1, 0.9, "1:1"),
  );
  const [cropScale, setCropScale] = useState(() =>
    initialCrop ? Math.max(initialCrop.width, initialCrop.height) : 0.9,
  );
  const [savingCrop, setSavingCrop] = useState(false);

  const [prevSyncKey, setPrevSyncKey] = useState(itemSyncKey);
  if (itemSyncKey !== prevSyncKey) {
    setPrevSyncKey(itemSyncKey);
    setCrop(initialCrop ?? buildCenteredCrop(imageWidth, imageHeight, 1, 0.9, "1:1"));
    setCropScale(initialCrop ? Math.max(initialCrop.width, initialCrop.height) : 0.9);
    setCropOrientation(parseAspectLabel(initialCrop?.aspect_label, naturalOrientation).orientation);
  }

  const cropStageRef = useRef<HTMLDivElement>(null);
  const cropDragRef = useRef<CropDragState | null>(null);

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
      setCrop(buildCenteredCrop(imageWidth, imageHeight, ratio, nextScale, label));
    },
    [cropOrientation, cropScale, imageHeight, imageWidth],
  );

  const handleOrientationChange = useCallback(
    (nextOrientation: CropOrientation) => {
      if (nextOrientation === cropOrientation) return;
      setCropOrientation(nextOrientation);

      if (parsedCropAspect.family.id === "free") {
        const curPxW = crop.width * imageWidth;
        const curPxH = crop.height * imageHeight;
        const isCurrentlyPortrait = curPxH > curPxW;
        const wantsPortrait = nextOrientation === "portrait";
        if (curPxW !== curPxH && isCurrentlyPortrait !== wantsPortrait) {
          const flippedRatio = curPxH / Math.max(curPxW, 1);
          setCrop(buildCenteredCrop(imageWidth, imageHeight, flippedRatio, cropScale, "Free"));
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
      imageHeight,
      imageWidth,
      parsedCropAspect.family,
    ],
  );

  const handleCropScaleChange = useCallback(
    (nextScale: number) => {
      setCropScale(nextScale);
      const ratio = getAspectRatio(parsedCropAspect.family, cropOrientation);
      if (ratio !== null) {
        applyAspectFamily(parsedCropAspect.family, cropOrientation, nextScale);
      } else {
        const curRatio = (crop.width * imageWidth) / Math.max(crop.height * imageHeight, 1);
        setCrop(
          buildCenteredCrop(
            imageWidth,
            imageHeight,
            curRatio,
            nextScale,
            crop.aspect_label ?? "Free",
          ),
        );
      }
    },
    [
      applyAspectFamily,
      crop.aspect_label,
      crop.height,
      crop.width,
      cropOrientation,
      imageHeight,
      imageWidth,
      parsedCropAspect.family,
    ],
  );

  const handleCenterCrop = useCallback(() => {
    setCrop((prev) => ({
      ...prev,
      x: round4(clamp((1 - prev.width) / 2, 0, 1 - prev.width)),
      y: round4(clamp((1 - prev.height) / 2, 0, 1 - prev.height)),
    }));
  }, []);

  const handleFullCrop = useCallback(() => {
    setCropScale(1);
    const ratio = getAspectRatio(parsedCropAspect.family, cropOrientation);
    if (ratio !== null) {
      const label = formatAspectLabel(parsedCropAspect.family, cropOrientation);
      setCrop(buildCenteredCrop(imageWidth, imageHeight, ratio, 1, label));
    } else {
      setCrop({ x: 0, y: 0, width: 1, height: 1, aspect_label: "Free" });
    }
  }, [cropOrientation, imageHeight, imageWidth, parsedCropAspect.family]);

  const startCropMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      cropDragRef.current = {
        mode: "move",
        startX: e.clientX,
        startY: e.clientY,
        orig: { ...crop },
      };
    },
    [crop],
  );

  const startCropResize = useCallback(
    (handle: ResizeHandle, e: PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      cropDragRef.current = {
        mode: "resize",
        handle,
        startX: e.clientX,
        startY: e.clientY,
        orig: { ...crop },
      };
    },
    [crop],
  );

  const onCropPointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const drag = cropDragRef.current;
      const stage = cropStageRef.current;
      if (!drag || !stage) return;

      const rect = stage.getBoundingClientRect();
      const dx = (e.clientX - drag.startX) / Math.max(rect.width, 1);
      const dy = (e.clientY - drag.startY) / Math.max(rect.height, 1);

      if (drag.mode === "move") {
        setCrop(computeMovedCrop(drag.orig, dx, dy));
        return;
      }

      const next = computeResizedCrop({
        orig: drag.orig,
        handle: drag.handle,
        dx,
        dy,
        cropOrientation,
        imageWidth,
        imageHeight,
      });
      setCrop(next);
      setCropScale(Number(Math.max(next.width, next.height).toFixed(2)));
    },
    [cropOrientation, imageHeight, imageWidth],
  );

  const onCropPointerUp = useCallback(() => {
    cropDragRef.current = null;
  }, []);

  const handleSaveCropFrame = useCallback(async () => {
    setSavingCrop(true);
    try {
      await onSaveCrop(itemId, crop);
      onSavedCloseToView();
    } finally {
      setSavingCrop(false);
    }
  }, [crop, itemId, onSaveCrop, onSavedCloseToView]);

  const handleClearCropFrame = useCallback(async () => {
    setSavingCrop(true);
    try {
      await onSaveCrop(itemId, null);
    } finally {
      setSavingCrop(false);
    }
  }, [itemId, onSaveCrop]);

  return {
    cropOrientation,
    crop,
    cropScale,
    savingCrop,
    cropStageRef,
    parsedCropAspect,
    applyAspectFamily,
    handleOrientationChange,
    handleCropScaleChange,
    handleCenterCrop,
    handleFullCrop,
    startCropMove,
    startCropResize,
    onCropPointerMove,
    onCropPointerUp,
    handleSaveCropFrame,
    handleClearCropFrame,
  };
}
