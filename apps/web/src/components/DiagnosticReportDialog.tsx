import {
  Bug,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type DiagnosticReportResponse } from "@/lib/api";
import { openExternalUrl } from "@/lib/external-links";
import { formatFileSize } from "@/lib/format";

interface DiagnosticReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId?: string | null;
  initialTitle?: string;
  initialDescription?: string;
}

export function DiagnosticReportDialog(props: DiagnosticReportDialogProps) {
  if (!props.open) return null;
  return (
    <DiagnosticReportDialogContent
      key={`${props.jobId ?? "system"}:${props.initialTitle ?? ""}`}
      {...props}
    />
  );
}

function DiagnosticReportDialogContent({
  open,
  onOpenChange,
  jobId,
  initialTitle,
  initialDescription,
}: DiagnosticReportDialogProps) {
  const [report, setReport] = useState<DiagnosticReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(initialTitle ?? "");
  const [description, setDescription] = useState(initialDescription ?? "");
  const [includeJobLogs, setIncludeJobLogs] = useState(true);
  const [downloadZipWithIssue, setDownloadZipWithIssue] = useState(Boolean(jobId));
  const [showPreview, setShowPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [openingIssue, setOpeningIssue] = useState(false);

  useEffect(() => {
    let active = true;
    void api
      .generateDiagnosticReport({
        job_id: jobId ?? null,
        title: initialTitle || null,
        description: initialDescription || null,
        include_job_logs: includeJobLogs,
      })
      .then((res) => {
        if (!active) return;
        setReport(res);
        setTitle((prev) => (prev.trim() ? prev : res.suggested_title));
        if (res.url_logs_truncated) {
          setDownloadZipWithIssue(true);
        }
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to collect diagnostics");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [includeJobLogs, initialDescription, initialTitle, jobId]);

  const buildRequest = () => ({
    job_id: jobId ?? report?.included_job_id ?? null,
    title: title.trim() || null,
    description: description.trim() || null,
    include_job_logs: includeJobLogs,
  });

  const handleCopyMarkdown = async () => {
    try {
      const fresh = await api.generateDiagnosticReport(buildRequest());
      setReport(fresh);
      await navigator.clipboard.writeText(fresh.summary_markdown);
      setCopied(true);
      toast.success("Sanitized diagnostic report copied to clipboard");
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to copy diagnostic report");
    }
  };

  const handleDownloadBundle = async () => {
    setDownloading(true);
    try {
      const { filename, size } = await api.downloadDiagnosticBundle(buildRequest());
      toast.success(`Saved ${filename} (${formatFileSize(size)})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export diagnostic bundle");
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenGitHubIssue = async () => {
    setOpeningIssue(true);
    try {
      const req = buildRequest();
      const fresh = await api.generateDiagnosticReport(req);
      setReport(fresh);

      let savedZipName: string | null = null;
      if (downloadZipWithIssue) {
        const result = await api.downloadDiagnosticBundle(req);
        savedZipName = result.filename;
      }

      await openExternalUrl(fresh.github_issue_url);
      if (savedZipName) {
        toast.success("Opened pre-filled GitHub Issue", {
          description: `Saved ${savedZipName} — drag and drop it into the issue for full logs.`,
        });
      } else if (fresh.url_logs_truncated) {
        toast.info("Opened pre-filled GitHub Issue", {
          description: "Logs were trimmed to fit URL limits. Download the .zip bundle if needed.",
        });
      } else {
        toast.success("Opened pre-filled GitHub Issue in your browser");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to open GitHub Issue");
    } finally {
      setOpeningIssue(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-11">
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Bug className="size-4 text-primary" />
            Diagnostics &amp; GitHub Bug Report
          </DialogTitle>
          <DialogDescription className="text-xs">
            Pre-fill an app bug report on <span className="font-mono">
              lora-studio/lora-studio
            </span>{" "}
            with your sanitized environment and logs, or export an anonymized diagnostic archive.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
              <Spinner className="mr-2 size-4" />
              Collecting sanitized system diagnostics...
            </div>
          ) : error ? (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          ) : (
            report && (
              <FieldGroup className="gap-4">
                {/* Auto-detected environment summary */}
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/25 px-3 py-2 text-[11px]">
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                    v{report.app_version}
                  </Badge>
                  <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                    {report.os_label}
                  </Badge>
                  <span className="truncate text-muted-foreground" title={report.gpu_label}>
                    {report.gpu_label}
                  </span>
                </div>

                {/* Privacy guarantee */}
                <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5 text-xs">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  <div className="space-y-1">
                    <div className="font-medium text-foreground">
                      Nothing is sent automatically — you review everything before posting
                    </div>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      Automatically scrubbed: {(report.redacted_items ?? []).join(" · ")}.
                    </p>
                  </div>
                </div>

                <Field>
                  <FieldLabel htmlFor="diag-title" className="text-xs">
                    Issue Title
                  </FieldLabel>
                  <Input
                    id="diag-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="bug: short description of the problem"
                    className="text-xs"
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="diag-description" className="text-xs">
                    What happened? (optional)
                  </FieldLabel>
                  <Textarea
                    id="diag-description"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Briefly describe what you clicked or expected to happen..."
                    className="text-xs"
                  />
                </Field>

                <div className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
                  <Field orientation="horizontal" className="items-center justify-between gap-3">
                    <FieldContent>
                      <FieldLabel htmlFor="diag-include-logs" className="text-xs font-medium">
                        Include sanitized training logs &amp; YAML
                      </FieldLabel>
                      <FieldDescription className="text-[11px]">
                        {report.included_job_name
                          ? `Attached run: "${report.included_job_name}" (${report.included_job_id})`
                          : "Includes recent failed/latest training run logs when available."}
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      id="diag-include-logs"
                      size="sm"
                      checked={includeJobLogs}
                      onCheckedChange={setIncludeJobLogs}
                    />
                  </Field>

                  <Field orientation="horizontal" className="items-center justify-between gap-3">
                    <FieldContent>
                      <FieldLabel htmlFor="diag-download-zip" className="text-xs font-medium">
                        Also save full .zip bundle when opening GitHub
                      </FieldLabel>
                      <FieldDescription className="text-[11px]">
                        Helpful when logs are long — drag and drop the saved .zip directly onto the
                        GitHub issue form.
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      id="diag-download-zip"
                      size="sm"
                      checked={downloadZipWithIssue}
                      onCheckedChange={setDownloadZipWithIssue}
                    />
                  </Field>
                </div>

                {/* Collapsible preview */}
                <div className="min-w-0 overflow-hidden rounded-lg border bg-muted/10">
                  <button
                    type="button"
                    onClick={() => setShowPreview((prev) => !prev)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <span className="flex items-center gap-1.5">
                      <FileArchive className="size-3.5" />
                      Inspect sanitized report &amp; bundle contents (
                      {(report.bundle_files ?? []).length} files)
                    </span>
                    {showPreview ? (
                      <ChevronUp className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                  </button>

                  {showPreview && (
                    <div className="min-w-0 space-y-2 border-t px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {(report.bundle_files ?? []).map((fname) => (
                          <Badge
                            key={fname}
                            variant="outline"
                            className="h-5 px-1.5 font-mono text-[10px]"
                          >
                            {fname}
                          </Badge>
                        ))}
                      </div>
                      <pre className="max-h-48 w-full overflow-auto rounded-md border border-border/60 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                        {report.summary_markdown}
                      </pre>
                    </div>
                  )}
                </div>
              </FieldGroup>
            )
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 gap-2 rounded-none border-t bg-muted/40 px-5 py-3 sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || Boolean(error)}
              onClick={() => void handleCopyMarkdown()}
            >
              {copied ? (
                <Check className="size-3.5 text-emerald-500" />
              ) : (
                <Copy className="size-3.5" />
              )}
              {copied ? "Copied" : "Copy Markdown"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || Boolean(error) || downloading}
              onClick={() => void handleDownloadBundle()}
            >
              {downloading ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />}
              Download .zip
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            disabled={loading || Boolean(error) || openingIssue}
            onClick={() => void handleOpenGitHubIssue()}
          >
            {openingIssue ? (
              <Spinner className="size-3.5" />
            ) : (
              <ExternalLink className="size-3.5" />
            )}
            Open GitHub Issue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
