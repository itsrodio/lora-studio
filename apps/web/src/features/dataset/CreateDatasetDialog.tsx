import { cn } from "cn";
import { Film, Image } from "lucide-react";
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
  const [trigger, setTrigger] = useState("");
  const [resolution, setResolution] = useState(1024);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const resolutionOptions =
    modality === "video" ? VIDEO_RESOLUTION_OPTIONS : IMAGE_RESOLUTION_OPTIONS;
  const canSubmit = Boolean(name.trim() && trigger.trim()) && !submitting;

  const handleModalityChange = (next: "image" | "video") => {
    if (next === modality) return;
    setModality(next);
    setResolution(next === "video" ? 720 : 1024);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setTrigger("");
      setResolution(1024);
      setDescription("");
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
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
                <button
                  type="button"
                  aria-pressed={modality === "image"}
                  onClick={() => handleModalityChange("image")}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    modality === "image"
                      ? "border-primary bg-primary/10 ring-1 ring-primary"
                      : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/40",
                  )}
                >
                  <Image
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      modality === "image" ? "text-primary" : "text-muted-foreground",
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold">Image LoRA</div>
                    <div className="text-[11px] leading-snug text-muted-foreground">
                      Photos for SDXL / Flux / SD3.5
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  aria-pressed={modality === "video"}
                  onClick={() => handleModalityChange("video")}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    modality === "video"
                      ? "border-violet-500 bg-violet-500/10 ring-1 ring-violet-500"
                      : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/40",
                  )}
                >
                  <Film
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      modality === "video" ? "text-violet-500" : "text-muted-foreground",
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold">Video LoRA</div>
                    <div className="text-[11px] leading-snug text-muted-foreground">
                      Video clips for Wan / LTX / Hunyuan
                    </div>
                  </div>
                </button>
              </div>
            </Field>

            <Field>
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
                placeholder={
                  modality === "video" ? "e.g. Cinema Pan Motion v1" : "e.g. Portrait Style v1"
                }
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="new-dataset-trigger" className="text-xs">
                  Trigger Word
                </FieldLabel>
                <Input
                  id="new-dataset-trigger"
                  name="trigger_word"
                  type="text"
                  required
                  maxLength={120}
                  spellCheck={false}
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value)}
                  placeholder="e.g. ohwx person"
                />
                <FieldDescription className="text-[11px]">
                  Default token synced to captions, export, and Training Studio.
                </FieldDescription>
              </Field>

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
                placeholder="Notes about subject, curation rules, or training intent..."
                className="text-xs"
              />
            </Field>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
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
