import { cn } from "cn";
import { AlertCircle } from "lucide-react";
import { useState } from "react";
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
import { getModalityTheme, PROJECT_MODALITY_ORDER } from "@/lib/modality-theme";

const IMAGE_RESOLUTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "512", label: "512px" },
  { value: "768", label: "768px" },
  { value: "1024", label: "1024px (SDXL / Flux)" },
];

const VIDEO_RESOLUTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "480", label: "480px (Wan / LTX Fast)" },
  { value: "720", label: "720px (Wan / Hunyuan HD)" },
  { value: "1024", label: "1024px" },
];

interface CreateDatasetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (payload: {
    name: string;
    trigger_word: string;
    target_resolution: number;
    description: string;
    modality: "image" | "video";
  }) => Promise<void>;
}

export function CreateDatasetDialog({ open, onOpenChange, onCreate }: CreateDatasetDialogProps) {
  const [modality, setModality] = useState<"image" | "video">("image");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [trigger, setTrigger] = useState("");
  const [resolution, setResolution] = useState(1024);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const placeholders = getProjectFormPlaceholders(modality);
  const resolutionOptions =
    modality === "video" ? VIDEO_RESOLUTION_OPTIONS : IMAGE_RESOLUTION_OPTIONS;
  const nameInvalid = nameTouched && !name.trim();
  const triggerError = validateTriggerWord(trigger).error;
  const canSubmit = Boolean(name.trim()) && !triggerError && !submitting;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setNameTouched(false);
    }
    onOpenChange(nextOpen);
  };

  const handleModalityChange = (next: "image" | "video") => {
    if (next === modality) return;
    setModality(next);
    setResolution(next === "video" ? 720 : 1024);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameTouched(true);
      return;
    }
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        trigger_word: trigger.trim(),
        target_resolution: resolution,
        description: description.trim(),
        modality,
      });
      setModality("image");
      setName("");
      setNameTouched(false);
      setTrigger("");
      setResolution(1024);
      setDescription("");
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New LoRA Project</DialogTitle>
          <DialogDescription>
            {modality === "video"
              ? "Create a workspace to curate video clips, caption motion, train weights, and export."
              : "Create a workspace to curate images, prepare captions, train weights, and export."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <FieldGroup>
            <Field>
              <FieldLabel className="text-xs">Project Type</FieldLabel>
              <div className="grid grid-cols-2 gap-2.5">
                {PROJECT_MODALITY_ORDER.map((mod) => {
                  const theme = getModalityTheme(mod);
                  const Icon = theme.icon;
                  const isSelected = modality === mod;
                  return (
                    <button
                      key={mod}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleModalityChange(mod)}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected
                          ? theme.selectorActiveClass
                          : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/40",
                      )}
                    >
                      <Icon
                        className={cn(
                          "mt-0.5 size-4 shrink-0",
                          isSelected ? theme.iconClass : "text-muted-foreground",
                        )}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-semibold">{theme.label}</div>
                        <div className="text-[11px] leading-snug text-muted-foreground">
                          {theme.selectorDescription}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Field>

            <Field data-invalid={nameInvalid || undefined}>
              <FieldLabel htmlFor="new-dataset-name" className="text-xs">
                Project Name
              </FieldLabel>
              <Input
                id="new-dataset-name"
                name="name"
                type="text"
                required
                maxLength={120}
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setNameTouched(true)}
                aria-invalid={nameInvalid}
                aria-describedby={nameInvalid ? "new-dataset-name-error" : undefined}
                placeholder={placeholders.name}
              />
              {nameInvalid && (
                <p
                  id="new-dataset-name-error"
                  role="status"
                  aria-live="polite"
                  className="flex items-start gap-1.5 text-[11px] leading-snug text-destructive"
                >
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>Project name is required.</span>
                </p>
              )}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <TriggerWordField
                id="new-dataset-trigger"
                modality={modality}
                value={trigger}
                onChange={setTrigger}
                disabled={submitting}
              />

              <Field>
                <FieldLabel htmlFor="new-dataset-res" className="text-xs">
                  Target Base Resolution
                </FieldLabel>
                <Select
                  value={String(resolution)}
                  onValueChange={(v) => {
                    if (v) setResolution(Number(v));
                  }}
                >
                  <SelectTrigger id="new-dataset-res" className="w-full">
                    <SelectValue>
                      {resolutionOptions.find((o) => o.value === String(resolution))?.label ??
                        `${resolution}px`}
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
              <FieldLabel htmlFor="new-dataset-description" className="text-xs">
                Description (optional)
              </FieldLabel>
              <Textarea
                id="new-dataset-description"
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
                disabled={submitting}
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!canSubmit}>
                {submitting && <Spinner className="size-3.5" />}
                Create Project
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
