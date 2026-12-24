import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { type ActiveTaskInfo, api } from "@/lib/api";
import type { AppUpdaterState } from "@/lib/updater";
import { getReleaseTagUrl } from "./release-notes";
import { formatLastChecked, GITHUB_RELEASES_URL } from "./settings-helpers";
import { UpdateReleaseCard } from "./UpdateReleaseCard";

interface UpdatesSettingsSectionProps {
  updater: AppUpdaterState;
}

type ConfirmAction = "install" | "restart" | null;

const ACTIVE_TASKS_POLL_MS = 5_000;

export function UpdatesSettingsSection({ updater }: UpdatesSettingsSectionProps) {
  const [activeTasks, setActiveTasks] = useState<ActiveTaskInfo[]>([]);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);

  useEffect(() => {
    let active = true;
    const poll = () => {
      api
        .getActiveTasks()
        .then((res) => {
          if (active) {
            setActiveTasks(res.tasks ?? []);
          }
        })
        .catch(() => {
          // Ignore when backend is temporarily unreachable
        });
    };
    poll();
    const timer = window.setInterval(poll, ACTIVE_TASKS_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const handleInstallForUpdate = async () => {
    if (updater.installAutoRestarts) {
      try {
        const active = await api.getActiveTasks();
        setActiveTasks(active.tasks ?? []);
        if (active.has_active_tasks) {
          setConfirmAction("install");
          return;
        }
      } catch {
        // Proceed with install if active-tasks endpoint is unavailable
      }
    }
    await updater.installUpdate();
  };

  const handleRestartForUpdate = async () => {
    try {
      const active = await api.getActiveTasks();
      setActiveTasks(active.tasks ?? []);
      if (active.has_active_tasks) {
        setConfirmAction("restart");
        return;
      }
    } catch {
      // Proceed with restart if active-tasks endpoint is unavailable
    }
    await updater.restartToApply();
  };

  const handleForceConfirm = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    await api.stopActiveTasks().catch(() => {});
    if (action === "install") {
      await updater.installUpdate();
    } else if (action === "restart") {
      await updater.restartToApply();
    }
  };

  return (
    <>
      <FieldGroup>
        {/* Version & Manual Check Card */}
        <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">LoRA Studio v{updater.appVersion}</span>
                <Badge variant="outline" className="text-[10px]">
                  {updater.mode === "desktop"
                    ? "Desktop"
                    : updater.mode === "headless"
                      ? "Headless"
                      : "Web"}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground">
                {updater.status === "unsupported" &&
                  (updater.unsupportedReason ??
                    "In-app updates are available in Desktop or Headless installs.")}
                {updater.status === "idle" &&
                  `Last checked: ${formatLastChecked(updater.lastCheckedAt)}`}
                {updater.status === "checking" && "Checking GitHub Releases..."}
                {updater.status === "up-to-date" &&
                  `You're on the latest version · Checked ${formatLastChecked(updater.lastCheckedAt)}`}
                {updater.status === "available" &&
                  updater.availableUpdate &&
                  `Version v${updater.availableUpdate.version} is ready to download.`}
                {updater.status === "downloading" &&
                  (updater.statusMessage ?? "Downloading and installing update package...")}
                {updater.status === "ready-to-restart" &&
                  "Update installed. Restart LoRA Studio to apply it."}
                {updater.status === "error" && "Update check failed."}
              </div>
            </div>

            {updater.supported ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={updater.status === "checking" || updater.status === "downloading"}
                onClick={() => void updater.checkForUpdates({ silent: false })}
              >
                {updater.status === "checking" ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                {updater.status === "checking" ? "Checking..." : "Check for updates"}
              </Button>
            ) : (
              <a
                href={GITHUB_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                GitHub Releases
                <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>

          {/* Available / Downloading / Ready Panel */}
          {updater.availableUpdate &&
            (updater.status === "available" ||
              updater.status === "downloading" ||
              updater.status === "ready-to-restart") && (
              <UpdateReleaseCard
                updater={updater}
                activeTasks={activeTasks}
                onInstallClick={() => void handleInstallForUpdate()}
                onRestartClick={() => void handleRestartForUpdate()}
              />
            )}

          {updater.status === "up-to-date" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span>LoRA Studio is up to date.</span>
              </div>
              <a
                href={getReleaseTagUrl(updater.appVersion)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                What&apos;s new in v{updater.appVersion}
                <ExternalLink className="size-3" />
              </a>
            </div>
          )}

          {updater.error && (
            <Alert variant="destructive">
              <AlertCircle className="size-3.5" />
              <AlertDescription className="text-xs">{updater.error}</AlertDescription>
            </Alert>
          )}
        </div>

        <FieldSeparator />

        {/* Auto-update toggle */}
        <Field orientation="horizontal" className="justify-between gap-4">
          <FieldContent>
            <FieldLabel htmlFor="settings-auto-updates" className="text-xs font-medium">
              Automatically check for updates
            </FieldLabel>
            <FieldDescription className="text-xs">
              Check for new LoRA Studio releases in the background on startup and notify you when an
              update is available.
            </FieldDescription>
          </FieldContent>
          <Switch
            id="settings-auto-updates"
            disabled={!updater.supported}
            checked={updater.autoCheckUpdates}
            onCheckedChange={(checked) => updater.setAutoCheckUpdates(checked)}
          />
        </Field>
      </FieldGroup>

      <AlertDialog
        open={confirmAction !== null}
        onOpenChange={(open) => !open && setConfirmAction(null)}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Active tasks are still running</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction === "install"
                ? "Installing this update will stop active training, video processing, auto-tagging, or runtime installation tasks and restart LoRA Studio."
                : "Restarting now to apply the update will stop active training, video processing, auto-tagging, or runtime installation tasks."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Later</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void handleForceConfirm()}
            >
              {confirmAction === "install" ? "Stop Tasks & Install" : "Stop Tasks & Restart"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
