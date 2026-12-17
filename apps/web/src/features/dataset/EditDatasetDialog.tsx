import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { DatasetSummary, DatasetUpdate } from "@/lib/api";

const BASE_RESOLUTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "512", label: "512px" },
  { value: "768", label: "768px" },
  { value: "1024", label: "1024px (SDXL / Flux)" },
];

interface EditDatasetDialogProps {
  dataset: DatasetSummary | null;
  onClose: () => void;
  onUpdate: (datasetId: string, payload: DatasetUpdate) => Promise<void>;
}

interface EditDatasetFormProps {
  dataset: DatasetSummary;
  onClose: () => void;
  onUpdate: (datasetId: string, payload: DatasetUpdate) => Promise<void>;
}

function EditDatasetForm({ dataset, onClose, onUpdate }: EditDatasetFormProps) {
  const [name, setName] = useState(dataset.name);
  const [triggerWord, setTriggerWord] = useState(dataset.trigger_word);
  const [targetResolution, setTargetResolution] = useState(dataset.target_resolution);
  const [description, setDescription] = useState(dataset.description);
  const [submitting, setSubmitting] = useState(false);

  const resolutionOptions = useMemo(() => {
    const cur = String(dataset.target_resolution);
    if (BASE_RESOLUTION_OPTIONS.some((o) => o.value === cur)) {
      return BASE_RESOLUTION_OPTIONS;
    }
    return [...BASE_RESOLUTION_OPTIONS, { value: cur, label: `${cur}px` }];
  }, [dataset.target_resolution]);

  const trimmedName = name.trim();
  const trimmedTrigger = triggerWord.trim();
  const trimmedDescription = description.trim();
  const hasChanges =
    trimmedName !== dataset.name ||
    trimmedTrigger !== dataset.trigger_word ||
    targetResolution !== dataset.target_resolution ||
    trimmedDescription !== dataset.description;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedName || !hasChanges || submitting) return;
    setSubmitting(true);
    try {
      await onUpdate(dataset.id, {
        name: trimmedName,
        trigger_word: trimmedTrigger,
        target_resolution: targetResolution,
        description: trimmedDescription,
      });
      onClose();
    } catch {
      // toast handled by mutation
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="edit-dataset-name" className="text-xs">
            Dataset Name
          </FieldLabel>
          <Input
            id="edit-dataset-name"
            name="name"
            type="text"
            required
            maxLength={120}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Portrait Style v1"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="edit-dataset-trigger" className="text-xs">
              Trigger Word
            </FieldLabel>
            <Input
              id="edit-dataset-trigger"
              name="trigger_word"
              type="text"
              maxLength={120}
              spellCheck={false}
              value={triggerWord}
              onChange={(e) => setTriggerWord(e.target.value)}
              placeholder="e.g. ohwx person"
            />
            <FieldDescription className="text-[11px]">
              Default token synced to VLM Auto-Tag and Training Studio.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="edit-dataset-res" className="text-xs">
              Target Base Resolution
            </FieldLabel>
            <Select
              value={String(targetResolution)}
              onValueChange={(v) => {
                if (v) setTargetResolution(Number(v));
              }}
            >
              <SelectTrigger id="edit-dataset-res" className="w-full">
                <SelectValue>
                  {resolutionOptions.find((o) => o.value === String(targetResolution))?.label ??
                    `${targetResolution}px`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {resolutionOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription className="text-[11px]">
              Controls aspect-ratio buckets and low-resolution checks.
            </FieldDescription>
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="edit-dataset-description" className="text-xs">
            Description (optional)
          </FieldLabel>
          <Textarea
            id="edit-dataset-description"
            name="description"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Notes about subject, curation rules, or training intent..."
            className="text-xs"
          />
        </Field>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={submitting || !trimmedName || !hasChanges}>
            {submitting && <Spinner className="size-3.5" />}
            Save Changes
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  );
}

export function EditDatasetDialog({ dataset, onClose, onUpdate }: EditDatasetDialogProps) {
  return (
    <Dialog
      open={Boolean(dataset)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit Dataset Collection</DialogTitle>
          <DialogDescription>
            Update the collection name, trigger word, target resolution, or notes.
          </DialogDescription>
        </DialogHeader>
        {dataset && (
          <EditDatasetForm
            key={dataset.id}
            dataset={dataset}
            onClose={onClose}
            onUpdate={onUpdate}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
