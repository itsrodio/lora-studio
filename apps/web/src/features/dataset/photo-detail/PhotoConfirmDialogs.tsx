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

interface PhotoConfirmDialogsProps {
  filename: string;
  datasetName: string;
  cropPxW: number;
  cropPxH: number;
  confirmApplyCropOpen: boolean;
  confirmDeleteOpen: boolean;
  onConfirmApplyCropOpenChange: (open: boolean) => void;
  onConfirmDeleteOpenChange: (open: boolean) => void;
  onConfirmApplyCrop: () => void;
  onConfirmDelete: () => void;
}

export function PhotoConfirmDialogs({
  filename,
  datasetName,
  cropPxW,
  cropPxH,
  confirmApplyCropOpen,
  confirmDeleteOpen,
  onConfirmApplyCropOpenChange,
  onConfirmDeleteOpenChange,
  onConfirmApplyCrop,
  onConfirmDelete,
}: PhotoConfirmDialogsProps) {
  return (
    <>
      <AlertDialog open={confirmApplyCropOpen} onOpenChange={onConfirmApplyCropOpenChange}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently crop image file?</AlertDialogTitle>
            <AlertDialogDescription>
              This will overwrite &ldquo;{filename}&rdquo; on disk to{" "}
              <span className="font-medium text-foreground">
                {cropPxW}×{cropPxH}px
              </span>{" "}
              and cannot be undone. Use &ldquo;Save Crop Frame&rdquo; instead to keep the original
              image intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="sm" onClick={onConfirmApplyCrop}>
              Crop Permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={onConfirmDeleteOpenChange}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove photo from dataset?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{filename}&rdquo; and its caption will be removed from &ldquo;
              {datasetName}&rdquo;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="sm" onClick={onConfirmDelete}>
              Remove Photo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
