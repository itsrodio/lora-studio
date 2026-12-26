import {
  AlertTriangle,
  Bug,
  Check,
  Copy,
  ExternalLink,
  HardDrive,
  KeyRound,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DiagnosticReportDialog } from "@/components/DiagnosticReportDialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { DiagnosisAction, TrainingDiagnosis, TrainingJob } from "@/lib/api";

export type TrainingQuickFix = "lower_vram" | "switch_sdxl" | "repair_engine";

interface TrainingTroubleshootingCardProps {
  job: TrainingJob;
  diagnosis: TrainingDiagnosis;
  logs: string[];
  onRetry?: () => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  onApplyQuickFix?: (job: TrainingJob, fix: TrainingQuickFix) => void;
}

const CODE_BADGES: Record<TrainingDiagnosis["code"], string> = {
  cuda_oom: "VRAM OOM",
  system_ram_oom: "RAM / PAGEFILE",
  hf_gated_repo: "HF ACCESS",
  hf_rate_limit: "HTTP 429",
  disk_full: "DISK FULL",
  missing_cuda: "GPU DRIVER",
  missing_dependency: "DEPENDENCY",
  engine_not_ready: "ENGINE SETUP",
  network_error: "NETWORK",
  dataset_error: "DATASET",
  interrupted: "INTERRUPTED",
  unknown: "RUN FAILED",
};

export function TrainingTroubleshootingCard({
  job,
  diagnosis,
  logs,
  onRetry,
  onOpenSettings,
  onApplyQuickFix,
}: TrainingTroubleshootingCardProps) {
  const [copied, setCopied] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const isWarningOnly = diagnosis.code === "interrupted";

  const handleCopyDiagnostics = async () => {
    const tail = logs.slice(-40).join("\n");
    const report = [
      `LoRA Studio Training Diagnostic`,
      `Run: ${job.name} (${job.id})`,
      `Status: ${job.status} · Step ${job.current_step}/${job.total_steps}`,
      `Base model: ${job.base_model} · dtype: ${job.config.dtype ?? "bf16"} · quantize: ${String(job.config.quantize)} · low_vram: ${String(job.config.low_vram)}`,
      `Diagnosis: [${diagnosis.code}] ${diagnosis.title}`,
      `Summary: ${diagnosis.summary}`,
      diagnosis.matched_line ? `Matched error: ${diagnosis.matched_line}` : null,
      tail ? `\n--- Last ${Math.min(40, logs.length)} log lines ---\n${tail}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      toast.success("Diagnostic summary copied to clipboard");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy diagnostics");
    }
  };

  const handleAction = (action: DiagnosisAction) => {
    switch (action.kind) {
      case "open_hf_settings":
        onOpenSettings?.("huggingface");
        break;
      case "open_models_settings":
        onOpenSettings?.("models");
        break;
      case "apply_lower_vram":
        onApplyQuickFix?.(job, "lower_vram");
        break;
      case "switch_sdxl":
        onApplyQuickFix?.(job, "switch_sdxl");
        break;
      case "repair_engine":
        onApplyQuickFix?.(job, "repair_engine");
        break;
      case "retry_run":
        onRetry?.();
        break;
      case "open_hf_repo":
        break;
    }
  };

  const renderActionIcon = (kind: DiagnosisAction["kind"]) => {
    switch (kind) {
      case "open_hf_settings":
        return <KeyRound className="size-3.5" />;
      case "open_models_settings":
        return <HardDrive className="size-3.5" />;
      case "open_hf_repo":
        return <ExternalLink className="size-3.5" />;
      case "apply_lower_vram":
        return <SlidersHorizontal className="size-3.5" />;
      case "switch_sdxl":
        return <Sparkles className="size-3.5" />;
      case "repair_engine":
        return <Wrench className="size-3.5" />;
      case "retry_run":
        return <RotateCcw className="size-3.5" />;
    }
  };

  const actions = diagnosis.actions ?? [];
  const steps = diagnosis.steps ?? [];

  return (
    <Card
      size="sm"
      className={
        isWarningOnly
          ? "border-amber-500/35 bg-amber-500/5"
          : "border-destructive/40 bg-destructive/5"
      }
    >
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle
              className={
                isWarningOnly
                  ? "size-4 shrink-0 text-amber-500"
                  : "size-4 shrink-0 text-destructive"
              }
            />
            <CardTitle className="text-sm">{diagnosis.title}</CardTitle>
            <Badge
              variant={isWarningOnly ? "secondary" : "destructive"}
              className="h-5 px-1.5 font-mono text-[10px]"
            >
              {CODE_BADGES[diagnosis.code] ?? diagnosis.code}
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void handleCopyDiagnostics()}
            >
              {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
              {copied ? "Copied" : "Copy Diagnostics"}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setReportOpen(true)}
              title="Report an app bug to lora-studio/lora-studio with sanitized diagnostics"
            >
              <Bug className="size-3" />
              Report Bug
            </Button>
          </div>
        </div>
        <CardDescription className="text-xs text-foreground/85">
          {diagnosis.summary}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {diagnosis.matched_line && (
          <div className="overflow-x-auto rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5 font-mono text-[11px] text-destructive">
            {diagnosis.matched_line}
          </div>
        )}

        {steps.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              How to fix
            </div>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-foreground/90">
              {steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        )}

        {actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {actions.map((action, idx) =>
              action.kind === "open_hf_repo" && action.url ? (
                <a
                  key={`${action.kind}-${idx}`}
                  href={action.url}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  {renderActionIcon(action.kind)}
                  {action.label}
                </a>
              ) : (
                <Button
                  key={`${action.kind}-${idx}`}
                  type="button"
                  size="sm"
                  variant={idx === 0 ? "default" : "outline"}
                  onClick={() => handleAction(action)}
                >
                  {renderActionIcon(action.kind)}
                  {action.label}
                </Button>
              ),
            )}
          </div>
        )}
      </CardContent>
      <DiagnosticReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        jobId={job.id}
        initialTitle={`bug: [${diagnosis.code}] ${diagnosis.title} (${job.base_model})`}
        initialDescription={diagnosis.summary}
      />
    </Card>
  );
}
