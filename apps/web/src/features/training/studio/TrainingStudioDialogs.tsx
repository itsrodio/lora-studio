import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { YamlCodeBlock } from "@/features/training/YamlCodeBlock";
import type { TrainingJob, YamlPreviewResponse } from "@/lib/api";

interface TrainingStudioDialogsProps {
  yamlOpen: boolean;
  onYamlOpenChange: (open: boolean) => void;
  yamlPreview: YamlPreviewResponse | null;
  deleteJobTarget: TrainingJob | null;
  onCloseDeleteDialog: () => void;
  onConfirmDeleteJob: () => void;
}

export function TrainingStudioDialogs({
  yamlOpen,
  onYamlOpenChange,
  yamlPreview,
  deleteJobTarget,
  onCloseDeleteDialog,
  onConfirmDeleteJob,
}: TrainingStudioDialogsProps) {
  return (
    <>
      {/* YAML Preview Modal */}
      <Dialog open={yamlOpen} onOpenChange={onYamlOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>ostris/ai-toolkit YAML Preview</DialogTitle>
            <DialogDescription>
              Auto-generated from your Pydantic training configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(yamlPreview?.warnings ?? []).length > 0 && (
              <Alert className="border-amber-500/30 bg-amber-500/10">
                <AlertTriangle className="text-amber-500 dark:text-amber-400" />
                <AlertDescription className="space-y-1 text-xs text-amber-600 dark:text-amber-300">
                  {(yamlPreview?.warnings ?? []).map((w) => (
                    <div key={w}>• {w}</div>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            <YamlCodeBlock value={yamlPreview?.yaml_content ?? ""} className="max-h-[60vh]" />
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Run */}
      <AlertDialog
        open={Boolean(deleteJobTarget)}
        onOpenChange={(open) => {
          if (!open) onCloseDeleteDialog();
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete training run?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove &ldquo;{deleteJobTarget?.name}&rdquo; and its run history from LoRA
              Studio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="sm" onClick={onConfirmDeleteJob}>
              Delete Run
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
