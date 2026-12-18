import {
  ChevronDown,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Pencil,
  Plus,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import type { DatasetSummary } from "@/lib/api";

interface DatasetPickerViewProps {
  datasets: DatasetSummary[];
  importing: boolean;
  onSelectDataset: (datasetId: string) => void;
  onEditDataset: (ds: DatasetSummary) => void;
  onCreateDataset: () => void;
  onImportCollectionArchive: () => void;
  onImportCollectionFolder: () => void;
}

export function DatasetPickerView({
  datasets,
  importing,
  onSelectDataset,
  onEditDataset,
  onCreateDataset,
  onImportCollectionArchive,
  onImportCollectionFolder,
}: DatasetPickerViewProps) {
  if (datasets.length === 0) {
    return (
      <Empty className="flex-1 p-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderKanban />
          </EmptyMedia>
          <EmptyTitle className="text-lg">Welcome to Dataset Studio</EmptyTitle>
          <EmptyDescription>
            Create a dataset project to organize images, inspect aspect-ratio buckets, crop frames,
            and auto-caption with an isolated VLM worker.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={onCreateDataset}>
              <Plus className="size-4" />
              Create Dataset
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" disabled={importing} />}>
                {importing ? <Spinner className="size-4" /> : <Upload className="size-4" />}
                Import Collection
                <ChevronDown className="size-3.5 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                <DropdownMenuItem onClick={onImportCollectionArchive}>
                  <FileArchive className="size-4 text-muted-foreground" />
                  Archive (.zip / .tar.gz)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onImportCollectionFolder}>
                  <FolderOpen className="size-4 text-muted-foreground" />
                  Local Folder
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Or drag &amp; drop a LoRA Studio export <code>.zip</code> or photo folder directly here.
          </p>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">Choose a Dataset</h2>
            <p className="text-xs text-muted-foreground">
              Select a dataset project to curate images and captions, or create a new one.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button size="sm" variant="outline" disabled={importing} />}
              >
                {importing ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
                Import Collection
                <ChevronDown className="size-3.5 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={onImportCollectionArchive}>
                  <FileArchive className="size-4 text-muted-foreground" />
                  Archive (.zip / .tar.gz)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onImportCollectionFolder}>
                  <FolderOpen className="size-4 text-muted-foreground" />
                  Local Folder
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" onClick={onCreateDataset}>
              <Plus className="size-3.5" />
              New Dataset
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {datasets.map((ds) => (
            <Card
              key={ds.id}
              size="sm"
              className="group relative transition focus-within:ring-2 focus-within:ring-primary hover:border-primary/50 hover:bg-accent/40"
            >
              <button
                type="button"
                aria-label={`Open dataset ${ds.name}`}
                onClick={() => onSelectDataset(ds.id)}
                className="absolute inset-0 z-0 cursor-pointer rounded-xl outline-none"
              />
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="min-w-0 truncate text-sm group-hover:text-primary">
                    {ds.name}
                  </CardTitle>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Edit ${ds.name}`}
                    title="Edit dataset settings"
                    onClick={() => onEditDataset(ds)}
                    className="relative z-10 -mt-0.5 -mr-1 shrink-0 text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                </div>
                <CardDescription className="text-xs tabular-nums">
                  {ds.item_count} img · {ds.tagged_count} tagged · {ds.target_resolution}px
                </CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2 pt-0">
                {ds.trigger_word ? (
                  <Badge variant="secondary" className="h-5 max-w-40 truncate text-[11px]">
                    {ds.trigger_word}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="h-5 border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300"
                  >
                    Missing trigger word
                  </Badge>
                )}
                <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                  Open →
                </span>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </ScrollArea>
  );
}
