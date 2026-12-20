import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  ExternalLink,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import {
  api,
  type TrainingConfig,
  type TrainingPreflightCheck,
  type TrainingPreflightResponse,
} from "@/lib/api";

interface TrainingPreflightCardProps {
  config: TrainingConfig;
  refreshSignal: number;
  variant?: "card" | "sidebar";
  onPreflightChange?: (preflight: TrainingPreflightResponse | null) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  onAction?: (action: NonNullable<TrainingPreflightCheck["action"]>) => void;
}

export function TrainingPreflightCard({
  config,
  refreshSignal,
  variant = "card",
  onPreflightChange,
  onOpenSettings,
  onAction,
}: TrainingPreflightCardProps) {
  const [preflight, setPreflight] = useState<TrainingPreflightResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [expandedOverride, setExpandedOverride] = useState<boolean | null>(null);
  const onPreflightChangeRef = useRef(onPreflightChange);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    onPreflightChangeRef.current = onPreflightChange;
  });

  // Only re-run preflight when fields that affect readiness change
  const preflightKey = useMemo(
    () =>
      JSON.stringify({
        dataset_id: config.dataset_id,
        trigger_word: config.trigger_word ?? "",
        base_model: config.base_model,
        custom_model_path: config.custom_model_path ?? "",
        custom_model_arch: config.custom_model_arch ?? "",
        ai_toolkit_path: config.ai_toolkit_path ?? "",
        dry_run: Boolean(config.dry_run),
        engine: config.engine ?? "",
        quantize: Boolean(config.quantize),
        low_vram: Boolean(config.low_vram),
        dtype: config.dtype ?? "bf16",
        resolution: config.resolution ?? [],
        refreshSignal,
      }),
    [
      config.ai_toolkit_path,
      config.base_model,
      config.custom_model_arch,
      config.custom_model_path,
      config.dataset_id,
      config.dry_run,
      config.dtype,
      config.engine,
      config.low_vram,
      config.quantize,
      config.resolution,
      config.trigger_word,
      refreshSignal,
    ],
  );

  const runCheck = useCallback(async (cfg: TrainingConfig) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const payload: TrainingConfig = {
        ...cfg,
        name: cfg.name.trim() || "preflight-check",
      };
      const res = await api.preflightTrainingJob(payload);
      if (seq !== reqSeqRef.current) return;
      setPreflight(res);
      onPreflightChangeRef.current?.(res);
    } catch {
      if (seq !== reqSeqRef.current) return;
      setPreflight(null);
      onPreflightChangeRef.current?.(null);
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const latestConfigRef = useRef(config);
  useEffect(() => {
    latestConfigRef.current = config;
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runCheck(latestConfigRef.current);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [preflightKey, runCheck]);

  if (!preflight && !loading) {
    return null;
  }

  const checks = preflight?.checks ?? [];
  const blockerCount = checks.filter((c) => c.status === "blocker").length;
  const warningCount = checks.filter((c) => c.status === "warning").length;
  const modelStatus = preflight?.model_status;
  const hasIssues = blockerCount > 0 || warningCount > 0;
  const isSidebar = variant === "sidebar";
  const isExpanded = expandedOverride ?? (isSidebar ? true : hasIssues);

  const borderTone =
    blockerCount > 0
      ? "border-destructive/40 bg-destructive/5"
      : warningCount > 0
        ? "border-amber-500/30 bg-amber-500/5"
        : "border-emerald-500/25 bg-emerald-500/5";

  const handleCheckAction = (check: TrainingPreflightCheck) => {
    if (!check.action) return;
    if (check.action === "open_hf_settings") {
      onOpenSettings?.("huggingface");
      return;
    }
    if (check.action === "open_models_settings") {
      onOpenSettings?.("models");
      return;
    }
    if (check.action === "open_remote_settings") {
      onOpenSettings?.("remote");
      return;
    }
    onAction?.(check.action);
  };

  const renderActionButtons = (check: TrainingPreflightCheck) => {
    if (!check.action && !check.action_url) return null;
    return (
      <div
        className={
          isSidebar
            ? "flex flex-wrap items-center gap-1.5 pt-1"
            : "flex shrink-0 items-center gap-1.5"
        }
      >
        {check.action && check.action !== "open_hf_repo" && (
          <Button
            type="button"
            size="xs"
            variant={check.status === "blocker" ? "default" : "outline"}
            onClick={() => handleCheckAction(check)}
          >
            {check.action === "open_dataset" && <FolderOpen className="size-3" />}
            {check.action === "open_hf_settings" && <KeyRound className="size-3" />}
            {check.action === "open_models_settings" && <HardDrive className="size-3" />}
            {check.action === "open_remote_settings" && <Server className="size-3" />}
            {check.action === "install_engine" && <Wrench className="size-3" />}
            {check.action === "switch_sdxl" && <Sparkles className="size-3" />}
            {check.action === "enable_low_vram" && <SlidersHorizontal className="size-3" />}
            {check.action_label ?? "Fix"}
          </Button>
        )}
        {check.action_url && (
          <a
            href={check.action_url}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ size: "xs", variant: "outline" })}
          >
            <ExternalLink className="size-3" />
            {check.action === "open_hf_repo"
              ? (check.action_label ?? "Model Page")
              : "License Page"}
          </a>
        )}
      </div>
    );
  };

  return (
    <Card size="sm" className={`min-w-0 ${borderTone}`}>
      <CardContent className="min-w-0 space-y-3 py-3">
        {isSidebar ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                {loading && !preflight ? (
                  <Spinner className="size-4 shrink-0 text-primary" />
                ) : blockerCount > 0 ? (
                  <XCircle className="size-4 shrink-0 text-destructive" />
                ) : warningCount > 0 ? (
                  <AlertTriangle className="size-4 shrink-0 text-amber-500" />
                ) : (
                  <ShieldCheck className="size-4 shrink-0 text-emerald-500" />
                )}
                <span className="truncate font-semibold text-foreground">Pre-flight Readiness</span>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={loading}
                        aria-label="Re-check readiness"
                        onClick={() => void runCheck(config)}
                      />
                    }
                  >
                    {loading ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
                  </TooltipTrigger>
                  <TooltipContent>Re-check readiness</TooltipContent>
                </Tooltip>
                {checks.length > 0 && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={
                            isExpanded ? "Hide readiness checks" : "Show readiness checks"
                          }
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedOverride((prev) => !(prev ?? true))}
                        />
                      }
                    >
                      {isExpanded ? (
                        <ChevronUp className="size-3" />
                      ) : (
                        <ChevronDown className="size-3" />
                      )}
                    </TooltipTrigger>
                    <TooltipContent>{isExpanded ? "Hide checks" : "Show checks"}</TooltipContent>
                  </Tooltip>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {preflight && (
                <Badge
                  variant={blockerCount > 0 ? "destructive" : "secondary"}
                  className={
                    blockerCount > 0
                      ? "h-5 px-1.5 text-[10px]"
                      : warningCount > 0
                        ? "h-5 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                        : "h-5 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                  }
                >
                  {blockerCount > 0
                    ? `${blockerCount} ${blockerCount === 1 ? "blocker" : "blockers"}`
                    : warningCount > 0
                      ? `${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`
                      : "Ready to train"}
                </Badge>
              )}

              {modelStatus && !config.dry_run && (
                <Badge
                  variant="outline"
                  className={
                    modelStatus.cached_locally
                      ? "h-5 gap-1 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                      : "h-5 gap-1 px-1.5 text-[10px] text-muted-foreground"
                  }
                >
                  {modelStatus.cached_locally ? (
                    <>
                      <HardDrive className="size-2.5" />
                      Cached locally
                    </>
                  ) : (
                    <>
                      <CloudDownload className="size-2.5" />
                      Download ~{modelStatus.approx_size_gb} GB
                    </>
                  )}
                </Badge>
              )}

              {modelStatus?.gated && !config.dry_run && (
                <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
                  <Lock className="size-2.5" />
                  {modelStatus.hf_token_configured ? "Token set" : "Token required"}
                </Badge>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
              {loading && !preflight ? (
                <Spinner className="size-4 text-primary" />
              ) : blockerCount > 0 ? (
                <XCircle className="size-4 shrink-0 text-destructive" />
              ) : warningCount > 0 ? (
                <AlertTriangle className="size-4 shrink-0 text-amber-500" />
              ) : (
                <ShieldCheck className="size-4 shrink-0 text-emerald-500" />
              )}

              <span className="font-semibold text-foreground">Pre-flight Readiness</span>

              {preflight && (
                <Badge
                  variant={blockerCount > 0 ? "destructive" : "secondary"}
                  className={
                    blockerCount > 0
                      ? "h-5 px-1.5 text-[10px]"
                      : warningCount > 0
                        ? "h-5 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                        : "h-5 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                  }
                >
                  {blockerCount > 0
                    ? `${blockerCount} ${blockerCount === 1 ? "blocker" : "blockers"}`
                    : warningCount > 0
                      ? `${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`
                      : "Ready to train"}
                </Badge>
              )}

              {modelStatus && !config.dry_run && (
                <Badge
                  variant="outline"
                  className={
                    modelStatus.cached_locally
                      ? "h-5 gap-1 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                      : "h-5 gap-1 px-1.5 text-[10px] text-muted-foreground"
                  }
                >
                  {modelStatus.cached_locally ? (
                    <>
                      <HardDrive className="size-2.5" />
                      Cached locally
                    </>
                  ) : (
                    <>
                      <CloudDownload className="size-2.5" />
                      Download ~{modelStatus.approx_size_gb} GB
                    </>
                  )}
                </Badge>
              )}

              {modelStatus?.gated && !config.dry_run && (
                <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
                  <Lock className="size-2.5" />
                  {modelStatus.hf_token_configured ? "Gated · Token set" : "Gated · Token required"}
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={loading}
                onClick={() => void runCheck(config)}
              >
                {loading ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
                Re-check
              </Button>
              {checks.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setExpandedOverride((prev) => !(prev ?? hasIssues))}
                >
                  {isExpanded ? "Hide" : "Details"}
                  {isExpanded ? (
                    <ChevronUp className="size-3" />
                  ) : (
                    <ChevronDown className="size-3" />
                  )}
                </Button>
              )}
            </div>
          </div>
        )}

        {isExpanded && checks.length > 0 && (
          <div
            className={
              isSidebar
                ? "max-h-64 min-w-0 space-y-1.5 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border/60 pt-2.5 pr-1 [scrollbar-width:thin]"
                : "min-w-0 space-y-1.5 border-t border-border/60 pt-2.5"
            }
          >
            {checks.map((check) => (
              <div
                key={check.id}
                className={
                  isSidebar
                    ? "flex min-w-0 flex-col gap-1 rounded-md bg-background/60 px-2.5 py-2 text-xs"
                    : "flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-md bg-background/60 px-2.5 py-2 text-xs"
                }
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  {check.status === "blocker" ? (
                    <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  ) : check.status === "warning" ? (
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="wrap-anywhere font-medium text-foreground">{check.title}</div>
                    <p className="wrap-anywhere text-[11px] leading-snug text-muted-foreground">
                      {check.detail}
                    </p>
                    {isSidebar && renderActionButtons(check)}
                  </div>
                </div>

                {!isSidebar && renderActionButtons(check)}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
