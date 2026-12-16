import { Copy, Eraser, Filter, Search, Tag, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { TagFrequency, TagFrequencyMode } from "@/lib/api";
import { filterTags } from "./inspectorUtils";

interface InspectorTagsTabProps {
  tags: TagFrequency[];
  tagMode: TagFrequencyMode;
  onTagModeChange: (mode: TagFrequencyMode) => void;
  activeTagFilter: string | null;
  onToggleTagFilter: (tag: string | null) => void;
  onSendTagToReplace: (tag: string) => void;
  onRemoveTagEverywhere: (tag: string) => Promise<void>;
}

export function InspectorTagsTab({
  tags,
  tagMode,
  onTagModeChange,
  activeTagFilter,
  onToggleTagFilter,
  onSendTagToReplace,
  onRemoveTagEverywhere,
}: InspectorTagsTabProps) {
  const [tagSearch, setTagSearch] = useState("");
  const filteredTags = useMemo(() => filterTags(tags, tagSearch), [tags, tagSearch]);

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[tagMode]}
          onValueChange={(vals) => {
            const next = vals[0] as TagFrequencyMode | undefined;
            if (next) onTagModeChange(next);
          }}
          className="grid w-full grid-cols-3"
        >
          <ToggleGroupItem value="tags" className="text-[11px]">
            Comma Tags
          </ToggleGroupItem>
          <ToggleGroupItem value="bigrams" className="text-[11px]">
            Phrases
          </ToggleGroupItem>
          <ToggleGroupItem value="words" className="text-[11px]">
            Words
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="relative">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
          <Input
            type="search"
            value={tagSearch}
            onChange={(e) => setTagSearch(e.target.value)}
            placeholder="Search frequency list..."
            className="h-7.5 pl-7 text-xs"
          />
        </div>

        <p className="text-[11px] text-muted-foreground">
          Click to filter gallery · Right-click any term to remove or replace it everywhere.
        </p>
      </div>

      {filteredTags.length === 0 ? (
        <Empty className="border border-dashed border-border/70 p-4">
          <EmptyHeader>
            <EmptyDescription className="text-xs italic">
              {tags.length === 0 ? "No tags indexed yet." : "No matching terms."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {filteredTags.map((entry) => {
            const active = activeTagFilter === entry.tag;
            return (
              <ContextMenu key={entry.tag}>
                <ContextMenuTrigger
                  render={
                    <Badge
                      variant={active ? "default" : "outline"}
                      render={
                        <button
                          type="button"
                          onClick={() => onToggleTagFilter(active ? null : entry.tag)}
                        />
                      }
                      className={`h-6 cursor-pointer gap-1.5 px-2 text-xs ${
                        active
                          ? "border-sky-500 bg-sky-500/20 text-sky-600 dark:text-sky-300"
                          : "hover:bg-muted"
                      }`}
                    />
                  }
                >
                  <Tag className="size-2.5 opacity-60" />
                  <span className="max-w-32 truncate">{entry.tag}</span>
                  <span className="tabular-nums text-[10px] opacity-75">
                    {entry.count} ({Math.round(entry.percentage)}%)
                  </span>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-52">
                  <ContextMenuItem onClick={() => onToggleTagFilter(active ? null : entry.tag)}>
                    {active ? <X /> : <Filter />}
                    {active ? "Clear Filter" : "Filter Gallery by Term"}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => onSendTagToReplace(entry.tag)}>
                    <Eraser />
                    Find &amp; Replace Term...
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      void navigator.clipboard.writeText(entry.tag);
                      toast.success(`Copied "${entry.tag}"`);
                    }}
                  >
                    <Copy />
                    Copy Term
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    variant="destructive"
                    onClick={() => void onRemoveTagEverywhere(entry.tag)}
                  >
                    <Trash2 />
                    Remove from All Captions
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>
      )}
    </div>
  );
}
