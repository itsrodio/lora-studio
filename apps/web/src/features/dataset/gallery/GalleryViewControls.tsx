import { SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  GALLERY_TILE_SIZE_BOUNDS,
  type GalleryAspectMode,
  type GalleryDisplayMode,
} from "./galleryTypes";

interface GalleryViewControlsProps {
  modality: "image" | "video";
  tileSize: number;
  onTileSizeChange: (size: number) => void;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (mode: GalleryDisplayMode) => void;
  aspectMode: GalleryAspectMode;
  onAspectModeChange: (mode: GalleryAspectMode) => void;
}

export function GalleryViewControls({
  modality,
  tileSize,
  onTileSizeChange,
  displayMode,
  onDisplayModeChange,
  aspectMode,
  onAspectModeChange,
}: GalleryViewControlsProps) {
  const bounds = GALLERY_TILE_SIZE_BOUNDS[modality];

  const handleSliderChange = (value: number | readonly number[]) => {
    const next = Array.isArray(value) ? value[0] : value;
    if (typeof next === "number" && Number.isFinite(next)) {
      onTileSizeChange(Math.max(bounds.min, Math.min(bounds.max, Math.round(next))));
    }
  };

  const adjustSize = (delta: number) => {
    onTileSizeChange(Math.max(bounds.min, Math.min(bounds.max, tileSize + delta)));
  };

  return (
    <div className="flex items-center gap-1.5">
      {/* Inline compact zoom slider on wider viewports */}
      <div className="hidden items-center gap-1 @[840px]:flex">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Smaller thumbnails"
          disabled={tileSize <= bounds.min}
          onClick={() => adjustSize(-bounds.step)}
          className="size-6 text-muted-foreground hover:text-foreground"
        >
          <ZoomOut className="size-3" />
        </Button>
        <Slider
          aria-label="Thumbnail size"
          min={bounds.min}
          max={bounds.max}
          step={bounds.step}
          value={[tileSize]}
          onValueChange={handleSliderChange}
          className="w-16 @[1040px]:w-20"
        />
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Larger thumbnails"
          disabled={tileSize >= bounds.max}
          onClick={() => adjustSize(bounds.step)}
          className="size-6 text-muted-foreground hover:text-foreground"
        >
          <ZoomIn className="size-3" />
        </Button>
      </div>

      {/* View options popover */}
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label="Gallery view options"
              className="h-7 gap-1 px-2 text-[11px]"
            />
          }
        >
          <SlidersHorizontal className="size-3 opacity-75" />
          <span className="hidden @[620px]:inline">View</span>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-60 space-y-3 p-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">Labels</div>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[displayMode]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === "media" || next === "filename" || next === "caption") {
                  onDisplayModeChange(next);
                }
              }}
              className="w-full"
            >
              <ToggleGroupItem value="media" className="h-7 flex-1 text-[11px]">
                Media
              </ToggleGroupItem>
              <ToggleGroupItem value="filename" className="h-7 flex-1 text-[11px]">
                Name
              </ToggleGroupItem>
              <ToggleGroupItem value="caption" className="h-7 flex-1 text-[11px]">
                Caption
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          {modality === "image" && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted-foreground">Thumbnail Fit</div>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                value={[aspectMode]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "square" || next === "fit") {
                    onAspectModeChange(next);
                  }
                }}
                className="w-full"
              >
                <ToggleGroupItem value="square" className="h-7 flex-1 text-[11px]">
                  Square (cover)
                </ToggleGroupItem>
                <ToggleGroupItem value="fit" className="h-7 flex-1 text-[11px]">
                  Original (fit)
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-muted-foreground">Thumbnail Size</span>
              <span className="tabular-nums text-muted-foreground">{tileSize}px</span>
            </div>
            <div className="flex items-center gap-2">
              <ZoomOut className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Slider
                aria-label="Thumbnail size"
                min={bounds.min}
                max={bounds.max}
                step={bounds.step}
                value={[tileSize]}
                onValueChange={handleSliderChange}
              />
              <ZoomIn className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
