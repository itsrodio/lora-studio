import {
  AlertTriangle,
  Copy,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  Filter,
  Maximize2,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  type BatchPreviewSample,
  type BatchUndoStatus,
  type DatasetItem,
  resolveApiUrl,
  type TagFrequency,
  type TagFrequencyMode,
} from "@/lib/api";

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
  onToggleExclude: (item: DatasetItem) => Promise<void>;
  onRevertOriginal: (itemId: string) => Promise<void>;
  onSaveCaption: (itemId: string, caption: string) => Promise<void>;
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

const SEPARATOR_OPTIONS = [
  { value: ", ", label: "Comma (, )" },
  { value: ". ", label: "Period (. )" },
  { value: " ", label: "Space ( )" },
];

function ItemCaptionEditor({
  item,
  onSaveCaption,
}: {
  item: DatasetItem;
  onSaveCaption: (itemId: string, caption: string) => Promise<void>;
}) {
  const [captionDraft, setCaptionDraft] = useState(item.caption);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveCaption(item.id, captionDraft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Field>
      <FieldLabel htmlFor="item-caption" className="text-xs">
        Caption / Tags
      </FieldLabel>
      <Textarea
        id="item-caption"
        rows={6}
        value={captionDraft}
        onChange={(e) => setCaptionDraft(e.target.value)}
        placeholder="ohwx person, studio portrait, natural light..."
        className="text-xs leading-relaxed"
      />
      <Button
        type="button"
        size="sm"
        className="w-full"
        onClick={() => void handleSave()}
        disabled={saving || captionDraft === item.caption}
      >
        {saving ? "Saving..." : "Save Caption"}
      </Button>
    </Field>
  );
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
  onToggleExclude,
  onRevertOriginal,
  onSaveCaption,
  onBatchTrigger,
  onBatchReplace,
  onBatchClean,
}: DatasetInspectorProps) {
  const [batchTrigger, setBatchTrigger] = useState(defaultTriggerWord);
  const [triggerSeparator, setTriggerSeparator] = useState(", ");
  const [prevDefaultTrigger, setPrevDefaultTrigger] = useState(defaultTriggerWord);

  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [replacePreview, setReplacePreview] = useState<{
    matched: number;
    samples: BatchPreviewSample[];
  } | null>(null);

  const [useDefaultBlacklist, setUseDefaultBlacklist] = useState(true);
  const [customBlacklistText, setCustomBlacklistText] = useState("");
  const [deduplicateTags, setDeduplicateTags] = useState(false);
  const [cleanPreview, setCleanPreview] = useState<{
    matched: number;
    samples: BatchPreviewSample[];
  } | null>(null);

  const [tagSearch, setTagSearch] = useState("");

  if (defaultTriggerWord !== prevDefaultTrigger) {
    setPrevDefaultTrigger(defaultTriggerWord);
    setBatchTrigger(defaultTriggerWord);
  }

  const filteredTags = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter((t) => t.tag.toLowerCase().includes(q));
  }, [tags, tagSearch]);

  const parsedCustomPhrases = useMemo(
    () =>
      customBlacklistText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [customBlacklistText],
  );

  const handlePreviewReplace = async () => {
    if (!findText) return;
    const res = await onBatchReplace(findText, replaceText, {
      caseSensitive,
      useRegex,
      dryRun: true,
    });
    if (res) {
      setReplacePreview({ matched: res.matched_count, samples: res.preview_samples });
    }
  };

  const handleApplyReplace = async () => {
    if (!findText) return;
    await onBatchReplace(findText, replaceText, { caseSensitive, useRegex, dryRun: false });
    setReplacePreview(null);
  };

  const handlePreviewClean = async () => {
    const res = await onBatchClean({
      useDefaultBlacklist,
      customPhrases: parsedCustomPhrases,
      deduplicateTags,
      dryRun: true,
    });
    if (res) {
      setCleanPreview({ matched: res.matched_count, samples: res.preview_samples });
    }
  };

  const handleApplyClean = async () => {
    await onBatchClean({
      useDefaultBlacklist,
      customPhrases: parsedCustomPhrases,
      deduplicateTags,
      dryRun: false,
    });
    setCleanPreview(null);
  };

  const handleRemoveTagEverywhere = async (tagText: string) => {
    const escaped = tagText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await onBatchReplace(escaped, "", { caseSensitive: false, useRegex: true, dryRun: false });
    if (activeTagFilter === tagText) {
      onToggleTagFilter(null);
    }
  };

  const handleSendTagToReplace = (tagText: string) => {
    setFindText(tagText);
    setReplaceText("");
    setUseRegex(false);
    setReplacePreview(null);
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
            {!activeItem ? (
              <Empty className="border border-dashed border-border/70 p-5">
                <EmptyHeader>
                  <EmptyDescription className="text-xs">
                    Click an image to inspect it, or double-click any photo to open the full photo
                    editor. Hold Ctrl/Shift for multi-selection.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="space-y-4">
                <ContextMenu>
                  <ContextMenuTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => onOpenPhoto(activeItem.id)}
                        className="group relative block w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    }
                  >
                    <img
                      src={`${resolveApiUrl(activeItem.thumb_url)}${
                        imageRevision > 0 ? `?v=${imageRevision}` : ""
                      }`}
                      alt={activeItem.filename}
                      draggable={false}
                      className="block max-h-48 w-full object-contain transition group-hover:scale-[1.02]"
                    />
                    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition group-hover:opacity-100">
                      <Maximize2 className="size-3" />
                      Open Editor
                    </span>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-48">
                    <ContextMenuItem onClick={() => onOpenPhoto(activeItem.id, "view")}>
                      <Maximize2 />
                      Open Photo Editor
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => onOpenPhoto(activeItem.id, "crop")}>
                      <Crop />
                      {activeItem.crop ? "Edit Crop in Editor" : "Crop in Editor"}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      disabled={!activeItem.caption.trim()}
                      onClick={() => {
                        void navigator.clipboard.writeText(activeItem.caption);
                        toast.success("Caption copied");
                      }}
                    >
                      <Copy />
                      Copy Caption
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => void onToggleExclude(activeItem)}>
                      {activeItem.status === "excluded" ? <Eye /> : <EyeOff />}
                      {activeItem.status === "excluded"
                        ? "Include in Training"
                        : "Exclude from Training"}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>

                <div className="space-y-1 text-xs">
                  <div className="truncate font-semibold" title={activeItem.filename}>
                    {activeItem.filename}
                  </div>
                  <div className="tabular-nums text-muted-foreground">
                    {activeItem.width}×{activeItem.height}
                    {activeItem.crop
                      ? ` (crop ${activeItem.effective_width}×${activeItem.effective_height})`
                      : ""}{" "}
                    · Bucket {activeItem.bucket_label}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                    <span>
                      Crop loss:{" "}
                      <span
                        className={
                          activeItem.crop_loss_pct >= 15
                            ? "font-medium text-amber-500 dark:text-amber-400"
                            : "text-foreground"
                        }
                      >
                        {activeItem.crop_loss_pct}%
                      </span>
                    </span>
                    {activeItem.blur_score !== null && activeItem.blur_score !== undefined && (
                      <span>
                        Sharpness:{" "}
                        <span
                          className={
                            activeItem.is_blurry
                              ? "font-medium text-amber-500 dark:text-amber-400"
                              : "text-foreground"
                          }
                        >
                          {Math.round(activeItem.blur_score)}
                        </span>
                      </span>
                    )}
                  </div>
                  {(activeItem.is_low_res || activeItem.is_blurry) && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {activeItem.is_low_res && (
                        <Badge
                          variant="outline"
                          className="h-5 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400"
                        >
                          <AlertTriangle className="size-2.5" />
                          Low Resolution
                        </Badge>
                      )}
                      {activeItem.is_blurry && (
                        <Badge
                          variant="outline"
                          className="h-5 border-rose-500/40 bg-rose-500/10 text-[10px] text-rose-600 dark:text-rose-400"
                        >
                          <AlertTriangle className="size-2.5" />
                          Soft / Blurry
                        </Badge>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    className="col-span-2"
                    onClick={() => onOpenPhoto(activeItem.id, "view")}
                  >
                    <Maximize2 className="size-3" />
                    Open Photo Editor
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenPhoto(activeItem.id, "crop")}
                  >
                    <Crop className="size-3" />
                    {activeItem.crop ? "Edit Crop" : "Crop"}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void onToggleExclude(activeItem)}
                  >
                    {activeItem.status === "excluded" ? (
                      <>
                        <Eye className="size-3" /> Include
                      </>
                    ) : (
                      <>
                        <EyeOff className="size-3" /> Exclude
                      </>
                    )}
                  </Button>
                  {activeItem.has_original_backup && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="col-span-2 text-muted-foreground"
                      onClick={() => void onRevertOriginal(activeItem.id)}
                    >
                      <RotateCcw className="size-3" />
                      Revert to Original Image
                    </Button>
                  )}
                </div>

                <ItemCaptionEditor
                  key={`${activeItem.id}:${activeItem.caption}`}
                  item={activeItem}
                  onSaveCaption={onSaveCaption}
                />
              </div>
            )}
          </TabsContent>

          <TabsContent value="batch">
            <FieldGroup className="gap-4">
              <Card size="sm" className="bg-muted/30">
                <CardContent className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <div>
                    Scope:{" "}
                    <span className="font-medium text-foreground">
                      {selectedCount > 0
                        ? `${selectedCount} selected`
                        : `All ${totalItemsCount} image(s)`}
                    </span>
                  </div>
                  {undoStatus.can_undo && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void onUndoBatch()}
                      title={`Undo ${undoStatus.label} (${undoStatus.affected_count} captions)`}
                    >
                      <Undo2 className="size-3" />
                      Undo ({undoStatus.affected_count})
                    </Button>
                  )}
                </CardContent>
              </Card>

              <Field>
                <FieldLabel htmlFor="batch-trigger" className="text-xs">
                  Trigger Word Manager
                </FieldLabel>
                <Input
                  id="batch-trigger"
                  type="text"
                  value={batchTrigger}
                  onChange={(e) => setBatchTrigger(e.target.value)}
                  placeholder="e.g. ohwx woman"
                  className="h-8 text-xs"
                />
                <Select
                  value={triggerSeparator}
                  onValueChange={(v) => {
                    if (v) setTriggerSeparator(v);
                  }}
                >
                  <SelectTrigger className="h-7 text-xs">
                    <SelectValue>
                      Separator:{" "}
                      {SEPARATOR_OPTIONS.find((s) => s.value === triggerSeparator)?.label ??
                        triggerSeparator}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {SEPARATOR_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="grid grid-cols-3 gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!batchTrigger.trim()}
                    onClick={() => void onBatchTrigger("prepend", batchTrigger, triggerSeparator)}
                  >
                    Prepend
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!batchTrigger.trim()}
                    onClick={() => void onBatchTrigger("append", batchTrigger, triggerSeparator)}
                  >
                    Append
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={!batchTrigger.trim()}
                    onClick={() => void onBatchTrigger("remove", batchTrigger, triggerSeparator)}
                  >
                    Remove
                  </Button>
                </div>
              </Field>

              <FieldSeparator />

              <Field>
                <FieldLabel htmlFor="batch-find" className="text-xs">
                  Find &amp; Replace (Text / Regex)
                </FieldLabel>
                <Input
                  id="batch-find"
                  type="text"
                  value={findText}
                  onChange={(e) => {
                    setFindText(e.target.value);
                    setReplacePreview(null);
                  }}
                  placeholder={
                    useRegex ? "Regex pattern, e.g. \\bblue eyes\\b" : "Find text or tag..."
                  }
                  className="h-8 text-xs font-mono"
                />
                <Input
                  type="text"
                  aria-label="Replace with"
                  value={replaceText}
                  onChange={(e) => {
                    setReplaceText(e.target.value);
                    setReplacePreview(null);
                  }}
                  placeholder="Replace with (empty to strip)"
                  className="h-8 text-xs"
                />
                <div className="flex flex-wrap gap-3 pt-0.5">
                  <Field orientation="horizontal" className="w-auto">
                    <Checkbox
                      id="batch-case-sensitive"
                      checked={caseSensitive}
                      onCheckedChange={(checked) => {
                        setCaseSensitive(checked === true);
                        setReplacePreview(null);
                      }}
                    />
                    <FieldLabel
                      htmlFor="batch-case-sensitive"
                      className="cursor-pointer text-xs font-normal text-muted-foreground"
                    >
                      Case sensitive
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal" className="w-auto">
                    <Checkbox
                      id="batch-use-regex"
                      checked={useRegex}
                      onCheckedChange={(checked) => {
                        setUseRegex(checked === true);
                        setReplacePreview(null);
                      }}
                    />
                    <FieldLabel
                      htmlFor="batch-use-regex"
                      className="cursor-pointer text-xs font-normal text-muted-foreground"
                    >
                      Regex
                    </FieldLabel>
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!findText}
                    onClick={() => void handlePreviewReplace()}
                  >
                    Preview
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={!findText}
                    onClick={() => void handleApplyReplace()}
                  >
                    Apply Replace
                  </Button>
                </div>
                {replacePreview && (
                  <Card size="sm" className="bg-muted/30">
                    <CardContent className="space-y-1.5 text-[11px]">
                      <div className="font-medium text-foreground">
                        Matches {replacePreview.matched} caption(s)
                      </div>
                      {replacePreview.samples.slice(0, 3).map((s) => (
                        <div key={s.item_id} className="space-y-0.5 border-t border-border/60 pt-1">
                          <div className="truncate font-medium text-muted-foreground">
                            {s.filename}
                          </div>
                          <div className="line-clamp-2 text-rose-500/90 line-through">
                            {s.before}
                          </div>
                          <div className="line-clamp-2 text-emerald-600 dark:text-emerald-400">
                            {s.after}
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}
              </Field>

              <FieldSeparator />

              <Field>
                <FieldLabel htmlFor="batch-blacklist" className="flex items-center gap-1.5 text-xs">
                  <Eraser className="size-3.5 text-primary" />
                  Blacklist / VLM Filler Stripper
                </FieldLabel>
                <Field orientation="horizontal" className="w-auto">
                  <Checkbox
                    id="batch-default-blacklist"
                    checked={useDefaultBlacklist}
                    onCheckedChange={(c) => {
                      setUseDefaultBlacklist(c === true);
                      setCleanPreview(null);
                    }}
                  />
                  <FieldLabel
                    htmlFor="batch-default-blacklist"
                    className="cursor-pointer text-xs font-normal text-muted-foreground"
                  >
                    Strip VLM filler (&ldquo;In this image&rdquo;, &ldquo;cinematic lighting&rdquo;,
                    &ldquo;8k&rdquo;...)
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal" className="w-auto">
                  <Checkbox
                    id="batch-dedup-tags"
                    checked={deduplicateTags}
                    onCheckedChange={(c) => {
                      setDeduplicateTags(c === true);
                      setCleanPreview(null);
                    }}
                  />
                  <FieldLabel
                    htmlFor="batch-dedup-tags"
                    className="cursor-pointer text-xs font-normal text-muted-foreground"
                  >
                    Deduplicate repeated comma tags
                  </FieldLabel>
                </Field>
                <Textarea
                  id="batch-blacklist"
                  rows={2}
                  value={customBlacklistText}
                  onChange={(e) => {
                    setCustomBlacklistText(e.target.value);
                    setCleanPreview(null);
                  }}
                  placeholder="Extra phrases to strip (comma or newline separated), e.g. blue eyes, freckles"
                  className="text-xs"
                />
                <FieldDescription className="text-[11px]">
                  Strips unwanted traits or VLM boilerplate while preserving clean punctuation.
                </FieldDescription>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={
                      !useDefaultBlacklist && parsedCustomPhrases.length === 0 && !deduplicateTags
                    }
                    onClick={() => void handlePreviewClean()}
                  >
                    Preview
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={
                      !useDefaultBlacklist && parsedCustomPhrases.length === 0 && !deduplicateTags
                    }
                    onClick={() => void handleApplyClean()}
                  >
                    Clean Captions
                  </Button>
                </div>
                {cleanPreview && (
                  <Card size="sm" className="bg-muted/30">
                    <CardContent className="space-y-1.5 text-[11px]">
                      <div className="font-medium text-foreground">
                        Will clean {cleanPreview.matched} caption(s)
                      </div>
                      {cleanPreview.samples.slice(0, 3).map((s) => (
                        <div key={s.item_id} className="space-y-0.5 border-t border-border/60 pt-1">
                          <div className="truncate font-medium text-muted-foreground">
                            {s.filename}
                          </div>
                          <div className="line-clamp-2 text-emerald-600 dark:text-emerald-400">
                            {s.after}
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}
              </Field>
            </FieldGroup>
          </TabsContent>

          <TabsContent value="tags" className="space-y-3">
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
                        <ContextMenuItem
                          onClick={() => onToggleTagFilter(active ? null : entry.tag)}
                        >
                          {active ? <X /> : <Filter />}
                          {active ? "Clear Filter" : "Filter Gallery by Term"}
                        </ContextMenuItem>
                        <ContextMenuItem onClick={() => handleSendTagToReplace(entry.tag)}>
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
                          onClick={() => void handleRemoveTagEverywhere(entry.tag)}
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
          </TabsContent>
        </div>
      </ScrollArea>
    </Tabs>
  );
}
