import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Download,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Grid2X2,
  PanelLeft,
  PanelRight,
  Upload,
} from "lucide-react";
import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetAnalyticsResponse, DatasetItem, DatasetSummary } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";
import { buildDatasetPipeline } from "./datasetPipeline";
import { DatasetPipelineStrip } from "./DatasetPipelineStrip";

interface DatasetToolbarProps {
  activeDataset: DatasetSummary | null;
  analytics: DatasetAnalyticsResponse | null;
  allItems: DatasetItem[];
  importing: boolean;
  viewMode: DatasetViewMode;
  isSidebarActive: boolean;
  isDesktopSidebarOpen: boolean;
  isInspectorActive: boolean;
  onToggleSidebar: () => void;
  onBack: () => void;
  backLabel: string;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onOpenExport: () => void;
  onOpenAutoCrop: () => void;
  onOpenUpscale: () => void;
  onOpenAutotag: () => void;
  onOpenDuplicates: () => void;
  onFilterGallery: (filter: string) => void;
  onRescanQuality: () => void;
  onTrainDataset: (datasetId: string) => void;
  onViewModeChange: (view: DatasetViewMode) => void;
  onToggleInspector: () => void;
}

export function DatasetToolbar({
  activeDataset,
  analytics,
  allItems,
  importing,
  viewMode,
  isSidebarActive,
  isDesktopSidebarOpen,
  isInspectorActive,
  onToggleSidebar,
  onBack,
  backLabel,
  onPickFiles,
  onPickFolder,
  onOpenExport,
  onOpenAutoCrop,
  onOpenUpscale,
  onOpenAutotag,
  onOpenDuplicates,
  onFilterGallery,
  onRescanQuality,
  onTrainDataset,
  onViewModeChange,
  onToggleInspector,
}: DatasetToolbarProps) {
  const warningCount = analytics?.warnings.filter((w) => w.severity !== "info").length ?? 0;
  const pipeline = useMemo(
    () => buildDatasetPipeline({ activeDataset, analytics, allItems }),
    [activeDataset, analytics, allItems],
  );

  return (
    <div className="@container flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 @[640px]:gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={isSidebarActive ? "secondary" : "ghost"}
                aria-label="Toggle datasets sidebar"
                onClick={onToggleSidebar}
              />
            }
          >
            <PanelLeft className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            <span>{isDesktopSidebarOpen ? "Hide sidebar" : "Show sidebar"}</span>
            <Kbd>Ctrl+B</Kbd>
          </TooltipContent>
        </Tooltip>

        {activeDataset ? (
          <>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={backLabel}
                    onClick={onBack}
                  />
                }
              >
                <ArrowLeft className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent>{backLabel}</TooltipContent>
            </Tooltip>

            <Separator orientation="vertical" className="h-4" />

            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button type="button" size="sm" variant="outline" disabled={importing} />}
              >
                {importing ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
                <span className="hidden @[520px]:inline">
                  {importing ? "Importing..." : "Import"}
                </span>
                <ChevronDown className="size-3.5 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={onPickFiles}>
                  <FileArchive className="size-4 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">Files &amp; Archives</div>
                    <div className="text-[11px] text-muted-foreground">
                      Photos, .zip, .tar.gz, .txt
                    </div>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onPickFolder}>
                  <FolderOpen className="size-4 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">Folder</div>
                    <div className="text-[11px] text-muted-foreground">
                      All images &amp; subfolders
                    </div>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Export dataset"
              title="Export dataset"
              disabled={activeDataset.item_count === 0}
              onClick={onOpenExport}
            >
              <Download className="size-3.5" />
              <span className="hidden @[1080px]:inline">Export</span>
            </Button>

            <DatasetPipelineStrip
              pipeline={pipeline}
              disabled={activeDataset.item_count === 0}
              onRunStep={(stepId) => {
                if (stepId === "clean") {
                  if (pipeline.duplicateGroupsCount > 0) onOpenDuplicates();
                  else if (pipeline.blurryCount > 0) onFilterGallery("blurry");
                  else onOpenDuplicates();
                } else if (stepId === "crop") {
                  onOpenAutoCrop();
                } else if (stepId === "upscale") {
                  onOpenUpscale();
                } else {
                  onOpenAutotag();
                }
              }}
              onOpenDuplicates={onOpenDuplicates}
              onFilterGallery={onFilterGallery}
              onRescanQuality={onRescanQuality}
            />

            <Button
              type="button"
              size="sm"
              variant={pipeline.allDone ? "default" : "secondary"}
              onClick={() => onTrainDataset(activeDataset.id)}
              disabled={activeDataset.item_count === 0}
            >
              <span className="hidden @[640px]:inline">Train LoRA →</span>
              <span className="@[640px]:hidden">Train</span>
            </Button>
          </>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <FolderKanban className="size-4 shrink-0 text-primary" />
            <h1 className="truncate text-sm font-semibold tracking-tight">Dataset Studio</h1>
          </div>
        )}
      </div>

      {activeDataset && (
        <div className="flex shrink-0 items-center gap-1.5 @[640px]:gap-2">
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            value={[viewMode]}
            onValueChange={(vals) => {
              const next = vals[0] as DatasetViewMode | undefined;
              if (next) onViewModeChange(next);
            }}
          >
            <ToggleGroupItem value="gallery" className="text-xs">
              <Grid2X2 className="size-3.5" />
              <span className="hidden @[580px]:inline">Gallery</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="buckets" className="text-xs">
              <BarChart3 className="size-3.5" />
              <span className="hidden @[580px]:inline">Health</span>
              {warningCount > 0 && (
                <Badge className="ml-1 h-4 border-0 bg-amber-500/90 px-1 text-[10px] tabular-nums text-zinc-950">
                  {warningCount}
                </Badge>
              )}
            </ToggleGroupItem>
          </ToggleGroup>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={isInspectorActive ? "secondary" : "ghost"}
                  aria-label="Toggle inspector panel"
                  onClick={onToggleInspector}
                />
              }
            >
              <PanelRight className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>
              {isInspectorActive ? "Hide inspector" : "Show inspector"}
            </TooltipContent>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
