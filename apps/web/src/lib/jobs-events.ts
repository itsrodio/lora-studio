export const ACTIVE_JOBS_CHANGED_EVENT = "lora-studio:active-jobs-changed";
export const PROJECT_SUMMARY_CHANGED_EVENT = "lora-studio:project-summary-changed";
export const MODEL_CATALOG_CHANGED_EVENT = "lora-studio:model-catalog-changed";

export interface ProjectSummaryChangedDetail {
  projectId?: string;
}

export function notifyActiveJobsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACTIVE_JOBS_CHANGED_EVENT));
}

export function notifyProjectSummaryChanged(projectId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ProjectSummaryChangedDetail>(PROJECT_SUMMARY_CHANGED_EVENT, {
      detail: { projectId },
    }),
  );
}

export function notifyModelCatalogChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(MODEL_CATALOG_CHANGED_EVENT));
}
