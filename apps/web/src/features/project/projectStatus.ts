import type { DatasetSummary } from "@/lib/api";

export type ProjectStatus = "training" | "trained" | "ready" | "draft";

export function getProjectStatus(project: DatasetSummary): ProjectStatus {
  if ((project.active_run_count ?? 0) > 0) return "training";
  if ((project.artifact_count ?? 0) > 0) return "trained";
  const activeItems = Math.max(0, project.item_count - project.excluded_count);
  if (activeItems > 0 && project.tagged_count >= activeItems) return "ready";
  return "draft";
}
