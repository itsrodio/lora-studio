export interface UploadFileEntry {
  file: File;
  relativePath: string;
}

export const ACCEPTED_MEDIA_TYPES =
  "image/*,.zip,.tar,.gz,.tgz,.bz2,.tbz2,.xz,.txz,.zst,.tzst,.txt";

export const ACCEPTED_VIDEO_MEDIA_TYPES =
  "video/*,.mp4,.mov,.mkv,.webm,.m4v,.avi,.zip,.tar,.gz,.tgz,.bz2,.tbz2,.xz,.txz,.zst,.tzst,.txt";

export function acceptedMediaTypesForModality(modality?: "image" | "video"): string {
  return modality === "video" ? ACCEPTED_VIDEO_MEDIA_TYPES : ACCEPTED_MEDIA_TYPES;
}

export { isTauriRuntime } from "@/lib/backend-lifecycle";

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
}

interface WebkitFileSystemFileEntry extends WebkitFileSystemEntry {
  file: (success: (file: File) => void, error?: (err: DOMException) => void) => void;
}

interface WebkitFileSystemDirectoryReader {
  readEntries: (
    success: (entries: WebkitFileSystemEntry[]) => void,
    error?: (err: DOMException) => void,
  ) => void;
}

interface WebkitFileSystemDirectoryEntry extends WebkitFileSystemEntry {
  createReader: () => WebkitFileSystemDirectoryReader;
}

function readAllDirectoryEntries(
  reader: WebkitFileSystemDirectoryReader,
): Promise<WebkitFileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: WebkitFileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(all);
        } else {
          all.push(...batch);
          readBatch();
        }
      }, reject);
    };
    readBatch();
  });
}

async function traverseEntry(
  entry: WebkitFileSystemEntry,
  prefix = "",
): Promise<UploadFileEntry[]> {
  if (entry.isFile) {
    const fileEntry = entry as WebkitFileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    const rel = prefix ? `${prefix}/${file.name}` : file.name;
    return [{ file, relativePath: rel }];
  }

  if (entry.isDirectory) {
    const dirEntry = entry as WebkitFileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = await Promise.all(children.map((child) => traverseEntry(child, nextPrefix)));
    return nested.flat();
  }

  return [];
}

export async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<UploadFileEntry[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: WebkitFileSystemEntry[] = [];

  for (const item of items) {
    if (item.kind !== "file") continue;
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
    };
    const entry = withEntry.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const collected = await Promise.all(entries.map((entry) => traverseEntry(entry)));
    return collected.flat();
  }

  return Array.from(dataTransfer.files ?? []).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
  }));
}

export function fromFileList(fileList: FileList | null): UploadFileEntry[] {
  if (!fileList || fileList.length === 0) return [];
  return Array.from(fileList).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
  }));
}
