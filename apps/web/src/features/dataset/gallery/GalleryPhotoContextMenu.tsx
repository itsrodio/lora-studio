import {
  CheckSquare,
  Copy,
  Crop,
  Eye,
  EyeOff,
  FileText,
  FlipHorizontal,
  FlipVertical,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import type { DatasetItem, ImageTransformRequest } from "@/lib/api";

interface GalleryPhotoContextMenuProps {
  item: DatasetItem;
  isSelected: boolean;
  isMultiSelected: boolean;
  bulkTargetIds: string[];
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onOpenPhoto: (item: DatasetItem, mode?: "view" | "crop") => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onTransformImage?: (itemId: string, req: ImageTransformRequest) => void;
  onAutotagItems?: (itemIds: string[]) => void;
  onAutoCropItems?: (itemIds: string[]) => void;
  onUpscaleItems?: (itemIds: string[]) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

export function GalleryPhotoContextMenu({
  item,
  isSelected,
  isMultiSelected,
  bulkTargetIds,
  onSelect,
  onOpenPhoto,
  onToggleExclude,
  onTransformImage,
  onAutotagItems,
  onAutoCropItems,
  onUpscaleItems,
  onDeleteItems,
}: GalleryPhotoContextMenuProps) {
  return (
    <ContextMenuContent className="w-52">
      <ContextMenuItem onClick={() => onOpenPhoto(item, "view")}>
        <Maximize2 />
        Open Photo Editor
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onOpenPhoto(item, "crop")}>
        <Crop />
        {item.crop ? "Edit Crop in Editor" : "Crop in Editor"}
      </ContextMenuItem>
      {onAutotagItems && (
        <ContextMenuItem onClick={() => onAutotagItems(bulkTargetIds)}>
          <Sparkles />
          {isMultiSelected
            ? `VLM Auto-Tag (${bulkTargetIds.length} selected)`
            : "VLM Auto-Tag Photo"}
        </ContextMenuItem>
      )}
      {onAutoCropItems && (
        <ContextMenuItem onClick={() => onAutoCropItems(bulkTargetIds)}>
          <Crop />
          {isMultiSelected
            ? `Smart Auto-Crop (${bulkTargetIds.length} selected)`
            : "Smart Auto-Crop Photo"}
        </ContextMenuItem>
      )}
      {onUpscaleItems && (
        <ContextMenuItem onClick={() => onUpscaleItems(bulkTargetIds)}>
          <Maximize2 />
          {isMultiSelected ? `Upscale (${bulkTargetIds.length} selected)` : "Upscale & Compare"}
        </ContextMenuItem>
      )}
      {onTransformImage && (
        <>
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <RotateCw />
              Transform Image
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-48">
              <ContextMenuItem
                onClick={() => onTransformImage(item.id, { operation: "rotate_ccw" })}
              >
                <RotateCcw />
                Rotate 90° Left
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onTransformImage(item.id, { operation: "rotate_cw" })}
              >
                <RotateCw />
                Rotate 90° Right
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onTransformImage(item.id, { operation: "flip_horizontal" })}
              >
                <FlipHorizontal />
                Flip Horizontal
              </ContextMenuItem>
              {item.has_original_backup && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    onClick={() => onTransformImage(item.id, { operation: "revert_original" })}
                  >
                    <RotateCcw />
                    Revert to Original
                  </ContextMenuItem>
                </>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onTransformImage(item.id, { operation: "flip_vertical" })}
                className="text-amber-600 dark:text-amber-400"
              >
                <FlipVertical />
                Flip Vertical (Caution)
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={!item.caption.trim()}
        onClick={() => {
          void navigator.clipboard.writeText(item.caption);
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
      {onToggleExclude && (
        <ContextMenuItem onClick={() => onToggleExclude(item)}>
          {item.status === "excluded" ? <Eye /> : <EyeOff />}
          {item.status === "excluded" ? "Include in Training" : "Exclude from Training"}
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => onSelect(item.id, { multi: true, range: false })}>
        <CheckSquare />
        {isSelected ? "Deselect Photo" : "Add to Selection"}
      </ContextMenuItem>
      {onDeleteItems && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={() => onDeleteItems(bulkTargetIds)}>
            <Trash2 />
            {isMultiSelected ? `Remove ${bulkTargetIds.length} Selected...` : "Remove Photo..."}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}
