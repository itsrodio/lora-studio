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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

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
  }) => Promise<void>;
}

export function CreateDatasetDialog({ open, onOpenChange, onCreate }: CreateDatasetDialogProps) {
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("");
  const [resolution, setResolution] = useState(1024);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        trigger_word: trigger.trim(),
        target_resolution: resolution,
      });
      setName("");
      setTrigger("");
      setResolution(1024);
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New Dataset Project</DialogTitle>
          <DialogDescription>
            Create a SQLite-backed dataset for Photo LoRA curation.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-dataset-name" className="text-xs">
                Dataset Name
              </FieldLabel>
              <Input
                id="new-dataset-name"
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Portrait Style v1"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="new-dataset-trigger" className="text-xs">
                  Trigger Word (optional)
                </FieldLabel>
                <Input
                  id="new-dataset-trigger"
                  type="text"
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value)}
                  placeholder="e.g. ohwx person"
                />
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
              </Field>
            </div>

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
              <Button type="submit" size="sm" disabled={submitting || !name.trim()}>
                {submitting && <Spinner className="size-3.5" />}
                Create Dataset
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
