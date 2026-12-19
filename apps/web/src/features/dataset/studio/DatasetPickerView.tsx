import { cn } from "cn";
import {
  CheckCircle2,
  ChevronDown,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Image,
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

const MINI_STAGE_LABELS = ["Data", "Prepare", "Train", "Export"] as const;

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
          <EmptyTitle className="text-lg">Welcome to LoRA Studio</EmptyTitle>
          <EmptyDescription>
            Create your first Image LoRA project to curate images, prepare captions, train weights,
            and export checkpoints in one guided workspace.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={onCreateDataset}>
              <Plus className="size-4" />
              New Project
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
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight">Projects</h1>
            <p className="text-xs text-muted-foreground">
              Select a LoRA project to curate data, prepare captions, train, and export.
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
              New Project
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {datasets.map((ds) => {
            const activeItems = Math.max(0, ds.item_count - ds.excluded_count);
            const runCount = ds.run_count ?? 0;
            const artifactCount = ds.artifact_count ?? 0;
            const activeRunCount = ds.active_run_count ?? 0;
            const isDataDone = ds.item_count > 0;
            const isPrepareDone = activeItems > 0 && ds.tagged_count >= activeItems;
            const isTrainDone = artifactCount > 0;
            const stageFlags = [isDataDone, isPrepareDone, isTrainDone, isTrainDone];

            const statusBadge =
              activeRunCount > 0 ? (
                <Badge
                  variant="secondary"
                  className="h-5 gap-1 bg-sky-500/15 px-1.5 text-[10px] text-sky-700 dark:text-sky-300"
                >
                  <span
                    className="size-1.5 animate-pulse rounded-full bg-sky-500"
                    aria-hidden="true"
                  />
                  Training
                </Badge>
              ) : artifactCount > 0 ? (
                <Badge
                  variant="secondary"
                  className="h-5 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                >
                  {artifactCount} LoRA ready
                </Badge>
              ) : isPrepareDone ? (
                <Badge
                  variant="secondary"
                  className="h-5 bg-primary/15 px-1.5 text-[10px] text-primary"
                >
                  Ready to train
                </Badge>
              ) : (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground">
                  Draft
                </Badge>
              );

            return (
              <Card
                key={ds.id}
                size="sm"
                className="group relative transition focus-within:ring-2 focus-within:ring-primary hover:border-primary/50 hover:bg-accent/40"
              >
                <button
                  type="button"
                  aria-label={`Open project ${ds.name}`}
                  onClick={() => onSelectDataset(ds.id)}
                  className="absolute inset-0 z-0 cursor-pointer rounded-xl outline-none"
                />
                <CardHeader className="space-y-2 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
                        <Image className="size-2.5" aria-hidden="true" />
                        Image LoRA
                      </Badge>
                      {statusBadge}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Edit ${ds.name}`}
                      title="Edit project settings"
                      onClick={() => onEditDataset(ds)}
                      className="relative z-10 -mr-1 shrink-0 text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </div>

                  <div className="space-y-0.5">
                    <CardTitle className="min-w-0 truncate text-sm group-hover:text-primary">
                      {ds.name}
                    </CardTitle>
                    {ds.description ? (
                      <CardDescription className="line-clamp-1 text-xs">
                        {ds.description}
                      </CardDescription>
                    ) : (
                      <CardDescription className="text-xs tabular-nums">
                        {ds.target_resolution}px target
                      </CardDescription>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 pt-0">
                  <div className="grid grid-cols-4 gap-1" aria-label="Project pipeline progress">
                    {MINI_STAGE_LABELS.map((label, idx) => {
                      const done = stageFlags[idx];
                      return (
                        <div key={label} className="space-y-1">
                          <div
                            className={cn(
                              "h-1 rounded-full",
                              done
                                ? "bg-emerald-500"
                                : idx === 2 && activeRunCount > 0
                                  ? "animate-pulse bg-sky-500"
                                  : "bg-muted",
                            )}
                          />
                          <div className="flex items-center gap-0.5 text-[9px] font-medium text-muted-foreground">
                            {done && (
                              <CheckCircle2
                                className="size-2.5 shrink-0 text-emerald-500"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{label}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
                    <span>
                      {ds.item_count} img · {ds.tagged_count} captioned · {runCount} runs
                    </span>
                    {ds.trigger_word ? (
                      <Badge
                        variant="secondary"
                        className="h-4.5 max-w-28 truncate px-1.5 text-[10px]"
                      >
                        {ds.trigger_word}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="h-4.5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                      >
                        No trigger
                      </Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}
