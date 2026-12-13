export const ACTIVE_JOBS_CHANGED_EVENT = "lora-studio:active-jobs-changed";
export const OPEN_AUTOTAG_DETAILS_EVENT = "lora-studio:open-autotag-details";
export const OPEN_AUTOCROP_DETAILS_EVENT = "lora-studio:open-autocrop-details";
export const OPEN_UPSCALE_DETAILS_EVENT = "lora-studio:open-upscale-details";

export function notifyActiveJobsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACTIVE_JOBS_CHANGED_EVENT));
}

export function requestOpenAutotagDetails(datasetId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ datasetId: string }>(OPEN_AUTOTAG_DETAILS_EVENT, {
      detail: { datasetId },
    }),
  );
}

export function requestOpenAutoCropDetails(datasetId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ datasetId: string }>(OPEN_AUTOCROP_DETAILS_EVENT, {
      detail: { datasetId },
    }),
  );
}

export function requestOpenUpscaleDetails(datasetId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ datasetId: string }>(OPEN_UPSCALE_DETAILS_EVENT, {
      detail: { datasetId },
    }),
  );
}
