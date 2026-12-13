import { RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type CropBox, type DatasetItem, resolveApiUrl } from "@/lib/api";

interface CropperModalProps {
  item: DatasetItem | null;
  onClose: () => void;
  onSave: (itemId: string, crop: CropBox | null) => Promise<void>;
}

const ASPECT_PRESETS: Array<{ label: string; ratio: number }> = [
  { label: "1:1", ratio: 1 },
  { label: "4:5", ratio: 4 / 5 },
  { label: "3:4", ratio: 3 / 4 },
  { label: "4:3", ratio: 4 / 3 },
  { label: "2:3", ratio: 2 / 3 },
  { label: "3:2", ratio: 3 / 2 },
  { label: "9:16", ratio: 9 / 16 },
  { label: "16:9", ratio: 16 / 9 },
];

function buildCenteredCrop(
  imgWidth: number,
  imgHeight: number,
  targetRatio: number,
  scale: number,
  label: string,
): CropBox {
  const imgRatio = imgWidth / Math.max(imgHeight, 1);
  let w: number;
  let h: number;
  if (imgRatio > targetRatio) {
    h = scale;
    w = (h * targetRatio) / imgRatio;
  } else {
    w = scale;
    h = (w * imgRatio) / targetRatio;
  }
  w = Math.min(1, Math.max(0.1, w));
  h = Math.min(1, Math.max(0.1, h));
  return {
    x: Number(((1 - w) / 2).toFixed(4)),
    y: Number(((1 - h) / 2).toFixed(4)),
    width: Number(w.toFixed(4)),
    height: Number(h.toFixed(4)),
    aspect_label: label,
  };
}

export function CropperModal({ item, onClose, onSave }: CropperModalProps) {
  const [crop, setCrop] = useState<CropBox>(() =>
    item
      ? (item.crop ?? buildCenteredCrop(item.width, item.height, 1, 1, "1:1"))
      : { x: 0, y: 0, width: 1, height: 1, aspect_label: "1:1" },
  );
  const [scale, setScale] = useState(() =>
    item?.crop ? Math.max(item.crop.width, item.crop.height) : 1,
  );
  const [saving, setSaving] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  if (!item) return null;

  const applyPreset = (label: string, ratio: number, nextScale = scale) => {
    setCrop(buildCenteredCrop(item.width, item.height, ratio, nextScale, label));
  };

  const handleScaleChange = (nextScale: number) => {
    setScale(nextScale);
    const preset = ASPECT_PRESETS.find((p) => p.label === crop.aspect_label) ?? ASPECT_PRESETS[0];
    applyPreset(preset.label, preset.ratio, nextScale);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: crop.x,
      origY: crop.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragRef.current.startX) / Math.max(rect.width, 1);
    const dy = (e.clientY - dragRef.current.startY) / Math.max(rect.height, 1);
    const nx = Math.max(0, Math.min(1 - crop.width, dragRef.current.origX + dx));
    const ny = Math.max(0, Math.min(1 - crop.height, dragRef.current.origY + dy));
    setCrop((prev) => ({
      ...prev,
      x: Number(nx.toFixed(4)),
      y: Number(ny.toFixed(4)),
    }));
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(item.id, crop);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(item.id, null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const cropPxW = Math.round(item.width * crop.width);
  const cropPxH = Math.round(item.height * crop.height);

  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Crop Frame · {item.filename}</DialogTitle>
          <DialogDescription>
            Original {item.width}×{item.height} → Crop {cropPxW}×{cropPxH}px (
            {crop.aspect_label ?? "Custom"})
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Aspect Ratio Presets */}
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={1}
            className="flex-wrap"
            value={crop.aspect_label ? [crop.aspect_label] : []}
            onValueChange={(values) => {
              const selectedLabel = values[0] as string | undefined;
              if (!selectedLabel) return;
              const preset = ASPECT_PRESETS.find((p) => p.label === selectedLabel);
              if (preset) applyPreset(preset.label, preset.ratio);
            }}
          >
            {ASPECT_PRESETS.map((preset) => (
              <ToggleGroupItem key={preset.label} value={preset.label} className="text-xs">
                {preset.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          {/* Interactive Stage */}
          <div className="flex justify-center rounded-lg border border-border bg-black/60 p-3">
            <div ref={stageRef} className="relative inline-block max-h-[52vh] select-none">
              <img
                src={resolveApiUrl(item.image_url)}
                alt={item.filename}
                draggable={false}
                className="block max-h-[50vh] max-w-full object-contain opacity-45"
              />

              {/* Highlighted draggable crop window */}
              <div
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
                className="absolute cursor-grab overflow-hidden border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] active:cursor-grabbing"
              >
                <div className="pointer-events-none grid size-full grid-cols-3 grid-rows-3">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/20" />
                  ))}
                </div>
                <Badge className="pointer-events-none absolute right-1 bottom-1 h-4.5 bg-black/75 px-1.5 text-[10px] text-emerald-300">
                  {cropPxW}×{cropPxH}
                </Badge>
              </div>
            </div>
          </div>

          {/* Scale slider */}
          <div className="flex items-center gap-3">
            <Label htmlFor="crop-scale" className="shrink-0 text-xs text-muted-foreground">
              Frame Scale ({Math.round(scale * 100)}%)
            </Label>
            <Slider
              id="crop-scale"
              min={0.35}
              max={1}
              step={0.01}
              value={[scale]}
              onValueChange={(vals) => {
                const next = Array.isArray(vals) ? vals[0] : vals;
                if (typeof next === "number") handleScaleChange(next);
              }}
              className="flex-1"
            />
          </div>
        </div>

        <DialogFooter className="sm:justify-between">
          <Button type="button" variant="outline" size="sm" onClick={handleReset} disabled={saving}>
            <RotateCcw className="size-3.5" />
            Clear Crop
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Apply Crop Frame"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
