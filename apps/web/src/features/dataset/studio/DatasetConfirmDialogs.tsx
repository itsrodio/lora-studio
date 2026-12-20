import { Upload } from "lucide-react";
import type { ReactNode, RefObject } from "react";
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
import { CreateDatasetDialog } from "@/features/dataset/CreateDatasetDialog";
import { EditDatasetDialog, type PendingImportSetup } from "@/features/dataset/EditDatasetDialog";
import type { DatasetSummary, DatasetUpdate } from "@/lib/api";
import { acceptedMediaTypesForModality, fromFileList, type UploadFileEntry } from "@/lib/file-drop";

export function DatasetDragOverlay({
  activeDatasetName,
  modality = "image",
}: {
  activeDatasetName: string | null;
  modality?: "image" | "video";
}) {
  const isVideo = modality === "video";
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
          ? isVideo
            ? "Video clips (.mp4, .mov, .mkv, .webm), folders, or archives (.zip, .tar.gz) · sidecar .txt captions are imported automatically"
            : "Photos, folders, or archives (.zip, .tar.gz) · sidecar .txt captions are imported automatically"
          : "LoRA Studio exports (.zip with manifest), Kohya/HuggingFace packs, or photo folders"}
      </p>
    </div>
  );
}

interface DatasetConfirmDialogsProps {
  activeDatasetName: string | null;
  activeDatasetModality?: "image" | "video";
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onCreateDataset: (payload: {
    name: string;
    trigger_word: string;
    target_resolution: number;
    description: string;
    modality: "image" | "video";
  }) => Promise<void>;
  editDatasetTarget: DatasetSummary | null;
  onDismissEditDataset: () => void;
  onUpdateDataset: (datasetId: string, payload: DatasetUpdate) => Promise<void>;
  pendingImportSetup: PendingImportSetup | null;
  onDismissPendingImportSetup: () => void;
  onCompleteImportSetup: (
    datasetId: string,
    payload: DatasetUpdate,
    importedCount: number,
  ) => Promise<void>;
  onDiscardImportSetup: (datasetId: string) => Promise<void>;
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
  children?: ReactNode;
}

export function DatasetConfirmDialogs({
  activeDatasetName,
  activeDatasetModality = "image",
  createOpen,
  onCreateOpenChange,
  onCreateDataset,
  editDatasetTarget,
  onDismissEditDataset,
  onUpdateDataset,
  pendingImportSetup,
  onDismissPendingImportSetup,
  onCompleteImportSetup,
  onDiscardImportSetup,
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
  children,
}: DatasetConfirmDialogsProps) {
  const deleteCount = deleteItemTargets?.length ?? 0;
  const isVideo = activeDatasetModality === "video";
  const singularItem = isVideo ? "clip" : "image";
  const pluralItem = isVideo ? "clips" : "images";
  const singularCap = isVideo ? "Clip" : "Image";
  const pluralCap = isVideo ? "Clips" : "Images";

  return (
    <>
      <CreateDatasetDialog
        open={createOpen}
        onOpenChange={onCreateOpenChange}
        onCreate={onCreateDataset}
      />

      <EditDatasetDialog
        dataset={pendingImportSetup ? pendingImportSetup.dataset : editDatasetTarget}
        importSetup={pendingImportSetup}
        onClose={pendingImportSetup ? onDismissPendingImportSetup : onDismissEditDataset}
        onUpdate={
          pendingImportSetup
            ? (id, payload) => onCompleteImportSetup(id, payload, pendingImportSetup.importedCount)
            : onUpdateDataset
        }
        onDiscardImport={pendingImportSetup ? onDiscardImportSetup : undefined}
      />

      <AlertDialog
        open={Boolean(deleteDatasetTarget)}
        onOpenChange={(open) => {
          if (!open) onDismissDeleteDataset();
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete project?</AlertDialogTitle>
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
              Delete Project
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
              Remove {deleteCount} {deleteCount === 1 ? singularItem : pluralItem}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCount === 1
                ? `This ${singularItem} and its caption`
                : `These ${pluralItem} and their captions`}{" "}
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
              Remove {deleteCount === 1 ? singularCap : pluralCap}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <input
        ref={fileInputRef}
        type="file"
        accept={acceptedMediaTypesForModality(activeDatasetModality)}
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
      {children}
    </>
  );
}
