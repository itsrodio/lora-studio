import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  BatchPreviewSample,
  BatchUndoStatus,
  DatasetItem,
  TagFrequency,
  TagFrequencyMode,
} from "@/lib/api";
import { InspectorBatchTab } from "./inspector/InspectorBatchTab";
import { InspectorItemTab } from "./inspector/InspectorItemTab";
import { InspectorTagsTab } from "./inspector/InspectorTagsTab";
import { escapeRegexLiteral } from "./inspector/inspectorUtils";
import { useInspectorBatchState } from "./inspector/useInspectorBatchState";

export type InspectorTab = "item" | "batch" | "tags";

interface DatasetInspectorProps {
  inspectorTab: InspectorTab;
  onInspectorTabChange: (tab: InspectorTab) => void;
  activeItem: DatasetItem | null;
  imageRevision: number;
  totalItemsCount: number;
  selectedCount: number;
  defaultTriggerWord: string;
  tags: TagFrequency[];
  tagMode: TagFrequencyMode;
  onTagModeChange: (mode: TagFrequencyMode) => void;
  activeTagFilter: string | null;
  onToggleTagFilter: (tag: string | null) => void;
  undoStatus: BatchUndoStatus;
  onUndoBatch: () => Promise<void>;
  onOpenPhoto: (itemId: string, mode?: "view" | "crop") => void;
  onUpscaleItem?: (itemId: string) => void;
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRevertOriginal: (itemId: string) => Promise<void>;
  onSaveCaption: (itemId: string, caption: string) => Promise<boolean | void>;
  onSaveVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onResetVideoTrim: (itemId: string) => Promise<void>;
  onApplyVideoTrim: (itemId: string, startSec: number, endSec: number) => Promise<void>;
  onRevertVideoOriginal: (itemId: string) => Promise<void>;
  onExtractKeyframes: (item: DatasetItem) => void;
  onBatchTrigger: (
    action: "prepend" | "append" | "remove",
    triggerWord: string,
    separator: string,
  ) => Promise<void>;
  onBatchReplace: (
    find: string,
    replace: string,
    opts: { caseSensitive: boolean; useRegex: boolean; dryRun?: boolean },
  ) => Promise<{ matched_count: number; preview_samples: BatchPreviewSample[] } | undefined>;
  onBatchClean: (opts: {
    useDefaultBlacklist: boolean;
    customPhrases: string[];
    deduplicateTags: boolean;
    dryRun?: boolean;
  }) => Promise<{ matched_count: number; preview_samples: BatchPreviewSample[] } | undefined>;
}

export function DatasetInspector({
  inspectorTab,
  onInspectorTabChange,
  activeItem,
  imageRevision,
  totalItemsCount,
  selectedCount,
  defaultTriggerWord,
  tags,
  tagMode,
  onTagModeChange,
  activeTagFilter,
  onToggleTagFilter,
  undoStatus,
  onUndoBatch,
  onOpenPhoto,
  onUpscaleItem,
  onToggleExclude,
  onRevertOriginal,
  onSaveCaption,
  onSaveVideoTrim,
  onResetVideoTrim,
  onApplyVideoTrim,
  onRevertVideoOriginal,
  onExtractKeyframes,
  onBatchTrigger,
  onBatchReplace,
  onBatchClean,
}: DatasetInspectorProps) {
  const batch = useInspectorBatchState({
    defaultTriggerWord,
    onBatchReplace,
    onBatchClean,
  });

  const handleRemoveTagEverywhere = async (tagText: string) => {
    const escaped = escapeRegexLiteral(tagText);
    await onBatchReplace(escaped, "", { caseSensitive: false, useRegex: true, dryRun: false });
    if (activeTagFilter === tagText) {
      onToggleTagFilter(null);
    }
  };

  const handleSendTagToReplace = (tagText: string) => {
    batch.prefillFindTerm(tagText);
    onInspectorTabChange("batch");
  };

  return (
    <Tabs
      value={inspectorTab}
      onValueChange={(v) => onInspectorTabChange(v as InspectorTab)}
      className="flex h-full min-h-0 flex-1 flex-col gap-0"
    >
      <div className="flex h-11 shrink-0 items-center border-b border-border px-1">
        <TabsList
          variant="line"
          className="grid h-full flex-1 grid-cols-3 rounded-none border-0 p-0"
        >
          <TabsTrigger value="item" className="rounded-none text-xs">
            Inspector
          </TabsTrigger>
          <TabsTrigger value="batch" className="rounded-none text-xs">
            Batch Edit
          </TabsTrigger>
          <TabsTrigger value="tags" className="rounded-none text-xs">
            Tags ({tags.length})
          </TabsTrigger>
        </TabsList>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-4">
          <TabsContent value="item">
            <InspectorItemTab
              activeItem={activeItem}
              imageRevision={imageRevision}
              onOpenPhoto={onOpenPhoto}
              onUpscaleItem={onUpscaleItem}
              onToggleExclude={onToggleExclude}
              onRevertOriginal={onRevertOriginal}
              onSaveCaption={onSaveCaption}
              onSaveVideoTrim={onSaveVideoTrim}
              onResetVideoTrim={onResetVideoTrim}
              onApplyVideoTrim={onApplyVideoTrim}
              onRevertVideoOriginal={onRevertVideoOriginal}
              onExtractKeyframes={onExtractKeyframes}
            />
          </TabsContent>

          <TabsContent value="batch">
            <InspectorBatchTab
              selectedCount={selectedCount}
              totalItemsCount={totalItemsCount}
              undoStatus={undoStatus}
              onUndoBatch={onUndoBatch}
              onBatchTrigger={onBatchTrigger}
              batch={batch}
            />
          </TabsContent>

          <TabsContent value="tags">
            <InspectorTagsTab
              tags={tags}
              tagMode={tagMode}
              onTagModeChange={onTagModeChange}
              activeTagFilter={activeTagFilter}
              onToggleTagFilter={onToggleTagFilter}
              onSendTagToReplace={handleSendTagToReplace}
              onRemoveTagEverywhere={handleRemoveTagEverywhere}
            />
          </TabsContent>
        </div>
      </ScrollArea>
    </Tabs>
  );
}
