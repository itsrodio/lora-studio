import { Eraser, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { BatchPreviewSample, BatchUndoStatus } from "@/lib/api";
import { SEPARATOR_OPTIONS } from "./inspectorUtils";
import type { useInspectorBatchState } from "./useInspectorBatchState";

function BatchPreviewCard({
  title,
  samples,
  showBefore,
}: {
  title: string;
  samples: BatchPreviewSample[];
  showBefore?: boolean;
}) {
  return (
    <Card size="sm" className="bg-muted/30">
      <CardContent className="space-y-1.5 text-[11px]">
        <div className="font-medium text-foreground">{title}</div>
        {samples.slice(0, 3).map((s) => (
          <div key={s.item_id} className="space-y-0.5 border-t border-border/60 pt-1">
            <div className="truncate font-medium text-muted-foreground">{s.filename}</div>
            {showBefore && (
              <div className="line-clamp-2 text-rose-500/90 line-through">{s.before}</div>
            )}
            <div className="line-clamp-2 text-emerald-600 dark:text-emerald-400">{s.after}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

interface InspectorBatchTabProps {
  selectedCount: number;
  totalItemsCount: number;
  undoStatus: BatchUndoStatus;
  onUndoBatch: () => Promise<void>;
  onBatchTrigger: (
    action: "prepend" | "append" | "remove",
    triggerWord: string,
    separator: string,
  ) => Promise<void>;
  batch: ReturnType<typeof useInspectorBatchState>;
}

export function InspectorBatchTab({
  selectedCount,
  totalItemsCount,
  undoStatus,
  onUndoBatch,
  onBatchTrigger,
  batch,
}: InspectorBatchTabProps) {
  const cleanDisabled =
    !batch.useDefaultBlacklist && batch.parsedCustomPhrases.length === 0 && !batch.deduplicateTags;

  return (
    <FieldGroup className="gap-4">
      <Card size="sm" className="bg-muted/30">
        <CardContent className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <div>
            Scope:{" "}
            <span className="font-medium text-foreground">
              {selectedCount > 0 ? `${selectedCount} selected` : `All ${totalItemsCount} image(s)`}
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
          value={batch.batchTrigger}
          onChange={(e) => batch.setBatchTrigger(e.target.value)}
          placeholder="e.g. ohwx woman"
          className="h-8 text-xs"
        />
        <Select
          value={batch.triggerSeparator}
          onValueChange={(v) => {
            if (v) batch.setTriggerSeparator(v);
          }}
        >
          <SelectTrigger className="h-7 text-xs">
            <SelectValue>
              Separator:{" "}
              {SEPARATOR_OPTIONS.find((s) => s.value === batch.triggerSeparator)?.label ??
                batch.triggerSeparator}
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
            disabled={!batch.batchTrigger.trim()}
            onClick={() =>
              void onBatchTrigger("prepend", batch.batchTrigger, batch.triggerSeparator)
            }
          >
            Prepend
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!batch.batchTrigger.trim()}
            onClick={() =>
              void onBatchTrigger("append", batch.batchTrigger, batch.triggerSeparator)
            }
          >
            Append
          </Button>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            disabled={!batch.batchTrigger.trim()}
            onClick={() =>
              void onBatchTrigger("remove", batch.batchTrigger, batch.triggerSeparator)
            }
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
          value={batch.findText}
          onChange={(e) => {
            batch.setFindText(e.target.value);
            batch.setReplacePreview(null);
          }}
          placeholder={
            batch.useRegex ? "Regex pattern, e.g. \\bblue eyes\\b" : "Find text or tag..."
          }
          className="h-8 text-xs font-mono"
        />
        <Input
          type="text"
          aria-label="Replace with"
          value={batch.replaceText}
          onChange={(e) => {
            batch.setReplaceText(e.target.value);
            batch.setReplacePreview(null);
          }}
          placeholder="Replace with (empty to strip)"
          className="h-8 text-xs"
        />
        <div className="flex flex-wrap gap-3 pt-0.5">
          <Field orientation="horizontal" className="w-auto">
            <Checkbox
              id="batch-case-sensitive"
              checked={batch.caseSensitive}
              onCheckedChange={(checked) => {
                batch.setCaseSensitive(checked === true);
                batch.setReplacePreview(null);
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
              checked={batch.useRegex}
              onCheckedChange={(checked) => {
                batch.setUseRegex(checked === true);
                batch.setReplacePreview(null);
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
            disabled={!batch.findText}
            onClick={() => void batch.handlePreviewReplace()}
          >
            Preview
          </Button>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={!batch.findText}
            onClick={() => void batch.handleApplyReplace()}
          >
            Apply Replace
          </Button>
        </div>
        {batch.replacePreview && (
          <BatchPreviewCard
            title={`Matches ${batch.replacePreview.matched} caption(s)`}
            samples={batch.replacePreview.samples}
            showBefore
          />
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
            checked={batch.useDefaultBlacklist}
            onCheckedChange={(c) => {
              batch.setUseDefaultBlacklist(c === true);
              batch.setCleanPreview(null);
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
            checked={batch.deduplicateTags}
            onCheckedChange={(c) => {
              batch.setDeduplicateTags(c === true);
              batch.setCleanPreview(null);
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
          value={batch.customBlacklistText}
          onChange={(e) => {
            batch.setCustomBlacklistText(e.target.value);
            batch.setCleanPreview(null);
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
            disabled={cleanDisabled}
            onClick={() => void batch.handlePreviewClean()}
          >
            Preview
          </Button>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={cleanDisabled}
            onClick={() => void batch.handleApplyClean()}
          >
            Clean Captions
          </Button>
        </div>
        {batch.cleanPreview && (
          <BatchPreviewCard
            title={`Will clean ${batch.cleanPreview.matched} caption(s)`}
            samples={batch.cleanPreview.samples}
          />
        )}
      </Field>
    </FieldGroup>
  );
}
