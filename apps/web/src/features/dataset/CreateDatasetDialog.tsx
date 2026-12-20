import { Image } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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

const RESOLUTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "512", label: "512px" },
  { value: "768", label: "768px" },
  { value: "1024", label: "1024px (SDXL / Flux)" },
];

interface CreateDatasetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (payload: {
    name: string;
    trigger_word: string;
    target_resolution: number;
    description: string;
  }) => Promise<void>;
}

export function CreateDatasetDialog({ open, onOpenChange, onCreate }: CreateDatasetDialogProps) {
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("");
  const [resolution, setResolution] = useState(1024);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = Boolean(name.trim() && trigger.trim()) && !submitting;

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
      });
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
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle>New LoRA Project</DialogTitle>
            <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
              <Image className="size-2.5" aria-hidden="true" />
              Image LoRA
            </Badge>
          </div>
          <DialogDescription>
            Create a workspace to curate images, prepare captions, train weights, and export.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <FieldGroup>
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
                placeholder="e.g. Portrait Style v1"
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
                  Default token synced to VLM Auto-Tag, Batch Edit, Export, and Training Studio.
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
                      {RESOLUTION_OPTIONS.find((o) => o.value === String(resolution))?.label ??
                        `${resolution}px`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {RESOLUTION_OPTIONS.map((opt) => (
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
