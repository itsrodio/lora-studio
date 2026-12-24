import {
  ArrowUpDown,
  CheckSquare,
  ChevronDown,
  Filter,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  QUALITY_FILTER_OPTIONS,
  SORT_BY_OPTIONS,
  VIDEO_QUALITY_FILTER_OPTIONS,
  VIDEO_SORT_BY_OPTIONS,
} from "@/features/dataset/studio/datasetStudioConstants";
import { GalleryViewControls } from "../gallery/GalleryViewControls";
import type { GalleryAspectMode, GalleryDisplayMode } from "../gallery/galleryTypes";

interface DatasetSubbarProps {
  modality?: "image" | "video";
  triggerWord: string;
  itemCount: number;
  totalDatasetCount: number;
  selectedCount: number;
  search: string;
  qualityFilter: string;
  activeTagFilter: string | null;
  hasActiveFilters: boolean;
  sortBy: string;
  onEditDataset: () => void;
  onToggleSelectAll: () => void;
  onRemoveSelected: () => void;
  onSearchChange: (value: string) => void;
  onQualityFilterChange: (value: string) => void;
  onClearTagFilter: () => void;
  onClearAllFilters: () => void;
  onSortByChange: (value: string) => void;
  tileSize: number;
  onTileSizeChange: (size: number) => void;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (mode: GalleryDisplayMode) => void;
  aspectMode: GalleryAspectMode;
  onAspectModeChange: (mode: GalleryAspectMode) => void;
}

export function DatasetSubbar({
  modality = "image",
  triggerWord,
  itemCount,
  totalDatasetCount,
  selectedCount,
  search,
  qualityFilter,
  activeTagFilter,
  hasActiveFilters,
  sortBy,
  onEditDataset,
  onToggleSelectAll,
  onRemoveSelected,
  onSearchChange,
  onQualityFilterChange,
  onClearTagFilter,
  onClearAllFilters,
  onSortByChange,
  tileSize,
  onTileSizeChange,
  displayMode,
  onDisplayModeChange,
  aspectMode,
  onAspectModeChange,
}: DatasetSubbarProps) {
  const trimmedTrigger = triggerWord.trim();
  const isVideo = modality === "video";
  const filterOptions = isVideo ? VIDEO_QUALITY_FILTER_OPTIONS : QUALITY_FILTER_OPTIONS;
  const sortOptions = isVideo ? VIDEO_SORT_BY_OPTIONS : SORT_BY_OPTIONS;
  const defaultFilterLabel = isVideo ? "All clips" : "All photos";
  const filterMenuLabel = isVideo ? "Filter clips" : "Filter photos";

  return (
    <div className="@container flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 text-xs text-muted-foreground sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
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
        <span className="text-border">·</span>
        {trimmedTrigger ? (
          <Badge
            variant="outline"
            render={<button type="button" onClick={onEditDataset} />}
            className="h-5 max-w-44 cursor-pointer truncate px-1.5 text-[10px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            title={`Trigger word: ${trimmedTrigger}`}
          >
            trigger: {trimmedTrigger}
          </Badge>
        ) : (
          <Badge
            variant="outline"
            render={<button type="button" onClick={onEditDataset} />}
            className="h-5 cursor-pointer border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
          >
            Set trigger word
          </Badge>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Edit project settings"
                onClick={onEditDataset}
                className="size-5 shrink-0 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <Pencil className="size-3" />
          </TooltipTrigger>
          <TooltipContent>Edit project settings</TooltipContent>
        </Tooltip>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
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
                aria-label={filterMenuLabel}
                className="h-7 gap-1 px-2 text-[11px]"
              />
            }
          >
            <Filter className="size-3 opacity-75" />
            <span className="hidden @[620px]:inline">
              {filterOptions.find((o) => o.value === qualityFilter)?.label ?? defaultFilterLabel}
            </span>
            <ChevronDown className="size-3 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px]">{filterMenuLabel}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={qualityFilter}
                onValueChange={(v) => onQualityFilterChange(v)}
              >
                {filterOptions.map((opt) => (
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
              {sortOptions.find((o) => o.value === sortBy)?.label ?? "Default order"}
            </span>
            <ChevronDown className="size-3 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px]">Sort gallery</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={sortBy} onValueChange={(v) => onSortByChange(v)}>
                {sortOptions.map((opt) => (
                  <DropdownMenuRadioItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <span className="h-4 w-px bg-border/70" aria-hidden="true" />

        <GalleryViewControls
          modality={modality}
          tileSize={tileSize}
          onTileSizeChange={onTileSizeChange}
          displayMode={displayMode}
          onDisplayModeChange={onDisplayModeChange}
          aspectMode={aspectMode}
          onAspectModeChange={onAspectModeChange}
        />
      </div>
    </div>
  );
}
