import {
  Columns2,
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
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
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
import type { DatasetItem, ImageTransformRequest } from "@/lib/api";

interface PhotoStageContextMenuProps {
  children: ReactNode;
  item: DatasetItem;
  toolMode: "view" | "crop" | "compare";
  showCropOverlay: boolean;
  zoom: number;
  pan: { x: number; y: number };
  transforming: boolean;
  captionDraft: string;
  onToggleToolMode: () => void;
  onEnterCompareMode?: () => void;
  onShowCropOverlayChange: (checked: boolean) => void;
  onZoomInStep: () => void;
  onAdjustZoom: (delta: number) => void;
  onResetZoom: () => void;
  onRunTransform: (req: ImageTransformRequest) => Promise<void>;
  onOpenAutoCropSingle?: (itemId: string) => void;
  onOpenUpscaleSingle?: (itemId: string) => void;
  onOpenAutotagSingle: (itemId: string) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRequestDelete: () => void;
}

export function PhotoStageContextMenu({
  children,
  item,
  toolMode,
  showCropOverlay,
  zoom,
  pan,
  transforming,
  captionDraft,
  onToggleToolMode,
  onEnterCompareMode,
  onShowCropOverlayChange,
  onZoomInStep,
  onAdjustZoom,
  onResetZoom,
  onRunTransform,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
  onOpenAutotagSingle,
  onToggleExclude,
  onRequestDelete,
}: PhotoStageContextMenuProps) {
  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onClick={onToggleToolMode}>
          {toolMode === "view" ? <Crop /> : <Maximize2 />}
          {toolMode === "view" ? "Switch to Crop Mode" : "Switch to View Mode"}
          <ContextMenuShortcut>C</ContextMenuShortcut>
        </ContextMenuItem>
        {item.has_original_backup && onEnterCompareMode && toolMode !== "compare" && (
          <ContextMenuItem onClick={onEnterCompareMode}>
            <Columns2 />
            Compare with Original
          </ContextMenuItem>
        )}
        {item.crop && toolMode === "view" && (
          <ContextMenuCheckboxItem
            checked={showCropOverlay}
            onCheckedChange={(checked) => onShowCropOverlayChange(Boolean(checked))}
          >
            Show Crop Frame
          </ContextMenuCheckboxItem>
        )}
        {toolMode === "view" && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={onZoomInStep}>
              <ZoomIn />
              Zoom In
              <ContextMenuShortcut>+</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => onAdjustZoom(-0.25)}>
              <ZoomOut />
              Zoom Out
              <ContextMenuShortcut>-</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
              onClick={onResetZoom}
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
              onClick={() => void onRunTransform({ operation: "rotate_ccw" })}
            >
              <RotateCcw />
              Rotate 90° Left
              <ContextMenuShortcut>[</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={transforming}
              onClick={() => void onRunTransform({ operation: "rotate_cw" })}
            >
              <RotateCw />
              Rotate 90° Right
              <ContextMenuShortcut>]</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={transforming}
              onClick={() => void onRunTransform({ operation: "flip_horizontal" })}
            >
              <FlipHorizontal />
              Flip Horizontal
            </ContextMenuItem>
            <ContextMenuItem
              disabled={transforming}
              onClick={() => void onRunTransform({ operation: "flip_vertical" })}
            >
              <FlipVertical />
              Flip Vertical
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Sparkles />
            AI Tools
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-52">
            {onOpenAutoCropSingle && (
              <ContextMenuItem onClick={() => onOpenAutoCropSingle(item.id)}>
                <Crop />
                Smart Auto-Crop
              </ContextMenuItem>
            )}
            {onOpenUpscaleSingle && (
              <ContextMenuItem onClick={() => onOpenUpscaleSingle(item.id)}>
                <Maximize2 />
                Upscale &amp; Compare
              </ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => onOpenAutotagSingle(item.id)}>
              <Sparkles />
              VLM Auto-Tag
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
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
        <ContextMenuItem variant="destructive" onClick={onRequestDelete}>
          <Trash2 />
          Remove Photo
          <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
