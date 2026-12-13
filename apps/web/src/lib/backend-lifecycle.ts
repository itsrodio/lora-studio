import { useCallback, useEffect, useState } from "react";
import { api, getApiBaseUrl, setApiBaseUrl } from "@/lib/api";

export interface BackendLifecycleStatus {
  state: "starting" | "bootstrapping" | "ready" | "error";
  mode: "dev" | "prod" | "web";
  baseUrl: string | null;
  message: string;
  progress: number | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function useBackendLifecycle() {
  const [status, setStatus] = useState<BackendLifecycleStatus>({
    state: "starting",
    mode: isTauriRuntime() ? "prod" : "web",
    baseUrl: getApiBaseUrl(),
    message: "Connecting to LoRA Studio backend...",
    progress: 15,
  });

  const probeHealth = useCallback(async () => {
    try {
      await api.getHealth();
      setStatus((prev) => ({
        ...prev,
        state: "ready",
        baseUrl: getApiBaseUrl(),
        message: "Connected",
        progress: 100,
      }));
      return true;
    } catch {
      return false;
    }
  }, []);

  const retry = useCallback(async () => {
    if (isTauriRuntime()) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const next = await invoke<BackendLifecycleStatus>("restart_backend");
        if (next.baseUrl) setApiBaseUrl(next.baseUrl);
        setStatus(next);
        return;
      } catch {
        // fall through to HTTP probe
      }
    }
    setStatus((prev) => ({
      ...prev,
      state: "starting",
      message: "Reconnecting to backend...",
      progress: 40,
    }));
    const ok = await probeHealth();
    if (!ok) {
      setStatus((prev) => ({
        ...prev,
        state: "error",
        message: "Backend server unreachable. Run `pnpm run dev:backend` on port 8000.",
        progress: null,
      }));
    }
  }, [probeHealth]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    async function init() {
      if (isTauriRuntime()) {
        try {
          const [{ invoke }, { listen }] = await Promise.all([
            import("@tauri-apps/api/core"),
            import("@tauri-apps/api/event"),
          ]);
          const initial = await invoke<BackendLifecycleStatus>("get_backend_status");
          if (active) {
            if (initial.baseUrl) setApiBaseUrl(initial.baseUrl);
            setStatus(initial);
          }
          unlisten = await listen<BackendLifecycleStatus>("backend-status", (event) => {
            if (!active) return;
            if (event.payload.baseUrl) setApiBaseUrl(event.payload.baseUrl);
            setStatus(event.payload);
          });
          return;
        } catch {
          // fallback to direct HTTP probing
        }
      }

      const ok = await probeHealth();
      if (!active) return;
      if (!ok) {
        setStatus({
          state: "error",
          mode: "web",
          baseUrl: getApiBaseUrl(),
          message: "Backend server unreachable. Start it with `pnpm run dev:backend`.",
          progress: null,
        });
      }
    }

    void init();
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [probeHealth]);

  // Keep polling periodically when in error state so starting the backend auto-recovers
  useEffect(() => {
    if (status.state !== "error") return;
    const id = window.setInterval(() => {
      void probeHealth();
    }, 3000);
    return () => window.clearInterval(id);
  }, [status.state, probeHealth]);

  return { status, retry };
}
