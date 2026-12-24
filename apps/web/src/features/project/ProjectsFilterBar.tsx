import { cn } from "cn";
import { ArrowUpDown, ChevronDown, Filter, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  type ModalityFilter,
  SORT_OPTIONS,
  type SortOption,
  STATUS_FILTER_OPTIONS,
  type StatusFilter,
} from "@/features/project/projectFilterHelpers";
import { getModalityFilterMeta } from "@/lib/modality-theme";

interface ProjectsFilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  availableModalities: readonly string[];
  modalityFilter: ModalityFilter;
  modalityCounts: Record<string, number>;
  onModalityFilterChange: (value: ModalityFilter) => void;
  statusFilter: StatusFilter;
  statusCounts: Record<StatusFilter, number>;
  onStatusFilterChange: (value: StatusFilter) => void;
  sortBy: SortOption;
  onSortByChange: (value: SortOption) => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

export function ProjectsFilterBar({
  search,
  onSearchChange,
  availableModalities,
  modalityFilter,
  modalityCounts,
  onModalityFilterChange,
  statusFilter,
  statusCounts,
  onStatusFilterChange,
  sortBy,
  onSortByChange,
  hasActiveFilters,
  onResetFilters,
}: ProjectsFilterBarProps) {
  const activeStatusLabel =
    STATUS_FILTER_OPTIONS.find((opt) => opt.value === statusFilter)?.label ?? "All statuses";
  const activeSortLabel = SORT_OPTIONS.find((opt) => opt.value === sortBy)?.label ?? "Sort";

  return (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        aria-label="Filter by project type"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          aria-pressed={modalityFilter === "all"}
          onClick={() => onModalityFilterChange("all")}
          className={cn(
            "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            modalityFilter === "all"
              ? "border-primary bg-primary/15 text-primary"
              : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <span>All</span>
          <span className="text-[11px] tabular-nums opacity-75">{modalityCounts.all ?? 0}</span>
        </button>

        {availableModalities.map((modality) => {
          const meta = getModalityFilterMeta(modality);
          const Icon = meta.icon;
          const isSelected = modalityFilter === modality;
          return (
            <button
              key={modality}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onModalityFilterChange(modality)}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? meta.chipActiveClass
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <Icon
                className={cn("size-3.5 shrink-0", isSelected ? "" : meta.iconClass)}
                aria-hidden="true"
              />
              <span>{meta.shortLabel}</span>
              <span className="text-[11px] tabular-nums opacity-75">
                {modalityCounts[modality] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <InputGroup className="h-8 w-full sm:w-72">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5 text-muted-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search projects, triggers, descriptions..."
            className="h-8 text-xs"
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

        <div className="flex flex-wrap items-center gap-1.5">
          {hasActiveFilters && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={onResetFilters}
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
            >
              Reset
            </Button>
          )}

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
                <DropdownMenuLabel className="text-[11px]">Filter by status</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={statusFilter}
                  onValueChange={(value) => onStatusFilterChange(value as StatusFilter)}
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
                  onValueChange={(value) => onSortByChange(value as SortOption)}
                >
                  {SORT_OPTIONS.map((opt) => (
                    <DropdownMenuRadioItem key={opt.value} value={opt.value} className="text-xs">
                      {opt.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}
