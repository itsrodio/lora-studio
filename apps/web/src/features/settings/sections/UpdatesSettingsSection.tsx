import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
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
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import type { AppUpdaterState } from "@/lib/updater";
import { formatLastChecked, formatReleaseDate, GITHUB_RELEASES_URL } from "./settings-helpers";

interface UpdatesSettingsSectionProps {
  updater: AppUpdaterState;
}

export function UpdatesSettingsSection({ updater }: UpdatesSettingsSectionProps) {
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);

  const handleRestartForUpdate = async () => {
    try {
      const active = await api.getActiveTasks();
      if (active.has_active_tasks) {
        setConfirmRestartOpen(true);
        return;
      }
    } catch {
      // Proceed with restart if active-tasks endpoint is unavailable
    }
    await updater.restartToApply();
  };

  const handleForceRestartForUpdate = async () => {
    setConfirmRestartOpen(false);
    await api.stopActiveTasks().catch(() => {});
    await updater.restartToApply();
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
              <div className="space-y-2.5 rounded-md border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <Sparkles className="size-3.5 text-primary" />
                    <span>
                      v{updater.availableUpdate.currentVersion} → v{updater.availableUpdate.version}
                    </span>
                  </div>
                  {formatReleaseDate(updater.availableUpdate.date) && (
                    <span className="text-[11px] text-muted-foreground">
                      {formatReleaseDate(updater.availableUpdate.date)}
                    </span>
                  )}
                </div>

                {updater.availableUpdate.body && (
                  <div className="max-h-28 overflow-y-auto rounded bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap text-muted-foreground">
                    {updater.availableUpdate.body}
                  </div>
                )}

                {updater.status === "downloading" && updater.downloadProgress && (
                  <div className="space-y-1">
                    <Progress value={updater.downloadProgress.percent ?? 0} />
                    <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                      <span>
                        {formatFileSize(updater.downloadProgress.downloaded)}
                        {updater.downloadProgress.total
                          ? ` / ${formatFileSize(updater.downloadProgress.total)}`
                          : ""}
                      </span>
                      {updater.downloadProgress.percent !== null && (
                        <span>{updater.downloadProgress.percent}%</span>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {!updater.canInstall && updater.unsupportedReason && (
                    <span className="text-[11px] text-muted-foreground">
                      {updater.unsupportedReason}
                    </span>
                  )}
                  <div className="ml-auto flex justify-end gap-2">
                    {updater.status === "ready-to-restart" ? (
                      <Button type="button" size="sm" onClick={() => void handleRestartForUpdate()}>
                        <RefreshCw className="size-3.5" />
                        Restart to Apply
                      </Button>
                    ) : updater.canInstall ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={updater.status === "downloading"}
                        onClick={() => void updater.installUpdate()}
                      >
                        {updater.status === "downloading" ? (
                          <Spinner className="size-3.5" />
                        ) : (
                          <Download className="size-3.5" />
                        )}
                        {updater.status === "downloading" ? "Installing..." : "Download & Install"}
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
                </div>
              </div>
            )}

          {updater.status === "up-to-date" && (
            <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5 shrink-0" />
              <span>LoRA Studio is up to date.</span>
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

      <AlertDialog open={confirmRestartOpen} onOpenChange={setConfirmRestartOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Active tasks are still running</AlertDialogTitle>
            <AlertDialogDescription>
              Restarting now to apply the update will stop active training, auto-tagging, or runtime
              installation tasks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Later</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void handleForceRestartForUpdate()}
            >
              Stop Tasks &amp; Restart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
