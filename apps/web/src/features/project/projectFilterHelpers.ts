import { getProjectStatus, type ProjectStatus } from "@/features/project/projectStatus";
import type { DatasetSummary } from "@/lib/api";
import { PROJECT_MODALITY_ORDER } from "@/lib/modality-theme";

export type ModalityFilter = "all" | string;
export type StatusFilter = "all" | ProjectStatus;
export type SortOption = "updated" | "created" | "name" | "items" | "runs";

export const STATUS_FILTER_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "training", label: "Training" },
  { value: "trained", label: "LoRA ready" },
  { value: "ready", label: "Ready to train" },
  { value: "draft", label: "Draft" },
];

export const SORT_OPTIONS: readonly { value: SortOption; label: string }[] = [
  { value: "updated", label: "Recently updated" },
  { value: "created", label: "Newest created" },
  { value: "name", label: "Name (A–Z)" },
  { value: "items", label: "Most items" },
  { value: "runs", label: "Most runs" },
];

export function resolveAvailableModalities(datasets: readonly DatasetSummary[]): string[] {
  const result: string[] = [...PROJECT_MODALITY_ORDER];
  const seen = new Set<string>(result);
  for (const ds of datasets) {
    const modality = ds.modality ?? "image";
    if (!seen.has(modality)) {
      seen.add(modality);
      result.push(modality);
    }
  }
  return result;
}

export function countProjectsByModality(
  datasets: readonly DatasetSummary[],
  availableModalities: readonly string[],
): Record<string, number> {
  const counts: Record<string, number> = { all: datasets.length };
  for (const modality of availableModalities) {
    counts[modality] = 0;
  }
  for (const ds of datasets) {
    const modality = ds.modality ?? "image";
    counts[modality] = (counts[modality] ?? 0) + 1;
  }
  return counts;
}

export function countProjectsByStatus(
  datasets: readonly DatasetSummary[],
  modalityFilter: ModalityFilter,
): Record<StatusFilter, number> {
  const counts: Record<StatusFilter, number> = {
    all: 0,
    training: 0,
    trained: 0,
    ready: 0,
    draft: 0,
  };
  for (const ds of datasets) {
    const modality = ds.modality ?? "image";
    if (modalityFilter !== "all" && modality !== modalityFilter) continue;
    counts.all += 1;
    counts[getProjectStatus(ds)] += 1;
  }
  return counts;
}

export function compareProjects(a: DatasetSummary, b: DatasetSummary, sortBy: SortOption): number {
  let primary = 0;
  switch (sortBy) {
    case "created":
      primary = b.created_at.localeCompare(a.created_at);
      break;
    case "name":
      primary = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      break;
    case "items":
      primary = b.item_count - a.item_count;
      break;
    case "runs":
      primary = (b.run_count ?? 0) - (a.run_count ?? 0);
      break;
    case "updated":
    default:
      primary = b.updated_at.localeCompare(a.updated_at);
      break;
  }
  if (primary !== 0) return primary;
  const pinnedDiff = (b.pinned_at ?? "").localeCompare(a.pinned_at ?? "");
  if (pinnedDiff !== 0) return pinnedDiff;
  const updatedDiff = b.updated_at.localeCompare(a.updated_at);
  if (updatedDiff !== 0) return updatedDiff;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

export interface ProjectFilterCriteria {
  search: string;
  modalityFilter: ModalityFilter;
  statusFilter: StatusFilter;
  sortBy: SortOption;
}

export interface FilteredProjectsResult {
  all: DatasetSummary[];
  pinned: DatasetSummary[];
  unpinned: DatasetSummary[];
}

export function filterAndPartitionProjects(
  datasets: readonly DatasetSummary[],
  criteria: ProjectFilterCriteria,
): FilteredProjectsResult {
  const query = criteria.search.trim().toLowerCase();
  const pinned: DatasetSummary[] = [];
  const unpinned: DatasetSummary[] = [];

  for (const ds of datasets) {
    const modality = ds.modality ?? "image";
    if (criteria.modalityFilter !== "all" && modality !== criteria.modalityFilter) continue;
    if (criteria.statusFilter !== "all" && getProjectStatus(ds) !== criteria.statusFilter) continue;
    if (
      query &&
      !(
        ds.name.toLowerCase().includes(query) ||
        ds.trigger_word.toLowerCase().includes(query) ||
        ds.description.toLowerCase().includes(query)
      )
    ) {
      continue;
    }
    if (ds.pinned) {
      pinned.push(ds);
    } else {
      unpinned.push(ds);
    }
  }

  pinned.sort((a, b) => compareProjects(a, b, criteria.sortBy));
  unpinned.sort((a, b) => compareProjects(a, b, criteria.sortBy));

  return {
    all: [...pinned, ...unpinned],
    pinned,
    unpinned,
  };
}
