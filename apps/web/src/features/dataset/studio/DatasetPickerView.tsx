import {
  ArrowUpDown,
  ChevronDown,
  FileArchive,
  Filter,
  FolderKanban,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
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
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectCard } from "@/features/project/ProjectCard";
import type { ProjectStep } from "@/features/project/ProjectStepper";
import { getProjectStatus, type ProjectStatus } from "@/features/project/projectStatus";
import type { DatasetSummary } from "@/lib/api";

type StatusFilter = "all" | ProjectStatus;
type SortOption = "updated" | "created" | "name" | "items" | "runs";

const STATUS_FILTER_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "training", label: "Training" },
  { value: "trained", label: "LoRA ready" },
  { value: "ready", label: "Ready to train" },
  { value: "draft", label: "Draft" },
];

const SORT_OPTIONS: readonly { value: SortOption; label: string }[] = [
  { value: "updated", label: "Recently updated" },
  { value: "created", label: "Newest created" },
  { value: "name", label: "Name (A–Z)" },
  { value: "items", label: "Most items" },
  { value: "runs", label: "Most runs" },
];

interface DatasetPickerViewProps {
  datasets: DatasetSummary[];
  importing: boolean;
  onOpenProject: (datasetId: string, step: ProjectStep) => void;
  onEditDataset: (ds: DatasetSummary) => void;
  onDeleteDataset: (ds: DatasetSummary) => void;
  onOpenExportArchive: (datasetId: string) => void;
  onRefreshDatasets: () => void;
  onCreateDataset: () => void;
  onImportCollectionArchive: () => void;
  onImportCollectionFolder: () => void;
}

