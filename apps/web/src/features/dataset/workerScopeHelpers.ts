import type { DatasetItem } from "@/lib/api";

export function filterWorkerScopeItems(
  items: DatasetItem[],
  onlySelected: boolean,
  selectedIds: string[],
): DatasetItem[] {
  const active = items.filter((it) => it.status !== "excluded");
  if (!onlySelected || selectedIds.length === 0) return active;
  const selectedSet = new Set(selectedIds);
  return active.filter((it) => selectedSet.has(it.id));
}
