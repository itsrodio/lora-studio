import {
  Copy,
  Download,
  FileArchive,
  Film,
  Flame,
  FolderOpen,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import type { DatasetSummary } from "@/lib/api";

interface DatasetSidebarProps {
  datasets: DatasetSummary[];
  activeDatasetId: string | null;
  importing: boolean;
  onSelectDataset: (datasetId: string) => void;
  onCloseDataset: () => void;
  onCreateDataset: () => void;
  onRefreshDatasets: () => void;
  onImportCollectionArchive: () => void;
  onImportCollectionFolder: () => void;
  onOpenAutotag: (datasetId: string) => void;
  onOpenExport: (datasetId: string) => void;
  onTrainDataset: (datasetId: string) => void;
  onRequestEditDataset: (ds: DatasetSummary) => void;
  onRequestDeleteDataset: (ds: DatasetSummary) => void;
}

export function DatasetSidebar({
  datasets,
  activeDatasetId,
  importing,
  onSelectDataset,
  onCloseDataset,
  onCreateDataset,
  onRefreshDatasets,
  onImportCollectionArchive,
  onImportCollectionFolder,
  onOpenAutotag,
  onOpenExport,
  onTrainDataset,
  onRequestEditDataset,
  onRequestDeleteDataset,
}: DatasetSidebarProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-card/40">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Datasets
          </h2>
          <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
            {datasets.length}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  disabled={importing}
                  aria-label="Import prepared collection"
                  title="Import collection (.zip / folder)"
                />
              }
            >
              {importing ? <Spinner className="size-3" /> : <Upload className="size-3" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onImportCollectionArchive}>
                <FileArchive className="size-4 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">Import Collection Archive</div>
                  <div className="text-[11px] text-muted-foreground">
                    LoRA Studio .zip, Kohya, HF (.zip/.tar.gz)
                  </div>
                </div>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onImportCollectionFolder}>
                <FolderOpen className="size-4 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">Import Folder as Dataset</div>
                  <div className="text-[11px] text-muted-foreground">
                    Auto-creates dataset with captions
                  </div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" size="xs" onClick={onCreateDataset}>
            <Plus className="size-3.5" />
            New
          </Button>
        </div>
      </div>

      <ContextMenu>
        <ContextMenuTrigger className="flex min-h-0 flex-1 flex-col">
          <ScrollArea className="min-h-0 flex-1">
            <div className="p-2">
              {datasets.length === 0 ? (
                <Empty className="border border-dashed border-border/70 p-4">
                  <EmptyHeader>
                    <EmptyDescription className="text-xs">
                      Create your first dataset to start curating photos and captions.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ItemGroup className="gap-1">
                  {datasets.map((ds) => {
                    const active = ds.id === activeDatasetId;
                    return (
                      <ContextMenu key={ds.id}>
                        <ContextMenuTrigger
                          render={
                            <Item
                              size="xs"
                              className={`group flex-nowrap items-start transition ${
                                active
                                  ? "border-primary/40 bg-accent text-accent-foreground"
                                  : "hover:bg-muted/60"
                              }`}
                            />
                          }
                        >
                          <ItemContent className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onSelectDataset(ds.id)}
                              className="w-full cursor-pointer text-left outline-none focus-visible:underline"
                            >
                              <ItemTitle className="flex w-full items-center gap-1.5 truncate text-xs font-medium">
                                {ds.modality === "video" && (
                                  <Film
                                    className="size-3 shrink-0 text-violet-500"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="truncate">{ds.name}</span>
                              </ItemTitle>
                              <ItemDescription className="mt-0.5 truncate text-[11px] tabular-nums">
                                {ds.item_count} {ds.modality === "video" ? "clips" : "img"} ·{" "}
                                {ds.tagged_count} tagged · {ds.target_resolution}px
                              </ItemDescription>
                              {ds.trigger_word && (
                                <Badge
                                  variant="secondary"
                                  className="mt-1.5 h-4 px-1.5 text-[10px]"
                                >
                                  {ds.trigger_word}
                                </Badge>
                              )}
                            </button>
                          </ItemContent>
                          <ItemActions>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Edit ${ds.name}`}
                              title="Edit dataset"
                              onClick={() => onRequestEditDataset(ds)}
                              className="text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Delete ${ds.name}`}
                              onClick={() => onRequestDeleteDataset(ds)}
                              className="text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </ItemActions>
                        </ContextMenuTrigger>
                        <ContextMenuContent className="w-48">
                          {active ? (
                            <ContextMenuItem onClick={onCloseDataset}>
                              <X />
                              Close Dataset
                            </ContextMenuItem>
                          ) : (
                            <ContextMenuItem onClick={() => onSelectDataset(ds.id)}>
                              <FolderOpen />
                              Open Dataset
                            </ContextMenuItem>
                          )}
                          <ContextMenuItem onClick={() => onRequestEditDataset(ds)}>
                            <Pencil />
                            Edit Dataset...
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={ds.item_count === 0}
                            onClick={() => onOpenAutotag(ds.id)}
                          >
                            <Sparkles />
                            VLM Auto-Tag...
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={ds.item_count === 0}
                            onClick={() => onOpenExport(ds.id)}
                          >
                            <Download />
                            Export Dataset...
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={ds.item_count === 0}
                            onClick={() => onTrainDataset(ds.id)}
                          >
                            <Flame />
                            Train LoRA →
                          </ContextMenuItem>
                          {ds.trigger_word && (
                            <>
                              <ContextMenuSeparator />
                              <ContextMenuItem
                                onClick={() => {
                                  void navigator.clipboard.writeText(ds.trigger_word);
                                  toast.success(`Copied "${ds.trigger_word}"`);
                                }}
                              >
                                <Copy />
                                Copy Trigger Word
                              </ContextMenuItem>
                            </>
                          )}
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            variant="destructive"
                            onClick={() => onRequestDeleteDataset(ds)}
                          >
                            <Trash2 />
                            Delete Dataset...
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    );
                  })}
                </ItemGroup>
              )}
            </div>
          </ScrollArea>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <ContextMenuItem onClick={onCreateDataset}>
            <Plus />
            New Dataset...
          </ContextMenuItem>
          <ContextMenuItem onClick={onRefreshDatasets}>
            <RefreshCw />
            Refresh Datasets
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}
