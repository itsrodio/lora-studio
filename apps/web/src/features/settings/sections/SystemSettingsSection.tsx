import { Bug, Check, Copy, Download, ExternalLink, FolderOpen, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DiagnosticReportDialog } from "@/components/DiagnosticReportDialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldSeparator,
  FieldTitle,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type HealthResponse, type SystemInfoResponse } from "@/lib/api";
import { type BackendLifecycleStatus, isTauriRuntime } from "@/lib/backend-lifecycle";
import { formatFileSize } from "@/lib/format";
import { GITHUB_ISSUES_URL, GITHUB_RELEASES_URL, GITHUB_REPO_URL } from "./settings-helpers";

function PathCopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} copied`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Failed to copy path");
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="truncate font-mono text-xs text-foreground" title={value}>
          {value}
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="shrink-0"
              aria-label={`Copy ${label}`}
              onClick={() => void handleCopy()}
            />
          }
        >
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
        </TooltipTrigger>
        <TooltipContent>{copied ? "Copied!" : `Copy ${label}`}</TooltipContent>
      </Tooltip>
    </div>
  );
}

interface SystemSettingsSectionProps {
  health: HealthResponse | null;
  systemInfo: SystemInfoResponse | null;
  backendStatus: BackendLifecycleStatus;
  appVersion: string;
  onRestartBackend: () => Promise<void>;
}

export function SystemSettingsSection({
  health,
  systemInfo,
  backendStatus,
  appVersion,
  onRestartBackend,
}: SystemSettingsSectionProps) {
  const [diagnosticDialogOpen, setDiagnosticDialogOpen] = useState(false);
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  const [restartingBackend, setRestartingBackend] = useState(false);

  const handleExportDiagnosticBundle = async () => {
    setExportingDiagnostics(true);
    try {
      const { filename, size } = await api.downloadDiagnosticBundle({ include_job_logs: true });
      toast.success(`Saved ${filename} (${formatFileSize(size)})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export diagnostic bundle");
    } finally {
      setExportingDiagnostics(false);
    }
  };

  const handleRestartBackend = async () => {
    setRestartingBackend(true);
    try {
      await onRestartBackend();
      toast.info("Restarting local Python backend...");
    } finally {
      setRestartingBackend(false);
    }
  };

  return (
    <>
      <FieldGroup>
        <Field>
          <FieldTitle className="flex items-center gap-1.5 text-xs">
            <FolderOpen className="size-3.5 text-muted-foreground" />
            Storage &amp; Paths
          </FieldTitle>
          <div className="mt-1 space-y-2">
            {health?.data_dir && <PathCopyRow label="Data Directory" value={health.data_dir} />}
            {systemInfo?.environment.ml_venv_path && (
              <PathCopyRow
                label="ML Runtime Environment"
                value={systemInfo.environment.ml_venv_path}
              />
            )}
            {systemInfo?.environment.ai_toolkit_path && (
              <PathCopyRow
                label="AI-Toolkit Engine"
                value={systemInfo.environment.ai_toolkit_path}
              />
            )}
            {!health?.data_dir &&
              !systemInfo?.environment.ml_venv_path &&
              !systemInfo?.environment.ai_toolkit_path && (
                <p className="text-xs text-muted-foreground">
                  Path details will appear once the backend is connected.
                </p>
              )}
          </div>
        </Field>

        <FieldSeparator />

        <Field orientation="horizontal" className="items-center justify-between gap-4">
          <FieldContent>
            <FieldTitle className="text-xs">Local Python Engine</FieldTitle>
            <FieldDescription className="text-xs">
              Mode: <span className="font-medium">{backendStatus.mode.toUpperCase()}</span>
              {systemInfo?.environment.python_version
                ? ` · Python ${systemInfo.environment.python_version}`
                : ""}
              {systemInfo?.environment.torch_version
                ? ` · PyTorch ${systemInfo.environment.torch_version}`
                : ""}
            </FieldDescription>
          </FieldContent>
          {isTauriRuntime() && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={restartingBackend}
              onClick={() => void handleRestartBackend()}
            >
              {restartingBackend ? (
                <Spinner className="size-3.5" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Restart Engine
            </Button>
          )}
        </Field>

        <FieldSeparator />

        <Field>
          <FieldTitle className="flex items-center gap-1.5 text-xs">
            <Bug className="size-3.5 text-muted-foreground" />
            Diagnostics &amp; Bug Reporting
          </FieldTitle>
          <FieldDescription className="text-xs">
            Generate an anonymized diagnostic archive (.zip) or open a pre-filled GitHub Issue with
            your hardware profile and sanitized logs. Tokens, usernames, and prompts are stripped
            automatically.
          </FieldDescription>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={backendStatus.state !== "ready"}
              onClick={() => setDiagnosticDialogOpen(true)}
            >
              <Bug className="size-3.5" />
              Report Issue / Diagnostics
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={backendStatus.state !== "ready" || exportingDiagnostics}
              onClick={() => void handleExportDiagnosticBundle()}
            >
              {exportingDiagnostics ? (
                <Spinner className="size-3.5" />
              ) : (
                <Download className="size-3.5" />
              )}
              Export Report (.zip)
            </Button>
          </div>
        </Field>

        <FieldSeparator />

        <Field>
          <FieldTitle className="text-xs">About LoRA Studio</FieldTitle>
          <FieldDescription className="text-xs">
            Version v{appVersion} · Local-first Photo LoRA dataset and training studio.
          </FieldDescription>
          <div className="mt-2 flex flex-wrap gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              GitHub
              <ExternalLink className="size-3" />
            </a>
            <a
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Changelog
              <ExternalLink className="size-3" />
            </a>
            <a
              href={GITHUB_ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Report Issue
              <ExternalLink className="size-3" />
            </a>
          </div>
        </Field>
      </FieldGroup>

      <DiagnosticReportDialog open={diagnosticDialogOpen} onOpenChange={setDiagnosticDialogOpen} />
    </>
  );
}
