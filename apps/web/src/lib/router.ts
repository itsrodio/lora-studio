import { useCallback, useSyncExternalStore } from "react";
import {
  isStudioTab,
  readStoredString,
  type StudioTab,
  UI_STORAGE_KEYS,
  writeStoredString,
} from "@/lib/ui-state";

export type DatasetViewMode = "gallery" | "buckets";

export type StudioRoute =
  | { tab: "system" }
  | {
      tab: "datasets";
      datasetId: string | null;
      itemId: string | null;
      view: DatasetViewMode;
    }
  | {
      tab: "training";
      jobId: string | null;
    };

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parseRoute(pathname: string): StudioRoute | null {
  const cleaned = pathname.replace(/\/+$/, "") || "/";
  if (cleaned === "/") return null;

  const segments = cleaned.slice(1).split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const root = segments[0].toLowerCase();
  if (root === "system") {
    return { tab: "system" };
  }

  if (root === "datasets") {
    const datasetId = segments[1] ? safeDecode(segments[1]) : null;
    if (!datasetId) {
      return { tab: "datasets", datasetId: null, itemId: null, view: "gallery" };
    }
    const sub = segments[2]?.toLowerCase();
    if (!sub) {
      return { tab: "datasets", datasetId, itemId: null, view: "gallery" };
    }
    if (sub === "buckets") {
      return { tab: "datasets", datasetId, itemId: null, view: "buckets" };
    }
    if (sub === "photos" || sub === "items") {
      const itemId = segments[3] ? safeDecode(segments[3]) : null;
      return { tab: "datasets", datasetId, itemId, view: "gallery" };
    }
    // Support shorthand /datasets/:datasetId/:itemId
    return { tab: "datasets", datasetId, itemId: safeDecode(segments[2]), view: "gallery" };
  }

  if (root === "training") {
    const jobId = segments[1] ? safeDecode(segments[1]) : null;
    return { tab: "training", jobId };
  }

  return null;
}

export function formatRoute(route: StudioRoute): string {
  if (route.tab === "system") {
    return "/system";
  }
  if (route.tab === "training") {
    return route.jobId ? `/training/${encodeURIComponent(route.jobId)}` : "/training";
  }
  if (!route.datasetId) {
    return "/datasets";
  }
  const ds = encodeURIComponent(route.datasetId);
  if (route.itemId) {
    return `/datasets/${ds}/photos/${encodeURIComponent(route.itemId)}`;
  }
  if (route.view === "buckets") {
    return `/datasets/${ds}/buckets`;
  }
  return `/datasets/${ds}`;
}

export function routesEqual(a: StudioRoute, b: StudioRoute): boolean {
  return formatRoute(a) === formatRoute(b);
}

function parseLegacyHash(hash: string): StudioRoute | null {
  const normalized = hash.replace(/^#\/?/, "").trim().toLowerCase();
  if (!isStudioTab(normalized)) return null;
  return defaultRouteForTab(normalized);
}

export function defaultRouteForTab(tab: StudioTab): StudioRoute {
  if (tab === "system") return { tab: "system" };
  if (tab === "training") {
    const jobId = readStoredString(UI_STORAGE_KEYS.trainingJobId);
    const mode = readStoredString(UI_STORAGE_KEYS.trainingMode);
    return { tab: "training", jobId: mode === "monitor" && jobId ? jobId : null };
  }
  const datasetId = readStoredString(UI_STORAGE_KEYS.datasetId);
  const storedView = readStoredString(UI_STORAGE_KEYS.datasetViewMode);
  const view: DatasetViewMode = storedView === "buckets" ? "buckets" : "gallery";
  return { tab: "datasets", datasetId, itemId: null, view };
}

export function resolveInitialRoute(): StudioRoute {
  try {
    const fromPath = parseRoute(window.location.pathname);
    if (fromPath) return fromPath;

    const fromHash = parseLegacyHash(window.location.hash);
    if (fromHash) return fromHash;
  } catch {
    // ignore location errors
  }

  const storedRoute = readStoredString(UI_STORAGE_KEYS.lastRoute);
  if (storedRoute) {
    const parsed = parseRoute(storedRoute);
    if (parsed) return parsed;
  }

  const storedTab = readStoredString(UI_STORAGE_KEYS.tab);
  if (isStudioTab(storedTab)) {
    return defaultRouteForTab(storedTab);
  }

  return { tab: "system" };
}

type RouteListener = () => void;
const listeners = new Set<RouteListener>();
let currentRoute: StudioRoute = resolveInitialRoute();

function syncBrowserUrl(route: StudioRoute, replace: boolean): void {
  const targetPath = formatRoute(route);
  writeStoredString(UI_STORAGE_KEYS.lastRoute, targetPath);
  writeStoredString(UI_STORAGE_KEYS.tab, route.tab);
  try {
    const currentPath = `${window.location.pathname}${window.location.hash}`;
    if (currentPath !== targetPath) {
      if (replace) {
        window.history.replaceState(null, "", targetPath);
      } else {
        window.history.pushState(null, "", targetPath);
      }
    }
  } catch {
    // ignore history errors in restricted environments
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function navigateTo(route: StudioRoute, options?: { replace?: boolean }): void {
  const replace = options?.replace ?? false;
  const changed = !routesEqual(currentRoute, route);
  currentRoute = route;
  syncBrowserUrl(route, replace);
  if (changed) {
    notifyListeners();
  }
}

// Normalize initial URL on module load (e.g. `/` or `#datasets` -> `/datasets`)
if (typeof window !== "undefined") {
  syncBrowserUrl(currentRoute, true);
  window.addEventListener("popstate", () => {
    const parsed = parseRoute(window.location.pathname);
    currentRoute = parsed ?? resolveInitialRoute();
    if (!parsed) {
      syncBrowserUrl(currentRoute, true);
    } else {
      writeStoredString(UI_STORAGE_KEYS.lastRoute, formatRoute(currentRoute));
      writeStoredString(UI_STORAGE_KEYS.tab, currentRoute.tab);
    }
    notifyListeners();
  });
}

function subscribeRoute(listener: RouteListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getRouteSnapshot(): StudioRoute {
  return currentRoute;
}

export function useStudioRoute() {
  const route = useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);

  const navigate = useCallback((next: StudioRoute, options?: { replace?: boolean }) => {
    navigateTo(next, options);
  }, []);

  return { route, navigate };
}
