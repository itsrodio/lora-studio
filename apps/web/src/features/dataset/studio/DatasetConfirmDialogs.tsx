import { Upload } from "lucide-react";
import type { RefObject } from "react";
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
import type { DatasetSummary } from "@/lib/api";
import { ACCEPTED_MEDIA_TYPES, fromFileList, type UploadFileEntry } from "@/lib/file-drop";

export function DatasetDragOverlay({ activeDatasetName }: { activeDatasetName: string | null }) {
  return (
    <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-background/90 p-6 text-center backdrop-blur-sm">
      <div className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Upload className="size-6" />
      </div>
      <div className="text-sm font-semibold">
        {activeDatasetName
          ? `Drop to import into ${activeDatasetName}`
          : "Drop collection archive or folder to create a new dataset"}
      </div>
      <p className="max-w-sm text-xs text-muted-foreground">
        {activeDatasetName
          ? "Photos, folders, or archives (.zip, .tar.gz) · sidecar .txt captions are imported automatically"
          : "LoRA Studio exports (.zip with manifest), Kohya/HuggingFace packs, or photo folders"}
      </p>
    </div>
  );
}

interface DatasetConfirmDialogsProps {
  activeDatasetName: string | null;
  deleteDatasetTarget: DatasetSummary | null;
  deleteItemTargets: string[] | null;
  fileInputRef: RefObject<HTMLInputElement | null>;
  folderInputRef: RefObject<HTMLInputElement | null>;
  collectionArchiveInputRef: RefObject<HTMLInputElement | null>;
  collectionFolderInputRef: RefObject<HTMLInputElement | null>;
  onDismissDeleteDataset: () => void;
  onConfirmDeleteDataset: () => Promise<void>;
  onDismissDeleteItems: () => void;
  onConfirmDeleteItems: () => Promise<void>;
  onUploadEntries: (entries: UploadFileEntry[]) => Promise<void>;
  onImportCollectionEntries: (entries: UploadFileEntry[]) => Promise<void>;
}

export function DatasetConfirmDialogs({
  activeDatasetName,
  deleteDatasetTarget,
  deleteItemTargets,
  fileInputRef,
  folderInputRef,
  collectionArchiveInputRef,
  collectionFolderInputRef,
  onDismissDeleteDataset,
  onConfirmDeleteDataset,
  onDismissDeleteItems,
  onConfirmDeleteItems,
  onUploadEntries,
  onImportCollectionEntries,
}: DatasetConfirmDialogsProps) {
  const deleteCount = deleteItemTargets?.length ?? 0;

  return (
    <>
      <AlertDialog
        open={Boolean(deleteDatasetTarget)}
        onOpenChange={(open) => {
          if (!open) onDismissDeleteDataset();
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete dataset?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove &ldquo;{deleteDatasetTarget?.name}&rdquo; and its curated
              items from LoRA Studio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void onConfirmDeleteDataset()}
            >
              Delete Dataset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(deleteItemTargets && deleteItemTargets.length > 0)}
        onOpenChange={(open) => {
          if (!open) onDismissDeleteItems();
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {deleteCount} {deleteCount === 1 ? "image" : "images"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCount === 1 ? "This image and its caption" : "These images and their captions"}{" "}
              will be removed from &ldquo;{activeDatasetName}&rdquo;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void onConfirmDeleteItems()}
            >
              Remove {deleteCount === 1 ? "Image" : "Images"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_MEDIA_TYPES}
        multiple
        className="hidden"
        onChange={(e) => {
          void onUploadEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          void onUploadEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={collectionArchiveInputRef}
        type="file"
        accept=".zip,.tar,.tar.gz,.tgz,.tar.bz2,.tbz2,.tar.xz,.txz,.tar.zst,.tzst"
        className="hidden"
        onChange={(e) => {
          void onImportCollectionEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={collectionFolderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          void onImportCollectionEntries(fromFileList(e.target.files));
          e.target.value = "";
        }}
      />
    </>
  );
}
