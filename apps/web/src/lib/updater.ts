import type { Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, resolveApiUrl, type HeadlessUpdateStatus } from "@/lib/api";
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

export type UpdaterMode = "desktop" | "headless" | "web";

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
  mode: UpdaterMode;
  supported: boolean;
  canInstall: boolean;
  unsupportedReason: string | null;
  statusMessage: string | null;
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
  backendReady?: boolean;
  onOpenUpdatesSettings?: () => void;
}

function formatUpdaterError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (!raw || raw === "[object Object]") {
    return "Unable to check for updates right now.";
  }
  return raw;
}

function mapHeadlessStatus(res: HeadlessUpdateStatus): UpdateStatus {
  if (res.status === "syncing") return "downloading";
  if (res.status === "restarting") return "ready-to-restart";
  return res.status;
}

export function useAppUpdater({
  fallbackVersion,
  backendReady = true,
  onOpenUpdatesSettings,
}: UseAppUpdaterOptions = {}): AppUpdaterState {
  const isDesktop = isTauriRuntime();
  const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
  const [headlessSupported, setHeadlessSupported] = useState<boolean>(!isDesktop);
  const [headlessCanInstall, setHeadlessCanInstall] = useState<boolean>(false);
  const [unsupportedReason, setUnsupportedReason] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const appVersion = desktopVersion ?? fallbackVersion ?? "0.1.0";
  const [status, setStatus] = useState<UpdateStatus>("idle");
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
  const sseRef = useRef<EventSource | null>(null);
  const inFlightRef = useRef(false);
  const autoCheckedOnBootRef = useRef(false);
  const onOpenUpdatesRef = useRef(onOpenUpdatesSettings);

  useEffect(() => {
    onOpenUpdatesRef.current = onOpenUpdatesSettings;
  }, [onOpenUpdatesSettings]);

  const closeHeadlessStream = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
  }, []);

  const applyHeadlessSnapshot = useCallback(
    (snap: HeadlessUpdateStatus, { silent = false }: { silent?: boolean } = {}) => {
      setHeadlessSupported(snap.supported);
      setHeadlessCanInstall(snap.can_install);
      setUnsupportedReason(snap.unsupported_reason ?? null);
      setStatusMessage(snap.message || null);
      if (snap.last_checked_at) {
        setLastCheckedAt(snap.last_checked_at);
        writeStoredString(UI_STORAGE_KEYS.lastUpdateCheckAt, snap.last_checked_at);
      }

      const mapped = mapHeadlessStatus(snap);
      if (!silent || mapped !== "error") {
        setStatus(mapped);
        setError(snap.error ?? null);
      }

      if (snap.available_version) {
        setAvailableUpdate({
          version: snap.available_version,
          currentVersion: snap.current_version || appVersion,
          date: snap.release_date ?? undefined,
          body: snap.release_notes ?? undefined,
        });
      } else if (mapped === "up-to-date") {
        setAvailableUpdate(null);
      }

      if (snap.status === "downloading" || snap.status === "syncing") {
        setDownloadProgress({
          downloaded: snap.downloaded_bytes ?? 0,
          total: snap.total_bytes ?? null,
          percent: snap.progress_pct ?? null,
        });
      } else if (snap.status === "ready-to-restart") {
        setDownloadProgress(null);
      }
    },
    [appVersion],
  );

  // Read real desktop version from Tauri metadata or initial headless updater status
  useEffect(() => {
    let active = true;
    if (isDesktop) {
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
    } else {
      if (!backendReady) {
        return;
      }
      api
        .getHeadlessUpdateStatus()
        .then((snap) => {
          if (!active) return;
          if (snap.current_version) {
            setDesktopVersion(snap.current_version);
          }
          applyHeadlessSnapshot(snap, { silent: true });
        })
        .catch(() => {
          if (active) {
            setHeadlessSupported(false);
            setStatus("unsupported");
          }
        });
    }
    return () => {
      active = false;
    };
  }, [isDesktop, backendReady, applyHeadlessSnapshot]);

  // Clean up held Tauri updater handle and SSE stream on unmount
  useEffect(() => {
    return () => {
      closeHeadlessStream();
      const handle = pendingUpdateRef.current;
      pendingUpdateRef.current = null;
      if (handle) {
        void handle.close().catch(() => {});
      }
    };
  }, [closeHeadlessStream]);

  const setAutoCheckUpdates = useCallback((enabled: boolean) => {
    setAutoCheckUpdatesState(enabled);
    writeStoredBoolean(UI_STORAGE_KEYS.autoCheckUpdates, enabled);
  }, []);

  const notifyUpdateAvailable = useCallback((version: string, isHeadless: boolean) => {
    toast.info(`LoRA Studio v${version} is available`, {
      description: isHeadless
        ? "Open Studio Settings → Updates to update the headless server."
        : "Open Studio Settings → Updates to download and install.",
      action: onOpenUpdatesRef.current
        ? {
            label: "View update",
            onClick: () => onOpenUpdatesRef.current?.(),
          }
        : undefined,
    });
  }, []);

  const checkForUpdates = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (inFlightRef.current) return;
      if (!isDesktop && !headlessSupported) {
        setStatus("unsupported");
        return;
      }

      inFlightRef.current = true;
      setError(null);
      setDownloadProgress(null);
      if (!silent) {
        setStatus("checking");
      }

      try {
        if (isDesktop) {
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
              notifyUpdateAvailable(update.version, false);
            }
          } else {
            setAvailableUpdate(null);
            setStatus("up-to-date");
          }
        } else {
          const snap = await api.checkHeadlessUpdate();
          applyHeadlessSnapshot(snap, { silent });
          if (silent && snap.status === "available" && snap.available_version) {
            notifyUpdateAvailable(snap.available_version, true);
          }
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
    [isDesktop, headlessSupported, applyHeadlessSnapshot, notifyUpdateAvailable],
  );

  const supported = isDesktop || headlessSupported;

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
    if (inFlightRef.current) return;

    if (!isDesktop) {
      if (!headlessCanInstall) return;
      inFlightRef.current = true;
      setError(null);
      setStatus("downloading");
      setDownloadProgress({ downloaded: 0, total: null, percent: 0 });

      try {
        const initial = await api.installHeadlessUpdate();
        applyHeadlessSnapshot(initial);
        closeHeadlessStream();

        const es = new EventSource(resolveApiUrl("/api/system/update/stream"));
        sseRef.current = es;
        es.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data) as {
              type: string;
              status?: HeadlessUpdateStatus;
            };
            if (!msg.status) return;
            applyHeadlessSnapshot(msg.status);
            if (msg.type === "done" || msg.status.status === "ready-to-restart") {
              es.close();
              sseRef.current = null;
              inFlightRef.current = false;
              toast.success(`Update v${msg.status.available_version ?? ""} installed`.trim(), {
                description: "Restart LoRA Studio to finish applying the update.",
              });
            } else if (msg.type === "error" || msg.status.status === "error") {
              es.close();
              sseRef.current = null;
              inFlightRef.current = false;
              toast.error("Failed to install update", {
                description: msg.status.error ?? msg.status.message,
              });
            }
          } catch {
            // ignore keepalive frames
          }
        };
        es.onerror = () => {
          es.close();
          sseRef.current = null;
          inFlightRef.current = false;
        };
      } catch (err) {
        inFlightRef.current = false;
        const message = formatUpdaterError(err);
        setError(message);
        setStatus("error");
        toast.error("Failed to install update", { description: message });
      }
      return;
    }

    const update = pendingUpdateRef.current;
    if (!update) return;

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
  }, [isDesktop, headlessCanInstall, applyHeadlessSnapshot, closeHeadlessStream]);

  const restartToApply = useCallback(async () => {
    try {
      await api.stopActiveTasks().catch(() => {
        // Proceed with restart even if backend is unreachable
      });
      if (isDesktop) {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("restart_app");
        return;
      }
      if (!headlessCanInstall) return;
      setStatusMessage("Restarting headless server...");
      await api.restartForHeadlessUpdate();

      const deadline = Date.now() + 30_000;
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      while (Date.now() < deadline) {
        try {
          await api.getHealth();
          window.location.reload();
          return;
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 600));
        }
      }
      toast.info("Server is restarting", {
        description: "Reload the page in a few seconds if it does not refresh automatically.",
      });
    } catch (err) {
      const message = formatUpdaterError(err);
      toast.error("Failed to restart LoRA Studio", { description: message });
    }
  }, [isDesktop, headlessCanInstall]);

  const mode: UpdaterMode = isDesktop ? "desktop" : headlessCanInstall ? "headless" : "web";
  const canInstall = isDesktop || headlessCanInstall;

  return {
    mode,
    supported,
    canInstall,
    unsupportedReason: isDesktop ? null : unsupportedReason,
    statusMessage,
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
