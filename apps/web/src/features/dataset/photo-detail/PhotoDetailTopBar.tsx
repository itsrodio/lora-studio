import { cn } from "cn";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  Gauge,
  Images,
  Maximize2,
  PanelRight,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ModalityIcon } from "@/components/ModalityBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetItem } from "@/lib/api";
import { formatDurationSec, formatFps } from "@/lib/format";
import { getModalityTheme } from "@/lib/modality-theme";
import type { DatasetViewMode } from "@/lib/router";

interface PhotoDetailTopBarProps {
  item: DatasetItem;
  currentIndex: number;
  totalItems: number;
  prevItemId: string | null;
  nextItemId: string | null;
  isInspectorOpen: boolean;
  returnView: DatasetViewMode;
  onBack: () => void;
  onSelectPhoto: (itemId: string) => void;
  onOpenAutoCropSingle?: (itemId: string) => void;
  onOpenUpscaleSingle?: (itemId: string) => void;
  onOpenAutotagSingle?: (itemId: string) => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onOpenVideoSplitSingle?: (itemId: string) => void;
  onOpenVideoFpsSingle?: (itemId: string) => void;
  onOpenVideoCaptionSingle?: (itemId: string) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRequestDelete: () => void;
  onToggleInspector: () => void;
}

export function PhotoDetailTopBar({
  item,
  currentIndex,
  totalItems,
  prevItemId,
  nextItemId,
  isInspectorOpen,
  returnView,
  onBack,
  onSelectPhoto,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
  onOpenAutotagSingle,
  onExtractKeyframes,
  onOpenVideoSplitSingle,
  onOpenVideoFpsSingle,
  onOpenVideoCaptionSingle,
  onToggleExclude,
  onRequestDelete,
  onToggleInspector,
}: PhotoDetailTopBarProps) {
  const isVideo = item.media_type === "video";
  const backLabel = returnView === "buckets" ? "Prepare" : "Gallery";
  const backTooltip = returnView === "buckets" ? "Back to Prepare" : "Back to Gallery";
  const prevLabel = isVideo ? "Previous clip" : "Previous photo";
  const nextLabel = isVideo ? "Next clip" : "Next photo";
  const deleteLabel = isVideo ? "Delete clip" : "Delete photo";
  const deleteTooltip = isVideo ? "Remove clip from dataset" : "Remove photo from dataset";
  const inspectorLabel = isVideo ? "Toggle clip details panel" : "Toggle photo details panel";
  const hasAiTools = isVideo
    ? Boolean(
        onExtractKeyframes ||
        onOpenVideoSplitSingle ||
        onOpenVideoFpsSingle ||
        onOpenVideoCaptionSingle,
      )
    : Boolean(onOpenAutoCropSingle || onOpenUpscaleSingle || onOpenAutotagSingle);

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label={backTooltip}
                onClick={onBack}
                className="shrink-0"
              />
            }
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{backLabel}</span>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{backTooltip}</span>
            <Kbd>Esc</Kbd>
          </TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-4" />

        <ModalityIcon modality={isVideo ? "video" : "image"} className="size-3.5 shrink-0" />

        <h1
          className="min-w-0 max-w-44 truncate text-xs font-semibold text-foreground sm:max-w-72"
          title={item.filename}
        >
          {item.filename}
        </h1>

        <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
          <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
            {item.width}×{item.height}
          </Badge>

          {isVideo ? (
            <>
              <Badge
                variant={item.is_trimmed ? "default" : "outline"}
                className={cn(
                  "hidden h-5 gap-1 px-1.5 text-[10px] tabular-nums md:inline-flex",
                  item.is_trimmed && getModalityTheme("video").solidBadgeClass,
                )}
              >
                {item.is_trimmed && <Scissors className="size-2.5" aria-hidden="true" />}
                {formatDurationSec(item.effective_duration_sec ?? item.duration_sec)}
              </Badge>
              {item.fps !== null && item.fps !== undefined && item.fps > 0 && (
                <Badge
                  variant="outline"
                  className="hidden h-5 px-1.5 text-[10px] tabular-nums lg:inline-flex"
                >
                  {formatFps(item.fps)}
                </Badge>
              )}
            </>
          ) : (
            item.crop && (
              <Badge variant="secondary" className="hidden h-5 px-1.5 text-[10px] lg:inline-flex">
                Cropped
              </Badge>
            )
          )}

          {item.status === "excluded" && (
            <Badge
              variant="outline"
              className="h-5 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-600 dark:text-amber-400"
            >
              <EyeOff className="size-2.5" aria-hidden="true" />
              Excluded
            </Badge>
          )}
        </div>
      </div>

      <div
        role="toolbar"
        aria-label={isVideo ? "Clip actions" : "Photo actions"}
        className="flex shrink-0 items-center gap-1.5"
      >
        <ButtonGroup>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label={prevLabel}
                  disabled={!prevItemId}
                  onClick={() => prevItemId && onSelectPhoto(prevItemId)}
                />
              }
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>{prevLabel}</span>
              <Kbd>←</Kbd>
            </TooltipContent>
          </Tooltip>
          <ButtonGroupText className="h-6 bg-background px-2 text-[11px] tabular-nums text-muted-foreground">
            {currentIndex >= 0 ? `${currentIndex + 1} / ${totalItems}` : "—"}
          </ButtonGroupText>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label={nextLabel}
                  disabled={!nextItemId}
                  onClick={() => nextItemId && onSelectPhoto(nextItemId)}
                />
              }
            >
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>{nextLabel}</span>
              <Kbd>→</Kbd>
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>

        {hasAiTools && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" size="xs" />}>
              <Sparkles className="size-3" aria-hidden="true" />
              <span className="hidden sm:inline">AI Tools</span>
              <span className="sm:hidden">AI</span>
              <ChevronDown className="size-3 opacity-80" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="w-56">
              {isVideo ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">AI Tools (Clip)</DropdownMenuLabel>
                  {onExtractKeyframes && (
                    <DropdownMenuItem onClick={() => onExtractKeyframes(item)}>
                      <Images className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">Extract Keyframes...</div>
                        <div className="text-[11px] text-muted-foreground">
                          Pull representative frames as images
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                  {onOpenVideoSplitSingle && (
                    <DropdownMenuItem onClick={() => onOpenVideoSplitSingle(item.id)}>
                      <Scissors className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">1. Scene Split</div>
                        <div className="text-[11px] text-muted-foreground">
                          Detect cuts and split into short clips
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                  {onOpenVideoFpsSingle && (
                    <DropdownMenuItem onClick={() => onOpenVideoFpsSingle(item.id)}>
                      <Gauge className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">2. Resample FPS</div>
                        <div className="text-[11px] text-muted-foreground">
                          Normalize frame rate for training
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                  {onOpenVideoCaptionSingle && (
                    <DropdownMenuItem onClick={() => onOpenVideoCaptionSingle(item.id)}>
                      <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">3. Video Caption</div>
                        <div className="text-[11px] text-muted-foreground">
                          Generate a motion-aware clip caption
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              ) : (
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">AI Tools (Photo)</DropdownMenuLabel>
                  {onOpenAutoCropSingle && (
                    <DropdownMenuItem onClick={() => onOpenAutoCropSingle(item.id)}>
                      <Crop className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">1. Smart Auto-Crop</div>
                        <div className="text-[11px] text-muted-foreground">
                          Frame subject before captioning
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                  {onOpenUpscaleSingle && (
                    <DropdownMenuItem onClick={() => onOpenUpscaleSingle(item.id)}>
                      <Maximize2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">2. Upscale &amp; Compare</div>
                        <div className="text-[11px] text-muted-foreground">
                          Preview &amp; compare models before saving
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                  {onOpenAutotagSingle && (
                    <DropdownMenuItem onClick={() => onOpenAutotagSingle(item.id)}>
                      <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">3. VLM Auto-Tag</div>
                        <div className="text-[11px] text-muted-foreground">
                          Caption the final cropped frame
                        </div>
                      </div>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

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
                <Eye className="size-3" aria-hidden="true" />
                <span className="hidden sm:inline">Include</span>
              </>
            ) : (
              <>
                <EyeOff className="size-3" aria-hidden="true" />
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
                aria-label={deleteLabel}
                className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                onClick={onRequestDelete}
              />
            }
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{deleteTooltip}</span>
            <Kbd>Del</Kbd>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={isInspectorOpen ? "secondary" : "ghost"}
                aria-pressed={isInspectorOpen}
                aria-label={inspectorLabel}
                onClick={onToggleInspector}
              />
            }
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{isInspectorOpen ? "Hide details panel" : "Show details panel"}</span>
            <Kbd>Ctrl+B</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
