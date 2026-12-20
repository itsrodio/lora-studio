import { AlertTriangle, Copy, Crop, Eye, EyeOff, Maximize2, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { type DatasetItem, resolveApiUrl } from "@/lib/api";
import { VideoInspectorSection } from "./VideoInspectorSection";

function ItemCaptionEditor({
  item,
  onSaveCaption,
}: {
  item: DatasetItem;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean | void>;
}) {
  const [captionDraft, setCaptionDraft] = useState(item.caption);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveCaption(item.id, captionDraft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Field>
      <FieldLabel htmlFor="item-caption" className="text-xs">
        Caption / Tags
      </FieldLabel>
      <Textarea
        id="item-caption"
        rows={6}
        value={captionDraft}
        onChange={(e) => setCaptionDraft(e.target.value)}
        placeholder="ohwx person, studio portrait, natural light..."
        className="text-xs leading-relaxed"
      />
      <Button
        type="button"
        size="sm"
        className="w-full"
        onClick={() => void handleSave()}
        disabled={saving || captionDraft === item.caption}
      >
        {saving ? "Saving..." : "Save Caption"}
      </Button>
    </Field>
  );
}

interface InspectorItemTabProps {
  activeItem: DatasetItem | null;
  imageRevision: number;
  onOpenPhoto: (itemId: string, mode?: "view" | "crop") => void;
  onUpscaleItem?: (itemId: string) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRevertOriginal: (itemId: string) => Promise<void>;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean | void>;
  onSaveVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetVideoTrim: (itemId: string) => Promise<void>;
  onApplyVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertVideoOriginal: (itemId: string) => Promise<void>;
  onExtractKeyframes: (item: DatasetItem) => void;
}

export function InspectorItemTab({
  activeItem,
  imageRevision,
  onOpenPhoto,
  onUpscaleItem,
  onToggleExclude,
  onRevertOriginal,
  onSaveCaption,
  onSaveVideoTrim,
  onResetVideoTrim,
  onApplyVideoTrim,
  onRevertVideoOriginal,
  onExtractKeyframes,
}: InspectorItemTabProps) {
  if (!activeItem) {
    return (
      <Empty className="border border-dashed border-border/70 p-5">
        <EmptyHeader>
          <EmptyDescription className="text-xs">
            Click an item to inspect it, or double-click any photo or video clip to open the full
            viewer. Hold Ctrl/Shift for multi-selection.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (activeItem.media_type === "video") {
    return (
      <div className="space-y-4">
        <VideoInspectorSection
          activeItem={activeItem}
          imageRevision={imageRevision}
          onExpandPlayer={(item) => onOpenPhoto(item.id, "view")}
          onToggleExclude={onToggleExclude}
          onSaveVideoTrim={onSaveVideoTrim}
          onResetVideoTrim={onResetVideoTrim}
          onApplyVideoTrim={onApplyVideoTrim}
          onRevertVideoOriginal={onRevertVideoOriginal}
          onExtractKeyframes={onExtractKeyframes}
        />
        <ItemCaptionEditor
          key={`${activeItem.id}:${activeItem.caption}`}
          item={activeItem}
          onSaveCaption={onSaveCaption}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <button
              type="button"
              onClick={() => onOpenPhoto(activeItem.id)}
              className="group relative block w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <img
            src={`${resolveApiUrl(activeItem.thumb_url)}${
              imageRevision > 0 ? `?v=${imageRevision}` : ""
            }`}
            alt={activeItem.filename}
            draggable={false}
            className="block max-h-48 w-full object-contain transition group-hover:scale-[1.02]"
          />
          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition group-hover:opacity-100">
            <Maximize2 className="size-3" />
            Open Editor
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuItem onClick={() => onOpenPhoto(activeItem.id, "view")}>
            <Maximize2 />
            Open Photo Editor
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onOpenPhoto(activeItem.id, "crop")}>
            <Crop />
            {activeItem.crop ? "Edit Crop in Editor" : "Crop in Editor"}
          </ContextMenuItem>
          {onUpscaleItem && (
            <ContextMenuItem onClick={() => onUpscaleItem(activeItem.id)}>
              <Maximize2 />
              Upscale &amp; Compare
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!activeItem.caption.trim()}
            onClick={() => {
              void navigator.clipboard.writeText(activeItem.caption);
              toast.success("Caption copied");
            }}
          >
            <Copy />
            Copy Caption
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void onToggleExclude(activeItem)}>
            {activeItem.status === "excluded" ? <Eye /> : <EyeOff />}
            {activeItem.status === "excluded" ? "Include in Training" : "Exclude from Training"}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <div className="space-y-1 text-xs">
        <div className="truncate font-semibold" title={activeItem.filename}>
          {activeItem.filename}
        </div>
        <div className="tabular-nums text-muted-foreground">
          {activeItem.width}×{activeItem.height}
          {activeItem.crop
            ? ` (crop ${activeItem.effective_width}×${activeItem.effective_height})`
            : ""}{" "}
          · Bucket {activeItem.bucket_label}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <span>
            Crop loss:{" "}
            <span
              className={
                activeItem.crop_loss_pct >= 15
                  ? "font-medium text-amber-500 dark:text-amber-400"
                  : "text-foreground"
              }
            >
              {activeItem.crop_loss_pct}%
            </span>
          </span>
          {activeItem.blur_score !== null && activeItem.blur_score !== undefined && (
            <span>
              Sharpness:{" "}
              <span
                className={
                  activeItem.is_blurry
                    ? "font-medium text-amber-500 dark:text-amber-400"
                    : "text-foreground"
                }
              >
                {Math.round(activeItem.blur_score)}
              </span>
            </span>
          )}
        </div>
        {(activeItem.is_low_res || activeItem.is_blurry) && (
          <div className="flex flex-wrap gap-1 pt-1">
            {activeItem.is_low_res && (
              <Badge
                variant="outline"
                className="h-5 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400"
              >
                <AlertTriangle className="size-2.5" />
                Low Resolution
              </Badge>
            )}
            {activeItem.is_blurry && (
              <Badge
                variant="outline"
                className="h-5 border-rose-500/40 bg-rose-500/10 text-[10px] text-rose-600 dark:text-rose-400"
              >
                <AlertTriangle className="size-2.5" />
                Soft / Blurry
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="col-span-2"
          onClick={() => onOpenPhoto(activeItem.id, "view")}
        >
          <Maximize2 className="size-3" />
          Open Photo Editor
        </Button>
        {onUpscaleItem && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="col-span-2"
            onClick={() => onUpscaleItem(activeItem.id)}
          >
            <Maximize2 className="size-3" />
            Upscale &amp; Compare
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => onOpenPhoto(activeItem.id, "crop")}
        >
          <Crop className="size-3" />
          {activeItem.crop ? "Edit Crop" : "Crop"}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void onToggleExclude(activeItem)}
        >
          {activeItem.status === "excluded" ? (
            <>
              <Eye className="size-3" /> Include
            </>
          ) : (
            <>
              <EyeOff className="size-3" /> Exclude
            </>
          )}
        </Button>
        {activeItem.has_original_backup && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="col-span-2 text-muted-foreground"
            onClick={() => void onRevertOriginal(activeItem.id)}
          >
            <RotateCcw className="size-3" />
            Revert to Original Image
          </Button>
        )}
      </div>

      <ItemCaptionEditor
        key={`${activeItem.id}:${activeItem.caption}`}
        item={activeItem}
        onSaveCaption={onSaveCaption}
      />
    </div>
  );
}
