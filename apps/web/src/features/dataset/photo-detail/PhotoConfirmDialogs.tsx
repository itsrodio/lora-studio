import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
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
  isVideo?: boolean;
  filename: string;
  datasetName: string;
  cropPxW?: number;
  cropPxH?: number;
  confirmApplyCropOpen?: boolean;
  confirmDeleteOpen: boolean;
  unsavedCaptionOpen: boolean;
  savingCaption: boolean;
  onConfirmApplyCropOpenChange?: (open: boolean) => void;
  onConfirmDeleteOpenChange: (open: boolean) => void;
  onCancelUnsavedNav: () => void;
  onDiscardUnsavedNav: () => void;
  onSaveAndContinueNav: () => void;
  onConfirmApplyCrop?: () => void;
  onConfirmDelete: () => void;
}

export function PhotoConfirmDialogs({
  isVideo = false,
  filename,
  datasetName,
  cropPxW = 0,
  cropPxH = 0,
  confirmApplyCropOpen = false,
  confirmDeleteOpen,
  unsavedCaptionOpen,
  savingCaption,
  onConfirmApplyCropOpenChange,
  onConfirmDeleteOpenChange,
  onCancelUnsavedNav,
  onDiscardUnsavedNav,
  onSaveAndContinueNav,
  onConfirmApplyCrop,
  onConfirmDelete,
}: PhotoConfirmDialogsProps) {
  const itemNoun = isVideo ? "clip" : "photo";
  const removeActionLabel = isVideo ? "Remove Clip" : "Remove Photo";

  return (
    <>
      {!isVideo && onConfirmApplyCropOpenChange && onConfirmApplyCrop && (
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
      )}

      <AlertDialog open={confirmDeleteOpen} onOpenChange={onConfirmDeleteOpenChange}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {itemNoun} from dataset?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{filename}&rdquo; and its caption will be removed from &ldquo;
              {datasetName}&rdquo;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="sm" onClick={onConfirmDelete}>
              {removeActionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={unsavedCaptionOpen}
        onOpenChange={(open) => {
          if (!open && !savingCaption) onCancelUnsavedNav();
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Unsaved caption changes</AlertDialogTitle>
            <AlertDialogDescription>
              You have edited the caption for &ldquo;{filename}&rdquo;. Save changes before leaving
              this {itemNoun}?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={savingCaption} onClick={onCancelUnsavedNav}>
              Cancel
            </AlertDialogCancel>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingCaption}
              onClick={onDiscardUnsavedNav}
            >
              Discard
            </Button>
            <AlertDialogAction
              size="sm"
              disabled={savingCaption}
              onClick={(e) => {
                e.preventDefault();
                onSaveAndContinueNav();
              }}
            >
              {savingCaption && <Spinner className="size-3.5" />}
              Save &amp; Continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
