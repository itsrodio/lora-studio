import type { Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { isTauriRuntime } from "@/lib/backend-lifecycle";
import {
  readStoredBoolean,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredBoolean,
  writeStoredString,
} from "@/lib/ui-state";

export type UpdateStatus =
  | "idle"
  | "unsupported"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready-to-restart"
  | "error";

export interface AvailableUpdateInfo {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export interface AppUpdaterState {
  supported: boolean;
  appVersion: string;
  status: UpdateStatus;
  autoCheckUpdates: boolean;
  lastCheckedAt: string | null;
  availableUpdate: AvailableUpdateInfo | null;
  downloadProgress: UpdateDownloadProgress | null;
  error: string | null;
  setAutoCheckUpdates: (enabled: boolean) => void;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;
  restartToApply: () => Promise<void>;
}

interface UseAppUpdaterOptions {
  fallbackVersion?: string | null;
  onOpenUpdatesSettings?: () => void;
}

function formatUpdaterError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (!raw || raw === "[object Object]") {
    return "Unable to check for updates right now.";
  }
  return raw;
}

export function useAppUpdater({
  fallbackVersion,
  onOpenUpdatesSettings,
}: UseAppUpdaterOptions = {}): AppUpdaterState {
  const supported = isTauriRuntime();
  const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
  const appVersion = desktopVersion ?? fallbackVersion ?? "0.1.0";
  const [status, setStatus] = useState<UpdateStatus>(supported ? "idle" : "unsupported");
  const [autoCheckUpdates, setAutoCheckUpdatesState] = useState<boolean>(() =>
    readStoredBoolean(UI_STORAGE_KEYS.autoCheckUpdates, true),
  );
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(() =>
    readStoredString(UI_STORAGE_KEYS.lastUpdateCheckAt),
  );
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingUpdateRef = useRef<Update | null>(null);
  const inFlightRef = useRef(false);
  const autoCheckedOnBootRef = useRef(false);
  const onOpenUpdatesRef = useRef(onOpenUpdatesSettings);

  useEffect(() => {
    onOpenUpdatesRef.current = onOpenUpdatesSettings;
  }, [onOpenUpdatesSettings]);

  // Read real desktop version from Tauri app metadata
  useEffect(() => {
    if (!supported) return;
    let active = true;
    import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then((version) => {
        if (active && version) {
          setDesktopVersion(version);
        }
      })
      .catch(() => {
        // Keep fallback version
      });
    return () => {
      active = false;
    };
  }, [supported]);

  // Clean up any held updater resource on unmount
  useEffect(() => {
    return () => {
      const handle = pendingUpdateRef.current;
      pendingUpdateRef.current = null;
      if (handle) {
        void handle.close().catch(() => {});
      }
    };
  }, []);

  const setAutoCheckUpdates = useCallback((enabled: boolean) => {
    setAutoCheckUpdatesState(enabled);
    writeStoredBoolean(UI_STORAGE_KEYS.autoCheckUpdates, enabled);
  }, []);

  const checkForUpdates = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (!supported) {
        setStatus("unsupported");
        return;
      }
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      setError(null);
      setDownloadProgress(null);
      if (!silent) {
        setStatus("checking");
      }

      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check();

        const checkedAt = new Date().toISOString();
        setLastCheckedAt(checkedAt);
        writeStoredString(UI_STORAGE_KEYS.lastUpdateCheckAt, checkedAt);

        const prev = pendingUpdateRef.current;
        if (prev && prev !== update) {
          void prev.close().catch(() => {});
        }
        pendingUpdateRef.current = update;

        if (update) {
          setAvailableUpdate({
            version: update.version,
            currentVersion: update.currentVersion,
            date: update.date,
            body: update.body,
          });
          setStatus("available");

          if (silent) {
            toast.info(`LoRA Studio v${update.version} is available`, {
              description: "Open Studio Settings → Updates to download and install.",
              action: onOpenUpdatesRef.current
                ? {
                    label: "View update",
                    onClick: () => onOpenUpdatesRef.current?.(),
                  }
                : undefined,
            });
          }
        } else {
          setAvailableUpdate(null);
          setStatus("up-to-date");
        }
      } catch (err) {
        const message = formatUpdaterError(err);
        if (!silent) {
          setError(message);
          setStatus("error");
        }
      } finally {
        inFlightRef.current = false;
      }
    },
    [supported],
  );

  // Run one silent check shortly after startup when auto-check is enabled
  useEffect(() => {
    if (!supported || !autoCheckUpdates || autoCheckedOnBootRef.current) return;

    const timer = window.setTimeout(() => {
      autoCheckedOnBootRef.current = true;
      void checkForUpdates({ silent: true });
    }, 3500);

    return () => {
      window.clearTimeout(timer);
    };
  }, [supported, autoCheckUpdates, checkForUpdates]);

  const installUpdate = useCallback(async () => {
    const update = pendingUpdateRef.current;
    if (!supported || !update || inFlightRef.current) return;

    inFlightRef.current = true;
    setError(null);
    setStatus("downloading");
    setDownloadProgress({ downloaded: 0, total: null, percent: null });

    let downloaded = 0;
    let total: number | null = null;

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          downloaded = 0;
          setDownloadProgress({
            downloaded: 0,
            total,
            percent: total && total > 0 ? 0 : null,
          });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const percent =
            total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
          setDownloadProgress({ downloaded, total, percent });
        } else if (event.event === "Finished") {
          setDownloadProgress({
            downloaded: total ?? downloaded,
            total,
            percent: 100,
          });
        }
      });

      setStatus("ready-to-restart");
      toast.success(`Update v${update.version} installed`, {
        description: "Restart LoRA Studio to finish applying the update.",
      });
    } catch (err) {
      const message = formatUpdaterError(err);
      setError(message);
      setStatus("error");
      toast.error("Failed to install update", { description: message });
    } finally {
      inFlightRef.current = false;
    }
  }, [supported]);

  const restartToApply = useCallback(async () => {
    if (!supported) return;
    try {
      await api.stopActiveTasks().catch(() => {
        // Proceed with restart even if backend is unreachable
      });
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("restart_app");
    } catch (err) {
      const message = formatUpdaterError(err);
      toast.error("Failed to restart LoRA Studio", { description: message });
    }
  }, [supported]);

  return {
    supported,
    appVersion,
    status,
    autoCheckUpdates,
    lastCheckedAt,
    availableUpdate,
    downloadProgress,
    error,
    setAutoCheckUpdates,
    checkForUpdates,
    installUpdate,
    restartToApply,
  };
}
