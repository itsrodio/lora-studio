import { useCallback, useSyncExternalStore } from "react";
import { isStudioTab, type StudioTab } from "@/lib/ui-state";

export type DatasetViewMode = "gallery" | "buckets";

export type StudioRoute =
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

const initialLegacySystemRoute = (() => {
  if (typeof window === "undefined") return false;
  try {
    const cleaned = window.location.pathname.replace(/\/+$/, "").toLowerCase();
    const hash = window.location.hash.replace(/^#\/?/, "").trim().toLowerCase();
    return cleaned === "/system" || hash === "system";
  } catch {
    return false;
  }
})();

export function hadInitialLegacySystemRoute(): boolean {
  return initialLegacySystemRoute;
}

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

let sessionDatasetsRoute: Extract<StudioRoute, { tab: "datasets" }> = {
  tab: "datasets",
  datasetId: null,
  itemId: null,
  view: "gallery",
};

let sessionTrainingRoute: Extract<StudioRoute, { tab: "training" }> = {
  tab: "training",
  jobId: null,
};

function rememberSessionRoute(route: StudioRoute): void {
  if (route.tab === "datasets") {
    sessionDatasetsRoute = route;
  } else if (route.tab === "training") {
    sessionTrainingRoute = route;
  }
}

export function defaultRouteForTab(tab: StudioTab): StudioRoute {
  if (tab === "training") return sessionTrainingRoute;
  return sessionDatasetsRoute;
}

export function resolveInitialRoute(): StudioRoute {
  try {
    const fromPath = parseRoute(window.location.pathname);
    if (fromPath) {
      rememberSessionRoute(fromPath);
      return fromPath;
    }

    const fromHash = parseLegacyHash(window.location.hash);
    if (fromHash) {
      rememberSessionRoute(fromHash);
      return fromHash;
    }
  } catch {
    // ignore location errors
  }

  return { tab: "datasets", datasetId: null, itemId: null, view: "gallery" };
}

type RouteListener = () => void;
const listeners = new Set<RouteListener>();
let currentRoute: StudioRoute = resolveInitialRoute();

function syncBrowserUrl(route: StudioRoute, replace: boolean): void {
  rememberSessionRoute(route);
  const targetPath = formatRoute(route);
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

// Normalize initial URL on module load (e.g. `/` or `/system` -> `/datasets`)
if (typeof window !== "undefined") {
  syncBrowserUrl(currentRoute, true);
  window.addEventListener("popstate", () => {
    const parsed = parseRoute(window.location.pathname);
    currentRoute = parsed ?? resolveInitialRoute();
    if (!parsed) {
      syncBrowserUrl(currentRoute, true);
    } else {
      rememberSessionRoute(currentRoute);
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
