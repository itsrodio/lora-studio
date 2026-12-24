import { useMemo, useState } from "react";
import { ModalityBadge } from "@/components/ModalityBadge";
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
import {
  getProjectFormPlaceholders,
  validateTriggerWord,
} from "@/features/dataset/projectFormHelpers";
import { TriggerWordField } from "@/features/dataset/TriggerWordField";
import type { DatasetSummary, DatasetUpdate } from "@/lib/api";

const BASE_RESOLUTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "512", label: "512px" },
  { value: "768", label: "768px" },
  { value: "1024", label: "1024px (SDXL / Flux)" },
];

export interface PendingImportSetup {
  dataset: DatasetSummary;
  importedCount: number;
  inferredSource: string;
  fromManifest: boolean;
}

interface EditDatasetDialogProps {
  dataset: DatasetSummary | null;
  importSetup?: PendingImportSetup | null;
  focusTrigger?: boolean;
  onClose: () => void;
  onUpdate: (datasetId: string, payload: DatasetUpdate) => Promise<void>;
  onDiscardImport?: (datasetId: string) => Promise<void>;
}

interface EditDatasetFormProps {
  dataset: DatasetSummary;
  isImportSetup: boolean;
  focusTrigger?: boolean;
  onClose: () => void;
  onUpdate: (datasetId: string, payload: DatasetUpdate) => Promise<void>;
  onDiscard?: () => Promise<void>;
  busy: boolean;
  setBusy: (value: boolean) => void;
}

function EditDatasetForm({
  dataset,
  isImportSetup,
  focusTrigger = false,
  onClose,
  onUpdate,
  onDiscard,
  busy,
  setBusy,
}: EditDatasetFormProps) {
  const [name, setName] = useState(dataset.name);
  const [triggerWord, setTriggerWord] = useState(dataset.trigger_word);
  const [targetResolution, setTargetResolution] = useState(dataset.target_resolution);
  const [description, setDescription] = useState(dataset.description);
  const [actionKind, setActionKind] = useState<"save" | "discard" | null>(null);

  const resolutionOptions = useMemo(() => {
    const cur = String(dataset.target_resolution);
    if (BASE_RESOLUTION_OPTIONS.some((o) => o.value === cur)) {
      return BASE_RESOLUTION_OPTIONS;
    }
    return [...BASE_RESOLUTION_OPTIONS, { value: cur, label: `${cur}px` }];
  }, [dataset.target_resolution]);

  const placeholders = getProjectFormPlaceholders(dataset.modality);
  const trimmedName = name.trim();
  const trimmedTrigger = triggerWord.trim();
  const trimmedDescription = description.trim();
  const triggerError = validateTriggerWord(triggerWord).error;
  const hasChanges =
    trimmedName !== dataset.name ||
    trimmedTrigger !== dataset.trigger_word ||
    targetResolution !== dataset.target_resolution ||
    trimmedDescription !== dataset.description;

  const canSave = Boolean(trimmedName) && !triggerError && !busy && (isImportSetup || hasChanges);

  const focusTriggerFirst =
    Boolean(focusTrigger) ||
    (isImportSetup && Boolean(dataset.name.trim()) && !dataset.trigger_word.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setActionKind("save");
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
      setBusy(false);
      setActionKind(null);
    }
  };

  const handleCancelOrDiscard = async () => {
    if (busy) return;
    if (isImportSetup && onDiscard) {
      setBusy(true);
      setActionKind("discard");
      try {
        await onDiscard();
        onClose();
      } catch {
        // toast handled by mutation
      } finally {
        setBusy(false);
        setActionKind(null);
      }
      return;
    }
    onClose();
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
            autoFocus={!focusTriggerFirst}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={placeholders.name}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <TriggerWordField
            id="edit-dataset-trigger"
            modality={dataset.modality}
            value={triggerWord}
            onChange={setTriggerWord}
            autoFocus={focusTriggerFirst}
            disabled={busy}
            helperText="Default token synced to VLM Auto-Tag, Batch Edit, Export, and Training Studio."
          />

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
            placeholder={placeholders.description}
            className="text-xs"
          />
        </Field>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void handleCancelOrDiscard()}
          >
            {actionKind === "discard" && <Spinner className="size-3.5" />}
            {isImportSetup ? "Discard Import" : "Cancel"}
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            {actionKind === "save" && <Spinner className="size-3.5" />}
            {isImportSetup ? "Save & Open Dataset" : "Save Changes"}
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  );
}

export function EditDatasetDialog({
  dataset,
  importSetup,
  focusTrigger = false,
  onClose,
  onUpdate,
  onDiscardImport,
}: EditDatasetDialogProps) {
  const [busy, setBusy] = useState(false);
  const isImportSetup = Boolean(importSetup);

  const handleOpenChange = (open: boolean) => {
    if (open || busy) return;
    if (isImportSetup && dataset && onDiscardImport) {
      setBusy(true);
      void onDiscardImport(dataset.id)
        .then(() => {
          onClose();
        })
        .catch(() => {})
        .finally(() => {
          setBusy(false);
        });
      return;
    }
    onClose();
  };

  return (
    <Dialog open={Boolean(dataset)} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{isImportSetup ? "Complete Collection Setup" : "Edit Dataset Collection"}</span>
            {dataset && <ModalityBadge modality={dataset.modality} />}
          </DialogTitle>
          <DialogDescription>
            {importSetup
              ? `Imported ${importSetup.importedCount} image(s) without complete collection metadata. Confirm the name, trigger word, and target base resolution before opening.`
              : "Update the collection name, trigger word, target resolution, or notes."}
          </DialogDescription>
        </DialogHeader>
        {dataset && (
          <EditDatasetForm
            key={`${dataset.id}:${isImportSetup ? "import" : "edit"}`}
            dataset={dataset}
            isImportSetup={isImportSetup}
            focusTrigger={focusTrigger}
            onClose={onClose}
            onUpdate={onUpdate}
            onDiscard={
              isImportSetup && onDiscardImport ? () => onDiscardImport(dataset.id) : undefined
            }
            busy={busy}
            setBusy={setBusy}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
