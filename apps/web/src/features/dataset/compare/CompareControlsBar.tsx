import { Columns2, Search, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CompareViewMode } from "@/features/dataset/compare/ImageCompareCanvas";
import type { LoupeMagnification } from "@/features/dataset/compare/ImageCompareLoupe";

interface CompareControlsBarProps {
  viewMode: CompareViewMode;
  onViewModeChange: (mode: CompareViewMode) => void;
  loupeEnabled: boolean;
  onToggleLoupe: () => void;
  loupeZoom: LoupeMagnification;
  onLoupeZoomChange: (zoom: LoupeMagnification) => void;
  zoom: number;
  onAdjustZoom: (delta: number) => void;
  onZoomInStep: () => void;
  onResetZoom: () => void;
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
}

const LOUPE_LEVELS: readonly LoupeMagnification[] = [2, 4, 6];

/**
 * Shared controls strip for switching Slider / Side-by-Side mode, Loupe zoom, and stage zoom.
 */
export function CompareControlsBar({
  viewMode,
  onViewModeChange,
  loupeEnabled,
  onToggleLoupe,
  loupeZoom,
  onLoupeZoomChange,
  zoom,
  onAdjustZoom,
  onZoomInStep,
  onResetZoom,
  leftSlot,
  rightSlot,
}: CompareControlsBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/85 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {leftSlot}
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[viewMode]}
          onValueChange={(vals) => {
            const next = vals[0] as CompareViewMode | undefined;
            if (next) onViewModeChange(next);
          }}
        >
          <ToggleGroupItem value="slider" className="text-[11px]">
            <SlidersHorizontal className="size-3" />
            Slider
          </ToggleGroupItem>
          <ToggleGroupItem value="side-by-side" className="text-[11px]">
            <Columns2 className="size-3" />
            Side by Side
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={loupeEnabled ? "secondary" : "outline"}
            aria-pressed={loupeEnabled}
            onClick={onToggleLoupe}
            className="text-[11px]"
          >
            <Search className="size-3" />
            Loupe
          </Button>
          {loupeEnabled && (
            <ButtonGroup>
              {LOUPE_LEVELS.map((level) => (
                <Button
                  key={level}
                  type="button"
                  size="xs"
                  variant={loupeZoom === level ? "secondary" : "outline"}
                  onClick={() => onLoupeZoomChange(level)}
                  className="px-1.5 text-[11px] tabular-nums"
                >
                  {level}×
                </Button>
              ))}
            </ButtonGroup>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {rightSlot}
        <ButtonGroup>
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            aria-label="Zoom out"
            onClick={() => onAdjustZoom(-0.25)}
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <ButtonGroupText className="h-6 bg-background px-2 text-[11px] tabular-nums text-muted-foreground">
            {Math.round(zoom * 100)}%
          </ButtonGroupText>
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            aria-label="Zoom in"
            onClick={onZoomInStep}
          >
            <ZoomIn className="size-3.5" />
          </Button>
        </ButtonGroup>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={onResetZoom}
          className="text-[11px]"
        >
          Fit
        </Button>
      </div>
    </div>
  );
}
