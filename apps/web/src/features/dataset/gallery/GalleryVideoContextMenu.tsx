import {
  CheckSquare,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  Images,
  Play,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/components/ui/context-menu";
import type { DatasetItem } from "@/lib/api";

interface GalleryVideoContextMenuProps {
  item: DatasetItem;
  isSelected: boolean;
  isMultiSelected: boolean;
  bulkTargetIds: string[];
  onSelect: (itemId: string, opts: { multi: boolean; range: boolean }) => void;
  onPlayVideo: (item: DatasetItem) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onSplitScenes?: (itemIds: string[]) => void;
  onResampleFps?: (itemIds: string[]) => void;
  onCaptionVideos?: (itemIds: string[]) => void;
  onToggleExclude?: (item: DatasetItem) => void;
  onToggleExcludeItems?: (itemIds: string[]) => void;
  onDeleteItems?: (itemIds: string[]) => void;
}

export function GalleryVideoContextMenu({
  item,
  isSelected,
  isMultiSelected,
  bulkTargetIds,
  onSelect,
  onPlayVideo,
  onExtractKeyframes,
  onSplitScenes,
  onResampleFps,
  onCaptionVideos,
  onToggleExclude,
  onToggleExcludeItems,
  onDeleteItems,
}: GalleryVideoContextMenuProps) {
  const canToggleExclude = Boolean(onToggleExcludeItems || onToggleExclude);

  return (
    <ContextMenuContent className="w-56">
      <ContextMenuItem onClick={() => onPlayVideo(item)}>
        <Play />
        Open Video Editor
        <ContextMenuShortcut>Enter</ContextMenuShortcut>
      </ContextMenuItem>
      {onExtractKeyframes && (
        <ContextMenuItem onClick={() => onExtractKeyframes(item)}>
          <Images />
          Extract Keyframes...
        </ContextMenuItem>
      )}
      {(onSplitScenes || onResampleFps || onCaptionVideos) && <ContextMenuSeparator />}
      {onSplitScenes && (
        <ContextMenuItem onClick={() => onSplitScenes(bulkTargetIds)}>
          <Scissors />
          {isMultiSelected ? `Scene Split (${bulkTargetIds.length})...` : "Scene Split..."}
        </ContextMenuItem>
      )}
      {onResampleFps && (
        <ContextMenuItem onClick={() => onResampleFps(bulkTargetIds)}>
          <Gauge />
          {isMultiSelected ? `Resample FPS (${bulkTargetIds.length})...` : "Resample FPS..."}
        </ContextMenuItem>
      )}
      {onCaptionVideos && (
        <ContextMenuItem onClick={() => onCaptionVideos(bulkTargetIds)}>
          <Sparkles />
          {isMultiSelected ? `Video Caption (${bulkTargetIds.length})...` : "Video Caption..."}
        </ContextMenuItem>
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
      {canToggleExclude && (
        <ContextMenuItem
          onClick={() => {
            if (isMultiSelected && onToggleExcludeItems) {
              onToggleExcludeItems(bulkTargetIds);
            } else if (onToggleExclude) {
              onToggleExclude(item);
            } else if (onToggleExcludeItems) {
              onToggleExcludeItems([item.id]);
            }
          }}
        >
          {item.status === "excluded" ? <Eye /> : <EyeOff />}
          {isMultiSelected
            ? `Toggle Exclude (${bulkTargetIds.length})`
            : item.status === "excluded"
              ? "Include in Training"
              : "Exclude from Training"}
          <ContextMenuShortcut>E</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => onSelect(item.id, { multi: true, range: false })}>
        <CheckSquare />
        {isSelected ? "Deselect Clip" : "Add to Selection"}
        <ContextMenuShortcut>Space</ContextMenuShortcut>
      </ContextMenuItem>
      {onDeleteItems && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={() => onDeleteItems(bulkTargetIds)}>
            <Trash2 />
            {isMultiSelected ? `Remove ${bulkTargetIds.length} Clips...` : "Remove Clip..."}
            <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}
