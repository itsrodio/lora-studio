export type StudioTab = "system" | "datasets" | "training";

const STUDIO_TABS: readonly StudioTab[] = ["system", "datasets", "training"];

export const UI_STORAGE_KEYS = {
  tab: "lora-studio:tab",
  lastRoute: "lora-studio:lastRoute",
  theme: "lora-studio:theme",
  darkMode: "lora-studio:darkMode",
  datasetId: "lora-studio:datasetId",
  datasetItemId: "lora-studio:datasetItemId",
  datasetViewMode: "lora-studio:datasetViewMode",
  datasetInspectorTab: "lora-studio:datasetInspectorTab",
  trainingMode: "lora-studio:trainingMode",
  trainingJobId: "lora-studio:trainingJobId",
  leftSidebarWidth: "lora-studio:leftSidebarWidth",
  leftSidebarOpen: "lora-studio:leftSidebarOpen",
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
