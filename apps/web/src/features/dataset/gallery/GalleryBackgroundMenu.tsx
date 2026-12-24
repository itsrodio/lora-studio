import {
  BarChart3,
  CheckSquare,
  Download,
  FileArchive,
  Film,
  FolderOpen,
  ImagePlus,
  RefreshCw,
  SearchX,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

interface GalleryBackgroundMenuProps {
  modality?: "image" | "video";
  itemsCount: number;
  selectedCount: number;
  importing: boolean;
  onPickFiles?: () => void;
  onPickFolder?: () => void;
  onAutotagItems?: (itemIds: string[]) => void;
  onExportDataset?: () => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onSwitchToBuckets?: () => void;
  onRefresh?: () => void;
}

export function GalleryBackgroundMenuContent({
  modality = "image",
  itemsCount,
  selectedCount,
  importing,
  onPickFiles,
  onPickFolder,
  onAutotagItems,
  onExportDataset,
  onSelectAll,
  onClearSelection,
  onSwitchToBuckets,
  onRefresh,
}: GalleryBackgroundMenuProps) {
  return (
    <ContextMenuContent className="w-56">
      {onPickFiles && (
        <ContextMenuItem disabled={importing} onClick={onPickFiles}>
          <FileArchive />
          Import Files &amp; Archives...
        </ContextMenuItem>
      )}
      {onPickFolder && (
        <ContextMenuItem disabled={importing} onClick={onPickFolder}>
          <FolderOpen />
          Import Folder...
        </ContextMenuItem>
      )}
      {(onPickFiles || onPickFolder) && <ContextMenuSeparator />}
      {onAutotagItems && modality !== "video" && (
        <ContextMenuItem disabled={itemsCount === 0} onClick={() => onAutotagItems([])}>
          <Sparkles />
          VLM Auto-Tag Dataset...
        </ContextMenuItem>
      )}
      {onExportDataset && (
        <ContextMenuItem disabled={itemsCount === 0} onClick={onExportDataset}>
          <Download />
          Export Dataset...
        </ContextMenuItem>
      )}
      {onSelectAll && (
        <ContextMenuItem
          disabled={itemsCount === 0 || selectedCount === itemsCount}
          onClick={onSelectAll}
        >
          <CheckSquare />
          Select All ({itemsCount})<ContextMenuShortcut>Ctrl+A</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      {onClearSelection && (
        <ContextMenuItem disabled={selectedCount === 0} onClick={onClearSelection}>
          <X />
          Clear Selection
          <ContextMenuShortcut>Esc</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      {(onSwitchToBuckets || onRefresh) && <ContextMenuSeparator />}
      {onSwitchToBuckets && (
        <ContextMenuItem onClick={onSwitchToBuckets}>
          <BarChart3 />
          Inspect Buckets View
        </ContextMenuItem>
      )}
      {onRefresh && (
        <ContextMenuItem onClick={onRefresh}>
          <RefreshCw />
          Refresh Dataset
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  );
}

export function GalleryEmptyState(props: GalleryBackgroundMenuProps) {
  const isVideo = props.modality === "video";
  return (
    <ContextMenu>
      <ContextMenuTrigger className="block h-full p-3 sm:p-4">
        <Empty className="h-full min-h-72 border border-dashed border-border bg-card/30">
          <EmptyHeader>
            <EmptyMedia variant="icon">{isVideo ? <Film /> : <ImagePlus />}</EmptyMedia>
            <EmptyTitle>
              {isVideo
                ? "Drop video clips, folders, or archives here"
                : "Drop photos, folders, or archives here"}
            </EmptyTitle>
            <EmptyDescription>
              {isVideo ? (
                <>
                  Supports <code>.mp4</code>, <code>.mov</code>, <code>.mkv</code>,{" "}
                  <code>.webm</code>, folders, and <code>.zip</code> / <code>.tar.gz</code>{" "}
                  archives. Sidecar <code>.txt</code> captions are matched automatically.
                </>
              ) : (
                <>
                  Supports images, entire folders, and <code>.zip</code> / <code>.tar.gz</code>{" "}
                  archives. Sidecar <code>.txt</code> captions are matched automatically.
                </>
              )}
            </EmptyDescription>
          </EmptyHeader>
          {(props.onPickFiles || props.onPickFolder) && (
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {props.onPickFiles && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={props.importing}
                    onClick={props.onPickFiles}
                  >
                    <FileArchive className="size-3.5" />
                    Select Files / Archives
                  </Button>
                )}
                {props.onPickFolder && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={props.importing}
                    onClick={props.onPickFolder}
                  >
                    <FolderOpen className="size-3.5" />
                    Select Folder
                  </Button>
                )}
              </div>
            </EmptyContent>
          )}
        </Empty>
      </ContextMenuTrigger>
      <GalleryBackgroundMenuContent {...props} />
    </ContextMenu>
  );
}

export function GalleryFilteredEmptyState({
  onClearFilters,
  ...bgProps
}: GalleryBackgroundMenuProps & { onClearFilters?: () => void }) {
  const isVideo = bgProps.modality === "video";
  return (
    <ContextMenu>
      <ContextMenuTrigger className="block h-full p-3 sm:p-4">
        <Empty className="h-full min-h-72 border border-dashed border-border bg-card/30">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX />
            </EmptyMedia>
            <EmptyTitle>
              {isVideo
                ? "No clips match the current filters"
                : "No photos match the current filters"}
            </EmptyTitle>
            <EmptyDescription>
              Clear the active caption search, tag filter, or quality filter to see all{" "}
              {isVideo ? "video clips" : "dataset images"} again.
            </EmptyDescription>
          </EmptyHeader>
          {onClearFilters && (
            <EmptyContent>
              <Button type="button" size="sm" variant="outline" onClick={onClearFilters}>
                <X className="size-3.5" />
                Clear Filters
              </Button>
            </EmptyContent>
          )}
        </Empty>
      </ContextMenuTrigger>
      <GalleryBackgroundMenuContent {...bgProps} />
    </ContextMenu>
  );
}
