import { useEffect } from "react";
import type { DatasetItem, ImageTransformRequest } from "@/lib/api";
import type { CropOrientation } from "@/lib/crop";

interface UsePhotoDetailShortcutsParams {
  isActiveTab: boolean;
  isModalOpen: boolean;
  toolMode: "view" | "crop" | "compare";
  cropOrientation: CropOrientation;
  item: DatasetItem;
  prevItemId: string | null;
  nextItemId: string | null;
  onSaveCaption: () => Promise<void>;
  onSaveAndNext: () => Promise<void>;
  onSelectPhoto: (itemId: string) => void;
  onBack: () => void;
  onToggleToolMode: () => void;
  onExitCropMode: () => void;
  onOpenDeleteConfirm: () => void;
  onChangeOrientation: (orientation: CropOrientation) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRunTransform: (req: ImageTransformRequest) => Promise<void>;
  onResetZoom: () => void;
  onAdjustZoom: (delta: number) => void;
}

/**
 * Bind keyboard shortcuts for PhotoDetailView navigation, transforms, zoom, and caption saving.
 */
export function usePhotoDetailShortcuts({
  isActiveTab,
  isModalOpen,
  toolMode,
  cropOrientation,
  item,
  prevItemId,
  nextItemId,
  onSaveCaption,
  onSaveAndNext,
  onSelectPhoto,
  onBack,
  onToggleToolMode,
  onExitCropMode,
  onOpenDeleteConfirm,
  onChangeOrientation,
  onToggleExclude,
  onRunTransform,
  onResetZoom,
  onAdjustZoom,
}: UsePhotoDetailShortcutsParams) {
  useEffect(() => {
    if (!isActiveTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isModalOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void onSaveCaption();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void onSaveAndNext();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (isEditable || e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (e.key === "ArrowLeft" && prevItemId) {
        e.preventDefault();
        onSelectPhoto(prevItemId);
      } else if (e.key === "ArrowRight" && nextItemId) {
        e.preventDefault();
        onSelectPhoto(nextItemId);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (toolMode === "crop" || toolMode === "compare") {
          onExitCropMode();
        } else {
          onBack();
        }
      } else if (e.key === "Delete") {
        e.preventDefault();
        onOpenDeleteConfirm();
      } else if (key === "c") {
        e.preventDefault();
        onToggleToolMode();
      } else if (toolMode === "crop" && key === "x") {
        e.preventDefault();
        onChangeOrientation(cropOrientation === "portrait" ? "landscape" : "portrait");
      } else if (key === "e") {
        e.preventDefault();
        void onToggleExclude(item);
      } else if (e.key === "[") {
        e.preventDefault();
        void onRunTransform({ operation: "rotate_ccw" });
      } else if (e.key === "]") {
        e.preventDefault();
        void onRunTransform({ operation: "rotate_cw" });
      } else if (
        (toolMode === "view" || toolMode === "compare") &&
        (key === "f" || e.key === "0")
      ) {
        e.preventDefault();
        onResetZoom();
      } else if (
        (toolMode === "view" || toolMode === "compare") &&
        (e.key === "+" || e.key === "=")
      ) {
        e.preventDefault();
        onAdjustZoom(0.25);
      } else if ((toolMode === "view" || toolMode === "compare") && e.key === "-") {
        e.preventDefault();
        onAdjustZoom(-0.25);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    cropOrientation,
    isActiveTab,
    isModalOpen,
    item,
    nextItemId,
    onAdjustZoom,
    onBack,
    onChangeOrientation,
    onExitCropMode,
    onOpenDeleteConfirm,
    onResetZoom,
    onRunTransform,
    onSaveAndNext,
    onSaveCaption,
    onSelectPhoto,
    onToggleExclude,
    onToggleToolMode,
    prevItemId,
    toolMode,
  ]);
}