export function DatasetPickerView({
  datasets,
  importing,
  onOpenProject,
  onEditDataset,
  onDeleteDataset,
  onOpenExportArchive,
  onRefreshDatasets,
  onCreateDataset,
  onImportCollectionArchive,
  onImportCollectionFolder,
}: DatasetPickerViewProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("updated");

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: datasets.length,
      training: 0,
      trained: 0,
      ready: 0,
      draft: 0,
    };
    for (const ds of datasets) {
      counts[getProjectStatus(ds)] += 1;
    }
    return counts;
  }, [datasets]);

  const filteredDatasets = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = datasets.filter((ds) => {
      if (statusFilter !== "all" && getProjectStatus(ds) !== statusFilter) return false;
      if (!query) return true;
      return (
        ds.name.toLowerCase().includes(query) ||
        ds.trigger_word.toLowerCase().includes(query) ||
        ds.description.toLowerCase().includes(query)
      );
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "created":
          return b.created_at.localeCompare(a.created_at);
        case "name":
          return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        case "items":
          return b.item_count - a.item_count;
        case "runs":
          return (b.run_count ?? 0) - (a.run_count ?? 0);
        case "updated":
        default:
          return b.updated_at.localeCompare(a.updated_at);
      }
    });
    return sorted;
  }, [datasets, search, statusFilter, sortBy]);

  const hasActiveFilters = search.trim().length > 0 || statusFilter !== "all";
  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  const activeStatusLabel =
    STATUS_FILTER_OPTIONS.find((opt) => opt.value === statusFilter)?.label ?? "All statuses";
  const activeSortLabel = SORT_OPTIONS.find((opt) => opt.value === sortBy)?.label ?? "Sort";

  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex min-h-0 flex-1 flex-col">
        {datasets.length === 0 ? (
          <Empty className="flex-1 p-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderKanban />
              </EmptyMedia>
              <EmptyTitle className="text-lg">Welcome to LoRA Studio</EmptyTitle>
              <EmptyDescription>
                Create your first Image LoRA project to curate images, prepare captions, train
                weights, and export checkpoints in one guided workspace.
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
                Or drag &amp; drop a LoRA Studio export <code>.zip</code> or photo folder directly
                here.
              </p>
            </EmptyContent>
          </Empty>
        ) : (
          <ScrollArea className="min-h-0 flex-1">
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-lg font-semibold tracking-tight">Projects</h1>
                    <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                      {hasActiveFilters
                        ? `${filteredDatasets.length} of ${datasets.length}`
                        : datasets.length}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Select a LoRA project to curate data, prepare captions, train, and export.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          aria-label="Refresh projects"
                          onClick={onRefreshDatasets}
                        />
                      }
                    >
                      <RefreshCw className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent>Refresh projects</TooltipContent>
                  </Tooltip>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button size="sm" variant="outline" disabled={importing} />}
                    >
                      {importing ? (
                        <Spinner className="size-3.5" />
                      ) : (
                        <Upload className="size-3.5" />
                      )}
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <InputGroup className="h-8 w-full sm:w-72">
                  <InputGroupAddon align="inline-start">
                    <Search className="size-3.5 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search projects, triggers, descriptions..."
                    className="h-8 text-xs"
                  />
                  {search && (
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        aria-label="Clear search"
                        onClick={() => setSearch("")}
                      >
                        <X className="size-3" />
                      </InputGroupButton>
                    </InputGroupAddon>
                  )}
                </InputGroup>

                <div className="flex flex-wrap items-center gap-1.5">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="sm"
                          variant={statusFilter !== "all" ? "secondary" : "outline"}
                          className="h-8 gap-1.5 px-2.5 text-xs"
                        />
                      }
                    >
                      <Filter className="size-3.5 opacity-75" />
                      <span>{activeStatusLabel}</span>
                      <ChevronDown className="size-3.5 opacity-60" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="text-[11px]">
                          Filter by status
                        </DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={statusFilter}
                          onValueChange={(value) => setStatusFilter(value as StatusFilter)}
                        >
                          {STATUS_FILTER_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem
                              key={opt.value}
                              value={opt.value}
                              className="flex items-center justify-between text-xs"
                            >
                              <span>{opt.label}</span>
                              <span className="ml-2 text-[11px] tabular-nums text-muted-foreground">
                                {statusCounts[opt.value]}
                              </span>
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="sm"
                          variant={sortBy !== "updated" ? "secondary" : "outline"}
                          className="h-8 gap-1.5 px-2.5 text-xs"
                        />
                      }
                    >
                      <ArrowUpDown className="size-3.5 opacity-75" />
                      <span>{activeSortLabel}</span>
                      <ChevronDown className="size-3.5 opacity-60" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="text-[11px]">Sort projects</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={sortBy}
                          onValueChange={(value) => setSortBy(value as SortOption)}
                        >
                          {SORT_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem
                              key={opt.value}
                              value={opt.value}
                              className="text-xs"
                            >
                              {opt.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {hasActiveFilters && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={resetFilters}
                      className="h-8 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Reset
                    </Button>
                  )}
                </div>
              </div>

              {filteredDatasets.length === 0 ? (
                <Empty className="rounded-xl border border-dashed border-border/70 p-10">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">No matching projects</EmptyTitle>
                    <EmptyDescription className="text-xs">
                      Try adjusting your search query or status filter.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
                      Reset filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredDatasets.map((ds) => (
                    <ProjectCard
                      key={ds.id}
                      project={ds}
                      onOpenProject={onOpenProject}
                      onEditProject={onEditDataset}
                      onDeleteProject={onDeleteDataset}
                      onOpenExportArchive={onOpenExportArchive}
                    />
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </ContextMenuTrigger>

      <ContextMenuContent className="w-52">
        <ContextMenuItem onClick={onCreateDataset}>
          <Plus />
          New Project...
        </ContextMenuItem>
        <ContextMenuItem disabled={importing} onClick={onImportCollectionArchive}>
          <FileArchive />
          Import Collection Archive...
        </ContextMenuItem>
        <ContextMenuItem disabled={importing} onClick={onImportCollectionFolder}>
          <FolderOpen />
          Import Local Folder...
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={onRefreshDatasets}>
          <RefreshCw />
          Refresh Projects
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
