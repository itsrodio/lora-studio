export type StudioTab = "datasets" | "training";

const STUDIO_TABS: readonly StudioTab[] = ["datasets", "training"];

export const UI_STORAGE_KEYS = {
  tab: "lora-studio:tab",
  lastRoute: "lora-studio:lastRoute",
  projectsModalityFilter: "lora-studio:projectsModalityFilter",
  theme: "lora-studio:theme",
  darkMode: "lora-studio:darkMode",
  datasetId: "lora-studio:datasetId",
  datasetItemId: "lora-studio:datasetItemId",
  datasetViewMode: "lora-studio:datasetViewMode",
  datasetInspectorTab: "lora-studio:datasetInspectorTab",
  galleryDisplayMode: "lora-studio:galleryDisplayMode",
  galleryAspectMode: "lora-studio:galleryAspectMode",
  galleryTileSizeImage: "lora-studio:galleryTileSizeImage",
  galleryTileSizeVideo: "lora-studio:galleryTileSizeVideo",
  trainingMode: "lora-studio:trainingMode",
  trainingJobId: "lora-studio:trainingJobId",
  rightInspectorWidth: "lora-studio:rightInspectorWidth",
  rightInspectorOpen: "lora-studio:rightInspectorOpen",
  autoCheckUpdates: "lora-studio:autoCheckUpdates",
  lastUpdateCheckAt: "lora-studio:lastUpdateCheckAt",
  closeToTray: "lora-studio:closeToTray",
} as const;

export function isStudioTab(value: unknown): value is StudioTab {
  return typeof value === "string" && (STUDIO_TABS as readonly string[]).includes(value);
}

export function readStoredString(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredString(key: string, value: string | null): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors (e.g. restricted webview or quota exceeded)
  }
}

export function readStoredEnum<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = readStoredString(key);
  if (raw !== null && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return fallback;
}

export function readStoredBoolean(key: string, fallback: boolean): boolean {
  const raw = readStoredString(key);
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

export function writeStoredBoolean(key: string, value: boolean): void {
  writeStoredString(key, value ? "true" : "false");
}

export function readStoredNumber(key: string, min: number, max: number, fallback: number): number {
  const raw = readStoredString(key);
  if (raw === null) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function writeStoredNumber(key: string, value: number): void {
  writeStoredString(key, String(Math.round(value)));
}
