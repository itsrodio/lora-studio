import { cn } from "cn";
import { GalleryHorizontalEnd, Images, Repeat, Scissors, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetItem } from "@/lib/api";
import { formatDurationSec } from "@/lib/format";
import { getModalityTheme } from "@/lib/modality-theme";

interface VideoStageToolbarProps {
  item: DatasetItem;
  loopTrim: boolean;
  hasDuration: boolean;
  showFilmstrip: boolean;
  hasMultipleItems: boolean;
  reverting: boolean;
  onToggleLoopTrim: () => void;
  onExtractKeyframes?: (item: DatasetItem) => void;
  onRevertOriginal: () => void;
  onToggleFilmstrip: () => void;
}

export function VideoStageToolbar({
  item,
  loopTrim,
  hasDuration,
  showFilmstrip,
  hasMultipleItems,
  reverting,
  onToggleLoopTrim,
  onExtractKeyframes,
  onRevertOriginal,
  onToggleFilmstrip,
}: VideoStageToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/70 px-3 py-1.5">
      <div
        role="toolbar"
        aria-label="Clip stage controls"
        className="flex flex-wrap items-center gap-1.5"
      >
        {onExtractKeyframes && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onExtractKeyframes(item)}
            className="text-[11px]"
          >
            <Images className="size-3" aria-hidden="true" />
            Extract Keyframes
          </Button>
        )}

        <Button
          type="button"
          size="xs"
          variant={loopTrim ? "secondary" : "ghost"}
          aria-pressed={loopTrim}
          disabled={!hasDuration}
          onClick={onToggleLoopTrim}
          className="text-[11px]"
        >
          <Repeat className="size-3" aria-hidden="true" />
          Loop Trim
        </Button>

        {item.has_original_backup && (
          <>
            <Separator orientation="vertical" className="hidden h-4 sm:block" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={reverting}
                    onClick={onRevertOriginal}
                    className="text-[11px] text-muted-foreground"
                  />
                }
              >
                {reverting ? (
                  <Spinner className="size-3" />
                ) : (
                  <Undo2 className="size-3" aria-hidden="true" />
                )}
                Revert
              </TooltipTrigger>
              <TooltipContent>Restore unmodified original clip</TooltipContent>
            </Tooltip>
          </>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {item.is_trimmed && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium tabular-nums",
              getModalityTheme("video").solidBadgeClass,
            )}
          >
            <Scissors className="size-2.5" aria-hidden="true" />
            Trim {formatDurationSec(item.trim_start_sec ?? 0)}–
            {formatDurationSec(item.trim_end_sec ?? item.duration_sec)}
          </span>
        )}

        {hasMultipleItems && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={showFilmstrip ? "secondary" : "ghost"}
                  aria-pressed={showFilmstrip}
                  aria-label={showFilmstrip ? "Hide filmstrip" : "Show filmstrip"}
                  onClick={onToggleFilmstrip}
                />
              }
            >
              <GalleryHorizontalEnd className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>{showFilmstrip ? "Hide filmstrip" : "Show filmstrip"}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
