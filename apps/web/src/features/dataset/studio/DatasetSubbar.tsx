import { ArrowUpDown, CheckSquare, ChevronDown, Filter, Pencil, Trash2 } from "lucide-react";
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
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  QUALITY_FILTER_OPTIONS,
  SORT_BY_OPTIONS,
} from "@/features/dataset/studio/datasetStudioConstants";
import type { DatasetViewMode } from "@/lib/router";

interface DatasetSubbarProps {
  datasetName: string;
  triggerWord: string;
  itemCount: number;
  selectedCount: number;
  viewMode: DatasetViewMode;
  qualityFilter: string;
  sortBy: string;
  onCloseDataset: () => void;
  onEditDataset: () => void;
  onToggleSelectAll: () => void;
  onRemoveSelected: () => void;
  onQualityFilterChange: (value: string) => void;
  onSortByChange: (value: string) => void;
}

export function DatasetSubbar({
  datasetName,
  triggerWord,
  itemCount,
  selectedCount,
  viewMode,
  qualityFilter,
  sortBy,
  onCloseDataset,
  onEditDataset,
  onToggleSelectAll,
  onRemoveSelected,
  onQualityFilterChange,
  onSortByChange,
}: DatasetSubbarProps) {
  return (
    <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 text-xs text-muted-foreground sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap gap-1 text-xs sm:gap-1.5">
            <BreadcrumbItem className="hidden shrink-0 sm:inline-flex">
              <BreadcrumbLink
                render={<button type="button" onClick={onCloseDataset} />}
                className="cursor-pointer"
              >
                Datasets
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden sm:inline-flex" />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage
                className="max-w-40 truncate font-medium sm:max-w-60"
                title={datasetName}
              >
                {datasetName}
              </BreadcrumbPage>
            </BreadcrumbItem>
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
        <span className="shrink-0 tabular-nums">
          {itemCount} item(s) · {selectedCount} selected
        </span>
        <Button
          type="button"
          variant="link"
          size="xs"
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
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {viewMode === "gallery" && (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant={qualityFilter !== "all" ? "secondary" : "outline"}
                    className="h-6 gap-1 px-2 text-[11px]"
                  />
                }
              >
                <Filter className="size-3 opacity-75" />
                <span>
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
                    className="h-6 gap-1 px-2 text-[11px]"
                  />
                }
              >
                <ArrowUpDown className="size-3 opacity-75" />
                <span>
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
