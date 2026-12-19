import { useCallback, useSyncExternalStore } from "react";
import type { ProjectStep } from "@/features/project/ProjectStepper";

export type DatasetViewMode = "gallery" | "buckets";
export type { ProjectStep };

export type StudioRoute =
  | { view: "projects" }
  | {
      view: "project";
      projectId: string;
      step: ProjectStep;
      itemId: string | null;
      jobId: string | null;
    };

export function projectRoute(
  projectId: string,
  step: ProjectStep = "data",
  extra?: { itemId?: string | null; jobId?: string | null },
): Extract<StudioRoute, { view: "project" }> {
  return {
    view: "project",
    projectId,
    step,
    itemId: extra?.itemId ?? null,
    jobId: extra?.jobId ?? null,
  };
}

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

  if (root === "projects") {
    const projectId = segments[1] ? safeDecode(segments[1]) : null;
    if (!projectId) return { view: "projects" };

    const stepSeg = segments[2]?.toLowerCase();
    if (!stepSeg || stepSeg === "data") {
      const sub = segments[3]?.toLowerCase();
      if ((sub === "photos" || sub === "items") && segments[4]) {
        return projectRoute(projectId, "data", { itemId: safeDecode(segments[4]) });
      }
      return projectRoute(projectId, "data");
    }
    if (stepSeg === "prepare" || stepSeg === "buckets") {
      return projectRoute(projectId, "prepare");
    }
    if (stepSeg === "train") {
      const jobId = segments[3] ? safeDecode(segments[3]) : null;
      return projectRoute(projectId, "train", { jobId });
    }
    if (stepSeg === "export") {
      return projectRoute(projectId, "export");
    }
    return projectRoute(projectId, "data");
  }

  // Legacy aliases
  if (root === "datasets") {
    const datasetId = segments[1] ? safeDecode(segments[1]) : null;
    if (!datasetId) return { view: "projects" };
    const sub = segments[2]?.toLowerCase();
    if (!sub) return projectRoute(datasetId, "data");
    if (sub === "buckets") return projectRoute(datasetId, "prepare");
    if (sub === "photos" || sub === "items") {
      const itemId = segments[3] ? safeDecode(segments[3]) : null;
      return projectRoute(datasetId, "data", { itemId });
    }
    return projectRoute(datasetId, "data", { itemId: safeDecode(segments[2]) });
  }

  if (root === "training") {
    return { view: "projects" };
  }

  return null;
}

export function formatRoute(route: StudioRoute): string {
  if (route.view === "projects") {
    return "/projects";
  }
  const id = encodeURIComponent(route.projectId);
  if (route.step === "data") {
    return route.itemId
      ? `/projects/${id}/data/photos/${encodeURIComponent(route.itemId)}`
      : `/projects/${id}/data`;
  }
  if (route.step === "prepare") {
    return `/projects/${id}/prepare`;
  }
  if (route.step === "train") {
    return route.jobId
      ? `/projects/${id}/train/${encodeURIComponent(route.jobId)}`
      : `/projects/${id}/train`;
  }
  return `/projects/${id}/export`;
}

export function routesEqual(a: StudioRoute, b: StudioRoute): boolean {
  return formatRoute(a) === formatRoute(b);
}

export function resolveInitialRoute(): StudioRoute {
  try {
    const fromPath = parseRoute(window.location.pathname);
    if (fromPath) {
      return fromPath;
    }
  } catch {
    // ignore location errors
  }
  return { view: "projects" };
}

type RouteListener = () => void;
const listeners = new Set<RouteListener>();
let currentRoute: StudioRoute = resolveInitialRoute();

function syncBrowserUrl(route: StudioRoute, replace: boolean): void {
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

// Normalize initial URL on module load (e.g. `/`, `/datasets`, `/system` -> `/projects`)
if (typeof window !== "undefined") {
  syncBrowserUrl(currentRoute, true);
  window.addEventListener("popstate", () => {
    const parsed = parseRoute(window.location.pathname);
    currentRoute = parsed ?? resolveInitialRoute();
    if (!parsed) {
      syncBrowserUrl(currentRoute, true);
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
