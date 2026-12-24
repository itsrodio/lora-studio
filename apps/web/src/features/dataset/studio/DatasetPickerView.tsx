import {
  ChevronDown,
  FileArchive,
  FolderKanban,
  FolderOpen,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectCard } from "@/features/project/ProjectCard";
import {
  countProjectsByModality,
  countProjectsByStatus,
  filterAndPartitionProjects,
  type ModalityFilter,
  resolveAvailableModalities,
  type SortOption,
  type StatusFilter,
} from "@/features/project/projectFilterHelpers";
import { ProjectsFilterBar } from "@/features/project/ProjectsFilterBar";
import type { ProjectStep } from "@/features/project/ProjectStepper";
import type { DatasetSummary } from "@/lib/api";
import { readStoredString, UI_STORAGE_KEYS, writeStoredString } from "@/lib/ui-state";

interface DatasetPickerViewProps {
  datasets: DatasetSummary[];
  importing: boolean;
  pinningIds: ReadonlySet<string>;
  onTogglePinDataset: (ds: DatasetSummary) => void;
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
  pinningIds,
  onTogglePinDataset,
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
  const [modalityFilter, setModalityFilter] = useState<ModalityFilter>(
    () => readStoredString(UI_STORAGE_KEYS.projectsModalityFilter) ?? "all",
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("updated");

  useEffect(() => {
    writeStoredString(
      UI_STORAGE_KEYS.projectsModalityFilter,
      modalityFilter === "all" ? null : modalityFilter,
    );
  }, [modalityFilter]);

  const availableModalities = useMemo(() => resolveAvailableModalities(datasets), [datasets]);

  const effectiveModalityFilter: ModalityFilter =
    modalityFilter === "all" || availableModalities.includes(modalityFilter)
      ? modalityFilter
      : "all";

  const modalityCounts = useMemo(
    () => countProjectsByModality(datasets, availableModalities),
    [datasets, availableModalities],
  );

  const statusCounts = useMemo(
    () => countProjectsByStatus(datasets, effectiveModalityFilter),
    [datasets, effectiveModalityFilter],
  );

  const filtered = useMemo(
    () =>
      filterAndPartitionProjects(datasets, {
        search,
        modalityFilter: effectiveModalityFilter,
        statusFilter,
        sortBy,
      }),
    [datasets, search, effectiveModalityFilter, statusFilter, sortBy],
  );

  const hasActiveFilters =
    search.trim().length > 0 || effectiveModalityFilter !== "all" || statusFilter !== "all";
  const resetFilters = () => {
    setSearch("");
    setModalityFilter("all");
    setStatusFilter("all");
  };

  const renderCard = (ds: DatasetSummary) => (
    <ProjectCard
      key={ds.id}
      project={ds}
      onOpenProject={onOpenProject}
      onEditProject={onEditDataset}
      onDeleteProject={onDeleteDataset}
      onOpenExportArchive={onOpenExportArchive}
      onTogglePin={onTogglePinDataset}
      isPinPending={pinningIds.has(ds.id)}
    />
  );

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
                Create your first LoRA project to curate datasets, prepare captions, train weights,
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
                        ? `${filtered.all.length} of ${datasets.length}`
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

              <ProjectsFilterBar
                search={search}
                onSearchChange={setSearch}
                availableModalities={availableModalities}
                modalityFilter={effectiveModalityFilter}
                modalityCounts={modalityCounts}
                onModalityFilterChange={setModalityFilter}
                statusFilter={statusFilter}
                statusCounts={statusCounts}
                onStatusFilterChange={setStatusFilter}
                sortBy={sortBy}
                onSortByChange={setSortBy}
                hasActiveFilters={hasActiveFilters}
                onResetFilters={resetFilters}
              />

              {filtered.all.length === 0 ? (
                <Empty className="rounded-xl border border-dashed border-border/70 p-10">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">No matching projects</EmptyTitle>
                    <EmptyDescription className="text-xs">
                      Try adjusting your search query, project type, or status filter.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
                      Reset filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : filtered.pinned.length > 0 ? (
                <div className="flex flex-col gap-6">
                  <section aria-labelledby="pinned-projects-heading" className="space-y-3">
                    <h2
                      id="pinned-projects-heading"
                      className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
                    >
                      <Pin className="size-3.5 text-primary" aria-hidden="true" />
                      <span>Pinned</span>
                      <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                        {filtered.pinned.length}
                      </Badge>
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {filtered.pinned.map(renderCard)}
                    </div>
                  </section>

                  {filtered.unpinned.length > 0 && (
                    <section aria-labelledby="other-projects-heading" className="space-y-3">
                      <h2
                        id="other-projects-heading"
                        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
                      >
                        <span>All projects</span>
                        <Badge
                          variant="secondary"
                          className="h-4.5 px-1.5 text-[10px] tabular-nums"
                        >
                          {filtered.unpinned.length}
                        </Badge>
                      </h2>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {filtered.unpinned.map(renderCard)}
                      </div>
                    </section>
                  )}
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filtered.unpinned.map(renderCard)}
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
