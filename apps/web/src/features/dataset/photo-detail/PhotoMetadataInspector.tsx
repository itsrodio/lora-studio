import { AlertTriangle, ArrowRight, Plus, Save, Tag, X } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetItem, TagFrequency } from "@/lib/api";
import { formatDurationSec, formatFileSize, formatFps } from "@/lib/format";

interface PhotoMetadataInspectorProps {
  item: DatasetItem;
  triggerWord: string;
  captionDraft: string;
  wordCount: number;
  isCaptionDirty: boolean;
  savingCaption: boolean;
  hasNextItem: boolean;
  hasTrigger: boolean;
  newTagInput: string;
  draftTags: string[];
  suggestedTags: TagFrequency[];
  onCaptionDraftChange: (value: string) => void;
  onSaveCaption: () => Promise<void>;
  onSaveAndNext: () => Promise<void>;
  onRevertCaption: () => void;
  onToggleTriggerWord: () => void;
  onNewTagInputChange: (value: string) => void;
  onAppendTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  trimSection?: ReactNode;
}

export function PhotoMetadataInspector({
  item,
  triggerWord,
  captionDraft,
  wordCount,
  isCaptionDirty,
  savingCaption,
  hasNextItem,
  hasTrigger,
  newTagInput,
  draftTags,
  suggestedTags,
  onCaptionDraftChange,
  onSaveCaption,
  onSaveAndNext,
  onRevertCaption,
  onToggleTriggerWord,
  onNewTagInputChange,
  onAppendTag,
  onRemoveTag,
  trimSection,
}: PhotoMetadataInspectorProps) {
  const isVideo = item.media_type === "video";
  const displayFrames = item.effective_frame_count ?? item.frame_count;

  return (
    <ScrollArea className="h-full min-h-0 flex-1 bg-card/40">
      <div className="space-y-5 p-4">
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
            onChange={(e) => onCaptionDraftChange(e.target.value)}
            placeholder={
              isVideo
                ? "Describe the video clip or add comma-separated tags..."
                : "Describe the photo or add comma-separated tags..."
            }
            className="min-h-32 text-xs leading-relaxed"
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="flex-1"
              disabled={!isCaptionDirty || savingCaption}
              onClick={() => void onSaveCaption()}
            >
              <Save className="size-3.5" />
              {savingCaption ? "Saving..." : "Save Caption"}
              <Kbd className="ml-1 hidden sm:inline-flex">Ctrl+S</Kbd>
            </Button>
            {hasNextItem && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingCaption}
                      onClick={() => void onSaveAndNext()}
                    />
                  }
                >
                  <span>{isCaptionDirty ? "Save & Next" : "Next"}</span>
                  <ArrowRight className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  <span>
                    {isVideo
                      ? "Save caption and go to next clip"
                      : "Save caption and go to next photo"}
                  </span>
                  <Kbd>Ctrl+Enter</Kbd>
                </TooltipContent>
              </Tooltip>
            )}
            {isCaptionDirty && (
              <Button type="button" size="sm" variant="ghost" onClick={onRevertCaption}>
                Revert
              </Button>
            )}
          </div>

          {triggerWord && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="w-full"
              onClick={onToggleTriggerWord}
            >
              <Tag className="size-3" />
              {hasTrigger ? `Remove trigger "${triggerWord}"` : `Prepend trigger "${triggerWord}"`}
            </Button>
          )}
        </Field>

        {trimSection && (
          <>
            <Separator />
            {trimSection}
          </>
        )}

        <Separator />

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold">Tags ({draftTags.length})</h3>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAppendTag(newTagInput);
              onNewTagInputChange("");
            }}
            className="flex gap-1.5"
          >
            <Input
              type="text"
              value={newTagInput}
              onChange={(e) => onNewTagInputChange(e.target.value)}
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
                    onClick={() => onRemoveTag(tag)}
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
                    render={<button type="button" onClick={() => onAppendTag(entry.tag)} />}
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

        <Card size="sm" className="bg-muted/30">
          <CardContent className="space-y-2 text-xs">
            <div className="font-semibold text-foreground">
              {isVideo ? "Clip Details" : "Image Details"}
            </div>
            <dl className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px]">
              <dt className="text-muted-foreground">Resolution</dt>
              <dd className="text-right font-medium tabular-nums">
                {item.width} × {item.height}px
              </dd>
              {isVideo ? (
                <>
                  <dt className="text-muted-foreground">Duration</dt>
                  <dd className="text-right tabular-nums">
                    {formatDurationSec(item.effective_duration_sec ?? item.duration_sec)}
                    {item.is_trimmed && item.duration_sec !== null && (
                      <span className="text-muted-foreground">
                        {" "}
                        (orig {formatDurationSec(item.duration_sec)})
                      </span>
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Frame Rate</dt>
                  <dd className="text-right tabular-nums">
                    {item.fps !== null && item.fps !== undefined && item.fps > 0
                      ? formatFps(item.fps)
                      : "—"}
                  </dd>
                  <dt className="text-muted-foreground">Frames</dt>
                  <dd className="text-right tabular-nums">
                    {displayFrames !== null && displayFrames !== undefined && displayFrames > 0
                      ? displayFrames
                      : "—"}
                  </dd>
                  <dt className="text-muted-foreground">File Size</dt>
                  <dd className="text-right tabular-nums">{formatFileSize(item.file_size)}</dd>
                  <dt className="text-muted-foreground">LoRA Bucket</dt>
                  <dd className="text-right font-medium">{item.bucket_label}</dd>
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="text-right capitalize">{item.status}</dd>
                </>
              ) : (
                <>
                  <dt className="text-muted-foreground">Aspect Ratio</dt>
                  <dd className="text-right tabular-nums">{item.aspect_ratio}</dd>
                  <dt className="text-muted-foreground">File Size</dt>
                  <dd className="text-right tabular-nums">{formatFileSize(item.file_size)}</dd>
                  <dt className="text-muted-foreground">LoRA Bucket</dt>
                  <dd className="text-right font-medium">{item.bucket_label}</dd>
                  <dt className="text-muted-foreground">Crop Loss</dt>
                  <dd className="flex items-center justify-end gap-1 tabular-nums">
                    {item.crop_loss_pct >= 15 && (
                      <AlertTriangle className="size-3 text-amber-500" aria-hidden="true" />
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
                </>
              )}
            </dl>
          </CardContent>
        </Card>
      </div>
    </ScrollArea>
  );
}
