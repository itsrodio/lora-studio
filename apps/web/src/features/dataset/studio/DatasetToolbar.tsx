import {
  ChevronDown,
  Download,
  FileArchive,
  FolderKanban,
  FolderOpen,
  PanelLeft,
  PanelRight,
  Upload,
} from "lucide-react";
import { useMemo } from "react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetAnalyticsResponse, DatasetItem, DatasetSummary } from "@/lib/api";
import { buildVideoPipeline } from "../video/videoPipeline";
import { VideoPipelineStrip } from "../video/VideoPipelineStrip";
import { buildDatasetPipeline } from "./datasetPipeline";
import { DatasetPipelineStrip } from "./DatasetPipelineStrip";

interface DatasetToolbarProps {
  activeDataset: DatasetSummary | null;
  analytics: DatasetAnalyticsResponse | null;
  allItems: DatasetItem[];
  importing: boolean;
  isSidebarActive: boolean;
  isDesktopSidebarOpen: boolean;
  isInspectorActive: boolean;
  onToggleSidebar: () => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onOpenExport: () => void;
  onOpenAutoCrop: () => void;
  onOpenUpscale: () => void;
  onOpenAutotag: () => void;
  onOpenVideoSplit: () => void;
  onOpenVideoFps: () => void;
  onOpenVideoCaption: () => void;
  onOpenDuplicates: () => void;
  onFilterGallery: (filter: string) => void;
  onRescanQuality: () => void;
  onTrainDataset: (datasetId: string) => void;
  onToggleInspector: () => void;
}

export function DatasetToolbar({
  activeDataset,
  analytics,
  allItems,
  importing,
  isSidebarActive,
  isDesktopSidebarOpen,
  isInspectorActive,
  onToggleSidebar,
  onPickFiles,
  onPickFolder,
  onOpenExport,
  onOpenAutoCrop,
  onOpenUpscale,
  onOpenAutotag,
  onOpenVideoSplit,
  onOpenVideoFps,
  onOpenVideoCaption,
  onOpenDuplicates,
  onFilterGallery,
  onRescanQuality,
  onTrainDataset,
  onToggleInspector,
}: DatasetToolbarProps) {
  const isVideo = activeDataset?.modality === "video";
  const pipeline = useMemo(
    () => buildDatasetPipeline({ activeDataset, analytics, allItems }),
    [activeDataset, analytics, allItems],
  );
  const videoPipeline = useMemo(
    () => buildVideoPipeline({ activeDataset, analytics, allItems }),
    [activeDataset, analytics, allItems],
  );
  const allPrepared = isVideo ? videoPipeline.allDone : pipeline.allDone;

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
                      {isVideo ? "Video clips, .zip, .tar.gz, .txt" : "Photos, .zip, .tar.gz, .txt"}
                    </div>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onPickFolder}>
                  <FolderOpen className="size-4 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">Folder</div>
                    <div className="text-[11px] text-muted-foreground">
                      {isVideo ? "All videos & subfolders" : "All images & subfolders"}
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

            {isVideo ? (
              <VideoPipelineStrip
                pipeline={videoPipeline}
                disabled={activeDataset.item_count === 0}
                onRunStep={(stepId) => {
                  if (stepId === "split") onOpenVideoSplit();
                  else if (stepId === "fps") onOpenVideoFps();
                  else onOpenVideoCaption();
                }}
              />
            ) : (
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
            )}

            <Button
              type="button"
              size="sm"
              variant={allPrepared ? "default" : "secondary"}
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
            <span className="truncate text-sm font-semibold tracking-tight">Projects</span>
          </div>
        )}
      </div>

      {activeDataset && (
        <div className="flex shrink-0 items-center gap-1.5 @[640px]:gap-2">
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
