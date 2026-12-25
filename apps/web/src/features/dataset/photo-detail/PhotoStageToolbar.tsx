import {
  Columns2,
  Crop,
  FlipHorizontal,
  FlipVertical,
  GalleryHorizontalEnd,
  Maximize2,
  MoreHorizontal,
  RotateCcw,
  RotateCw,
  Sparkles,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ImageTransformRequest, UpscalePreviewSessionStatus } from "@/lib/api";

interface PhotoStageToolbarProps {
  toolMode: "view" | "crop" | "compare";
  hasCrop: boolean;
  hasOriginalBackup: boolean;
  showCropOverlay: boolean;
  showFilmstrip: boolean;
  hasMultipleItems: boolean;
  zoom: number;
  transforming: boolean;
  activePreview?: UpscalePreviewSessionStatus | null;
  onOpenUpscale?: () => void;
  onToolModeChange: (mode: "view" | "crop" | "compare") => void;
  onRunTransform: (req: ImageTransformRequest) => Promise<void>;
  onToggleCropOverlay: () => void;
  onAdjustZoom: (delta: number) => void;
  onZoomInStep: () => void;
  onResetZoom: () => void;
  onToggleFilmstrip: () => void;
}

export function PhotoStageToolbar({
  toolMode,
  hasCrop,
  hasOriginalBackup,
  showCropOverlay,
  showFilmstrip,
  hasMultipleItems,
  zoom,
  transforming,
  activePreview,
  onOpenUpscale,
  onToolModeChange,
  onRunTransform,
  onToggleCropOverlay,
  onAdjustZoom,
  onZoomInStep,
  onResetZoom,
  onToggleFilmstrip,
}: PhotoStageToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/70 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[toolMode]}
          onValueChange={(vals) => {
            const next = vals[0] as "view" | "crop" | "compare" | undefined;
            if (next) onToolModeChange(next);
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
          {hasOriginalBackup && (
            <ToggleGroupItem value="compare" className="text-xs">
              <Columns2 className="size-3" />
              Compare
            </ToggleGroupItem>
          )}
        </ToggleGroup>

        <Separator orientation="vertical" className="hidden h-4 sm:block" />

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
                  onClick={() => void onRunTransform({ operation: "rotate_ccw" })}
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
                  onClick={() => void onRunTransform({ operation: "rotate_cw" })}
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
                  onClick={() => void onRunTransform({ operation: "flip_horizontal" })}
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
                aria-label="More transform actions"
                disabled={transforming}
              />
            }
          >
            <MoreHorizontal className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {hasOriginalBackup && (
              <>
                <DropdownMenuItem
                  onClick={() => void onRunTransform({ operation: "revert_original" })}
                >
                  <Undo2 className="size-3.5" />
                  Revert to Original Image
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onClick={() => void onRunTransform({ operation: "flip_vertical" })}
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

        {hasOriginalBackup && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={transforming}
                  onClick={() => void onRunTransform({ operation: "revert_original" })}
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

        {onOpenUpscale &&
          (() => {
            const candidates = activePreview?.candidates ?? [];
            const isPreviewRunning = activePreview?.status === "running";
            const readyCount = candidates.filter((c) => c.status === "completed").length;
            const totalCount = candidates.length;
            const doneCount = candidates.filter(
              (c) => c.status === "completed" || c.status === "failed" || c.status === "cancelled",
            ).length;

            return (
              <>
                <Separator orientation="vertical" className="hidden h-4 sm:block" />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="xs"
                        variant={isPreviewRunning || readyCount > 0 ? "secondary" : "outline"}
                        onClick={onOpenUpscale}
                        className={`text-[11px] ${
                          isPreviewRunning
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : readyCount > 0
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : ""
                        }`}
                      />
                    }
                  >
                    {isPreviewRunning ? (
                      <>
                        <Spinner className="size-3" />
                        <span>
                          Upscaling ({doneCount}/{totalCount})…
                        </span>
                      </>
                    ) : readyCount > 0 ? (
                      <>
                        <Sparkles className="size-3" />
                        <span>
                          {readyCount} {readyCount === 1 ? "preview" : "previews"} ready
                        </span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="size-3" />
                        <span>Upscale &amp; Compare</span>
                      </>
                    )}
                  </TooltipTrigger>
                  <TooltipContent>
                    {isPreviewRunning
                      ? "Open live upscale preview progress"
                      : readyCount > 0
                        ? "Review generated upscale previews & save"
                        : "Preview & compare multiple upscalers before saving"}
                  </TooltipContent>
                </Tooltip>
              </>
            );
          })()}

        {transforming && <Spinner className="size-3.5 text-primary" />}
      </div>

      <div className="flex items-center gap-1.5">
        {toolMode === "view" && (
          <>
            {hasCrop && (
              <Button
                type="button"
                size="xs"
                variant={showCropOverlay ? "secondary" : "ghost"}
                onClick={onToggleCropOverlay}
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
                      onClick={() => onAdjustZoom(-0.25)}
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
                      onClick={onZoomInStep}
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
                    onClick={onResetZoom}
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
              <GalleryHorizontalEnd className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>{showFilmstrip ? "Hide filmstrip" : "Show filmstrip"}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
