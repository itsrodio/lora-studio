import {
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronDown,
  Filter,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  QUALITY_FILTER_OPTIONS,
  SORT_BY_OPTIONS,
} from "@/features/dataset/studio/datasetStudioConstants";
import type { DatasetSummary } from "@/lib/api";
import type { DatasetViewMode } from "@/lib/router";

interface DatasetSubbarProps {
  datasets: DatasetSummary[];
  activeDatasetId: string;
  datasetName: string;
  triggerWord: string;
  itemCount: number;
  totalDatasetCount: number;
  selectedCount: number;
  viewMode: DatasetViewMode;
  search: string;
  qualityFilter: string;
  activeTagFilter: string | null;
  hasActiveFilters: boolean;
  sortBy: string;
  onSelectDataset: (datasetId: string) => void;
  onCreateDataset: () => void;
  onCloseDataset: () => void;
  onEditDataset: () => void;
  onToggleSelectAll: () => void;
  onRemoveSelected: () => void;
  onSearchChange: (value: string) => void;
  onQualityFilterChange: (value: string) => void;
  onClearTagFilter: () => void;
  onClearAllFilters: () => void;
  onSortByChange: (value: string) => void;
}

export function DatasetSubbar({
  datasets,
  activeDatasetId,
  datasetName,
  triggerWord,
  itemCount,
  totalDatasetCount,
  selectedCount,
  viewMode,
  search,
  qualityFilter,
  activeTagFilter,
  hasActiveFilters,
  sortBy,
  onSelectDataset,
  onCreateDataset,
  onCloseDataset,
  onEditDataset,
  onToggleSelectAll,
  onRemoveSelected,
  onSearchChange,
  onQualityFilterChange,
  onClearTagFilter,
  onClearAllFilters,
  onSortByChange,
}: DatasetSubbarProps) {
  return (
    <div className="@container flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 text-xs text-muted-foreground sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap gap-1 text-xs sm:gap-1.5">
            <BreadcrumbItem className="shrink-0">
              <BreadcrumbLink
                render={<button type="button" onClick={onCloseDataset} />}
                className="cursor-pointer"
              >
                Projects
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      className="inline-flex max-w-44 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:max-w-64"
                      aria-label="Switch project"
                      title={datasetName}
                    />
                  }
                >
                  <span className="truncate">{datasetName}</span>
                  <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={6} className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px]">Switch Project</DropdownMenuLabel>
                    {datasets.map((ds) => {
                      const active = ds.id === activeDatasetId;
                      return (
                        <DropdownMenuItem
                          key={ds.id}
                          onClick={() => onSelectDataset(ds.id)}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span
                            className={`min-w-0 flex-1 truncate ${active ? "font-semibold" : ""}`}
                          >
                            {ds.name}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11px] tabular-nums text-muted-foreground">
                              {ds.item_count}
                            </span>
                            {active && <Check className="size-3.5 text-primary" />}
                          </span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={onCreateDataset} className="text-xs">
                    <Plus className="size-3.5 text-primary" />
                    <span>New Project...</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </BreadcrumbItem>
            {viewMode === "buckets" && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem className="shrink-0">
                  <BreadcrumbPage className="font-medium">Prepare</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Edit dataset settings"
                onClick={onEditDataset}
                className="size-5 shrink-0 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <Pencil className="size-3" />
          </TooltipTrigger>
          <TooltipContent>Edit dataset settings</TooltipContent>
        </Tooltip>
        {!triggerWord.trim() && (
          <Badge
            variant="outline"
            render={<button type="button" onClick={onEditDataset} />}
            className="h-5 cursor-pointer border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
          >
            Set trigger word
          </Badge>
        )}
        <span className="text-border">·</span>
        {viewMode === "gallery" ? (
          <>
            <span className="shrink-0 tabular-nums">
              {hasActiveFilters
                ? `${itemCount} of ${totalDatasetCount} item(s)`
                : `${itemCount} item(s)`}{" "}
              · {selectedCount} selected
            </span>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={onClearAllFilters}
                className="h-auto px-1 text-xs text-primary"
              >
                Reset filters
              </Button>
            )}
            <Button
              type="button"
              variant="link"
              size="xs"
              disabled={itemCount === 0}
              onClick={onToggleSelectAll}
              className="h-auto px-1 text-xs text-foreground"
            >
              <CheckSquare className="size-3" />
              {selectedCount === itemCount && itemCount > 0 ? "Clear selection" : "Select all"}
            </Button>
            {selectedCount > 0 && (
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={onRemoveSelected}
                className="h-auto px-1 text-xs text-destructive"
              >
                <Trash2 className="size-3" />
                Remove selected
              </Button>
            )}
          </>
        ) : (
          <span className="shrink-0 tabular-nums">{totalDatasetCount} item(s)</span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {viewMode === "gallery" && (
          <>
            {activeTagFilter && (
              <Badge
                variant="secondary"
                render={<button type="button" onClick={onClearTagFilter} />}
                className="inline-flex h-6 cursor-pointer bg-sky-500/15 px-2 text-[11px] text-sky-600 hover:bg-sky-500/25 dark:text-sky-400"
              >
                Tag: {activeTagFilter}
                <X className="size-3" />
              </Badge>
            )}

            <InputGroup className="h-7 w-28 @[760px]:w-40 @[980px]:w-48">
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

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant={qualityFilter !== "all" ? "secondary" : "outline"}
                    aria-label="Filter photos"
                    className="h-7 gap-1 px-2 text-[11px]"
                  />
                }
              >
                <Filter className="size-3 opacity-75" />
                <span className="hidden @[620px]:inline">
                  {QUALITY_FILTER_OPTIONS.find((o) => o.value === qualityFilter)?.label ??
                    "All photos"}
                </span>
                <ChevronDown className="size-3 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">Filter photos</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={qualityFilter}
                    onValueChange={(v) => onQualityFilterChange(v)}
                  >
                    {QUALITY_FILTER_OPTIONS.map((opt) => (
                      <DropdownMenuRadioItem key={opt.value} value={opt.value} className="text-xs">
                        {opt.label}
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
                    size="xs"
                    variant={sortBy !== "default" ? "secondary" : "outline"}
                    aria-label="Sort gallery"
                    className="h-7 gap-1 px-2 text-[11px]"
                  />
                }
              >
                <ArrowUpDown className="size-3 opacity-75" />
                <span className="hidden @[680px]:inline">
                  {SORT_BY_OPTIONS.find((o) => o.value === sortBy)?.label ?? "Default order"}
                </span>
                <ChevronDown className="size-3 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">Sort gallery</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={sortBy} onValueChange={(v) => onSortByChange(v)}>
                    {SORT_BY_OPTIONS.map((opt) => (
                      <DropdownMenuRadioItem key={opt.value} value={opt.value} className="text-xs">
                        {opt.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    </div>
  );
}
