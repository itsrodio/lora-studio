import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Copy,
  Crop,
  Download,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Grid2X2,
  Maximize2,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DatasetAnalyticsResponse, DatasetSummary } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";

interface DatasetToolbarProps {
  activeDataset: DatasetSummary | null;
  analytics: DatasetAnalyticsResponse | null;
  importing: boolean;
  search: string;
  activeTagFilter: string | null;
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
  onRescanQuality: () => void;
  onTrainDataset: (datasetId: string) => void;
  onSearchChange: (value: string) => void;
  onClearTagFilter: () => void;
  onViewModeChange: (view: DatasetViewMode) => void;
  onToggleInspector: () => void;
}

export function DatasetToolbar({
  activeDataset,
  analytics,
  importing,
  search,
  activeTagFilter,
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
  onRescanQuality,
  onTrainDataset,
  onSearchChange,
  onClearTagFilter,
  onViewModeChange,
  onToggleInspector,
}: DatasetToolbarProps) {
  const warningCount = analytics?.warnings.filter((w) => w.severity !== "info").length ?? 0;

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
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
                <span className="hidden sm:inline">{importing ? "Importing..." : "Import"}</span>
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
              disabled={activeDataset.item_count === 0}
              onClick={onOpenExport}
            >
              <Download className="size-3.5" />
              <span className="hidden md:inline">Export</span>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button type="button" size="sm" disabled={activeDataset.item_count === 0} />
                }
              >
                <Sparkles className="size-3.5" />
                <span className="hidden sm:inline">AI Tools</span>
                <span className="sm:hidden">AI</span>
                <ChevronDown className="size-3.5 opacity-80" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={6} className="w-64">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">
                    Prepare Pipeline (Recommended Order)
                  </DropdownMenuLabel>
                  <DropdownMenuItem onClick={onOpenAutoCrop}>
                    <Crop className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">
                        1. Smart Auto-Crop
                        {(analytics?.high_crop_loss_count ?? 0) > 0
                          ? ` (${analytics?.high_crop_loss_count} risky)`
                          : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Frame subjects before captioning
                      </div>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onOpenUpscale}>
                    <Maximize2 className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">
                        2. Upscale Images
                        {(analytics?.resolution.low_res_count ?? 0) > 0
                          ? ` (${analytics?.resolution.low_res_count} low-res)`
                          : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Real-ESRGAN / UltraSharp / Lanczos
                      </div>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onOpenAutotag}>
                    <Sparkles className="size-4 text-primary" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">
                        3. VLM Auto-Tag
                        {(analytics?.captions.uncaptioned_count ?? 0) > 0
                          ? ` (${analytics?.captions.uncaptioned_count} untagged)`
                          : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Captions final cropped frames
                      </div>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">Dataset Quality</DropdownMenuLabel>
                  <DropdownMenuItem onClick={onOpenDuplicates}>
                    <Copy className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">
                        Find Duplicates
                        {(analytics?.duplicate_groups_count ?? 0) > 0
                          ? ` (${analytics?.duplicate_groups_count} grp)`
                          : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Exact SHA-256 &amp; perceptual dHash
                      </div>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onRescanQuality}>
                    <RefreshCw className="size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium">Scan Quality &amp; Sharpness</div>
                      <div className="text-[11px] text-muted-foreground">
                        Recompute blur &amp; duplicate hashes
                      </div>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onTrainDataset(activeDataset.id)}
              disabled={activeDataset.item_count === 0}
            >
              <span className="hidden sm:inline">Train LoRA →</span>
              <span className="sm:hidden">Train</span>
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
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {viewMode === "gallery" && (
            <>
              <InputGroup className="h-7 w-32 sm:w-44">
                <InputGroupAddon align="inline-start">
                  <Search className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Filter captions..."
                  className="h-7 text-xs"
                />
                {search && (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label="Clear search"
                      onClick={() => onSearchChange("")}
                    >
                      <X className="size-3" />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>

              {activeTagFilter && (
                <Badge
                  variant="secondary"
                  render={<button type="button" onClick={onClearTagFilter} />}
                  className="hidden cursor-pointer bg-sky-500/15 text-sky-600 hover:bg-sky-500/25 md:inline-flex dark:text-sky-400"
                >
                  Tag: {activeTagFilter}
                  <X className="size-3" />
                </Badge>
              )}
            </>
          )}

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
              <span className="hidden md:inline">Gallery</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="buckets" className="text-xs">
              <BarChart3 className="size-3.5" />
              <span className="hidden md:inline">Health</span>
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
