export const ACTIVE_JOBS_CHANGED_EVENT = "lora-studio:active-jobs-changed";

export function notifyActiveJobsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACTIVE_JOBS_CHANGED_EVENT));
}
