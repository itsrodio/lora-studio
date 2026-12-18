import { AlertTriangle, Crop, Eye, Maximize2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import type { BucketDistributionResponse, DatasetItem } from "@/lib/api";

interface BucketActionableListsProps {
  lowResItems: DatasetItem[];
  blurryItems: DatasetItem[];
  riskyItems: BucketDistributionResponse["assignments"];
  itemsById: Map<string, DatasetItem>;
  onOpenPhotoView: (item: DatasetItem) => void;
  onOpenPhotoCrop: (item: DatasetItem) => void;
  onUpscalePhoto: (itemId: string) => void;
  onOpenUpscaleLowRes: () => void;
  onFilterGallery: (qualityFilter: string) => void;
}

export function BucketActionableLists({
  lowResItems,
  blurryItems,
  riskyItems,
  itemsById,
  onOpenPhotoView,
  onOpenPhotoCrop,
  onUpscalePhoto,
  onOpenUpscaleLowRes,
  onFilterGallery,
}: BucketActionableListsProps) {
  return (
    <>
      {(lowResItems.length > 0 || blurryItems.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {lowResItems.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="text-sm">
                  Low-Resolution Images ({lowResItems.length})
                </CardTitle>
                <Button type="button" size="xs" onClick={onOpenUpscaleLowRes}>
                  <Maximize2 className="size-3" />
                  Upscale All
                </Button>
              </CardHeader>
              <CardContent>
                <ItemGroup className="gap-0">
                  {lowResItems.slice(0, 8).map((item, idx) => (
                    <div key={item.id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0 px-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs">{item.filename}</ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            {item.effective_width}×{item.effective_height}px
                          </ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onUpscalePhoto(item.id)}
                          >
                            <Maximize2 className="size-3" />
                            Upscale
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => onOpenPhotoView(item)}
                          >
                            <Eye className="size-3" />
                            Inspect
                          </Button>
                        </ItemActions>
                      </Item>
                    </div>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}

          {blurryItems.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="text-sm">
                  Soft / Potentially Blurry ({blurryItems.length})
                </CardTitle>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => onFilterGallery("blurry")}
                >
                  View in Gallery
                </Button>
              </CardHeader>
              <CardContent>
                <ItemGroup className="gap-0">
                  {blurryItems.slice(0, 8).map((item, idx) => (
                    <div key={item.id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0 px-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs">{item.filename}</ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            Sharpness {Math.round(item.blur_score ?? 0)} · {item.width}×
                            {item.height}
                          </ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Badge variant="outline" className="h-5 text-[10px] text-rose-500">
                            Soft
                          </Badge>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onOpenPhotoView(item)}
                          >
                            <Eye className="size-3" />
                            Inspect
                          </Button>
                        </ItemActions>
                      </Item>
                    </div>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {riskyItems.length > 0 && (
        <Alert className="border-amber-500/30 bg-amber-500/5">
          <AlertTriangle className="text-amber-500 dark:text-amber-400" />
          <AlertTitle className="text-amber-600 dark:text-amber-400">
            Images with Significant Automatic Cropping
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-3 text-xs">
            <p>
              Use Smart Auto-Crop or open any photo in Crop mode to frame subjects before training
              so important details aren&apos;t cut off by aspect-ratio bucketing.
            </p>
            <Card size="sm" className="gap-0 py-0">
              <ItemGroup className="gap-0">
                {riskyItems.slice(0, 15).map((entry, idx) => {
                  const item = itemsById.get(entry.item_id);
                  return (
                    <div key={entry.item_id}>
                      {idx > 0 && <ItemSeparator className="my-0" />}
                      <Item size="xs" className="rounded-none border-0">
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full truncate text-xs text-foreground">
                            {entry.filename}
                          </ItemTitle>
                          <ItemDescription className="text-[11px] tabular-nums">
                            Bucket {entry.bucket_label} · {entry.crop_loss_pct}% area cropped
                          </ItemDescription>
                        </ItemContent>
                        {item && (
                          <ItemActions>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => onOpenPhotoCrop(item)}
                            >
                              <Crop className="size-3" />
                              Crop in Editor
                            </Button>
                          </ItemActions>
                        )}
                      </Item>
                    </div>
                  );
                })}
              </ItemGroup>
            </Card>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
