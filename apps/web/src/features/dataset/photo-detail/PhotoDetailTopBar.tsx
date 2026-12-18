import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  Maximize2,
  PanelRight,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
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
import type { DatasetViewMode } from "@/lib/router";

interface PhotoDetailTopBarProps {
  datasetName: string;
  item: DatasetItem;
  currentIndex: number;
  totalItems: number;
  prevItemId: string | null;
  nextItemId: string | null;
  isInspectorOpen: boolean;
  returnView: DatasetViewMode;
  onBack: () => void;
  onBackToGallery: () => void;
  onCloseDataset: () => void;
  onSelectPhoto: (itemId: string) => void;
  onOpenAutoCropSingle?: (itemId: string) => void;
  onOpenUpscaleSingle?: (itemId: string) => void;
  onOpenAutotagSingle: (itemId: string) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRequestDelete: () => void;
  onToggleInspector: () => void;
}

export function PhotoDetailTopBar({
  datasetName,
  item,
  currentIndex,
  totalItems,
  prevItemId,
  nextItemId,
  isInspectorOpen,
  returnView,
  onBack,
  onBackToGallery,
  onCloseDataset,
  onSelectPhoto,
  onOpenAutoCropSingle,
  onOpenUpscaleSingle,
  onOpenAutotagSingle,
  onToggleExclude,
  onRequestDelete,
  onToggleInspector,
}: PhotoDetailTopBarProps) {
  const backLabel = returnView === "buckets" ? "Health" : "Gallery";
  const backTooltip = returnView === "buckets" ? "Back to Health" : "Back to Gallery";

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
            <ArrowLeft className="size-3.5" />
            <span className="hidden sm:inline">{backLabel}</span>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{backTooltip}</span>
            <Kbd>Esc</Kbd>
          </TooltipContent>
        </Tooltip>
        <Separator orientation="vertical" className="h-4" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap text-xs">
            <BreadcrumbItem className="hidden shrink-0 md:inline-flex">
              <BreadcrumbLink
                render={<button type="button" onClick={onCloseDataset} />}
                className="cursor-pointer"
              >
                Datasets
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden md:inline-flex" />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbLink
                render={<button type="button" onClick={onBackToGallery} />}
                className="max-w-32 cursor-pointer truncate sm:max-w-44"
              >
                {datasetName}
              </BreadcrumbLink>
            </BreadcrumbItem>
            {returnView === "buckets" && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem className="shrink-0">
                  <BreadcrumbLink
                    render={<button type="button" onClick={onBack} />}
                    className="cursor-pointer"
                  >
                    Health
                  </BreadcrumbLink>
                </BreadcrumbItem>
              </>
            )}
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage
                className="max-w-48 truncate font-medium sm:max-w-72"
                title={item.filename}
              >
                {item.filename}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <ButtonGroup>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label="Previous photo"
                  disabled={!prevItemId}
                  onClick={() => prevItemId && onSelectPhoto(prevItemId)}
                />
              }
            >
              <ChevronLeft className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>Previous photo</span>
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
                  aria-label="Next photo"
                  disabled={!nextItemId}
                  onClick={() => nextItemId && onSelectPhoto(nextItemId)}
                />
              }
            >
              <ChevronRight className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>Next photo</span>
              <Kbd>→</Kbd>
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>

        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" size="xs" />}>
            <Sparkles className="size-3" />
            <span className="hidden sm:inline">AI Tools</span>
            <span className="sm:hidden">AI</span>
            <ChevronDown className="size-3 opacity-80" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px]">AI Tools (Photo)</DropdownMenuLabel>
              {onOpenAutoCropSingle && (
                <DropdownMenuItem onClick={() => onOpenAutoCropSingle(item.id)}>
                  <Crop className="size-3.5 text-muted-foreground" />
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
                  <Maximize2 className="size-3.5 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">2. Upscale &amp; Compare</div>
                    <div className="text-[11px] text-muted-foreground">
                      Preview &amp; compare models before saving
                    </div>
                  </div>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onOpenAutotagSingle(item.id)}>
                <Sparkles className="size-3.5 text-primary" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">3. VLM Auto-Tag</div>
                  <div className="text-[11px] text-muted-foreground">
                    Caption the final cropped frame
                  </div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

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
                <Eye className="size-3" />
                <span className="hidden sm:inline">Include</span>
              </>
            ) : (
              <>
                <EyeOff className="size-3" />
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
                aria-label="Delete photo"
                className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                onClick={onRequestDelete}
              />
            }
          >
            <Trash2 className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>Remove photo from dataset</span>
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
                aria-label="Toggle photo details panel"
                onClick={onToggleInspector}
              />
            }
          >
            <PanelRight className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>
            {isInspectorOpen ? "Hide details panel" : "Show details panel"}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
