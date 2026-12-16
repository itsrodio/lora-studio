import { Crosshair, RectangleHorizontal, RectangleVertical, Scan } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ASPECT_FAMILIES,
  type AspectFamily,
  type CropOrientation,
  formatAspectLabel,
} from "@/lib/crop";

interface PhotoCropStripProps {
  activeAspectFamilyId: string;
  cropOrientation: CropOrientation;
  cropScale: number;
  onSelectAspectFamily: (family: AspectFamily) => void;
  onChangeOrientation: (orientation: CropOrientation) => void;
  onCenterCrop: () => void;
  onFullCrop: () => void;
  onCropScaleChange: (scale: number) => void;
}

export function PhotoCropStrip({
  activeAspectFamilyId,
  cropOrientation,
  cropScale,
  onSelectAspectFamily,
  onChangeOrientation,
  onCenterCrop,
  onFullCrop,
  onCropScaleChange,
}: PhotoCropStripProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/50 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          className="flex-wrap"
          value={[activeAspectFamilyId]}
          onValueChange={(values) => {
            const selectedId = values[0] as string | undefined;
            if (!selectedId) return;
            const family = ASPECT_FAMILIES.find((f) => f.id === selectedId);
            if (family) onSelectAspectFamily(family);
          }}
        >
          {ASPECT_FAMILIES.map((family) => (
            <ToggleGroupItem
              key={family.id}
              value={family.id}
              className="px-2.5 text-[11px] tabular-nums"
            >
              {formatAspectLabel(family, cropOrientation)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[cropOrientation]}
          onValueChange={(values) => {
            const next = values[0] as CropOrientation | undefined;
            if (next) onChangeOrientation(next);
          }}
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <ToggleGroupItem
                  value="portrait"
                  aria-label="Portrait orientation"
                  className="px-2"
                />
              }
            >
              <RectangleVertical className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>Portrait (vertical)</span>
              <Kbd>X</Kbd>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <ToggleGroupItem
                  value="landscape"
                  aria-label="Landscape orientation"
                  className="px-2"
                />
              }
            >
              <RectangleHorizontal className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>Landscape (horizontal)</span>
              <Kbd>X</Kbd>
            </TooltipContent>
          </Tooltip>
        </ToggleGroup>

        <ButtonGroup>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label="Center crop frame"
                  onClick={onCenterCrop}
                />
              }
            >
              <Crosshair className="size-3" />
            </TooltipTrigger>
            <TooltipContent>Center crop frame</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label="Maximize crop frame"
                  onClick={onFullCrop}
                />
              }
            >
              <Scan className="size-3" />
            </TooltipTrigger>
            <TooltipContent>Fit maximum frame (100%)</TooltipContent>
          </Tooltip>
        </ButtonGroup>
      </div>

      <div className="flex items-center gap-2">
        <Label
          htmlFor="detail-crop-scale"
          className="text-[11px] tabular-nums text-muted-foreground"
        >
          Scale {Math.round(cropScale * 100)}%
        </Label>
        <Slider
          id="detail-crop-scale"
          min={0.2}
          max={1}
          step={0.01}
          value={[cropScale]}
          onValueChange={(vals) => {
            const next = Array.isArray(vals) ? vals[0] : vals;
            if (typeof next === "number") onCropScaleChange(next);
          }}
          className="w-28"
        />
      </div>
    </div>
  );
}
