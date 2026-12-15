import { cn } from "cn";
import {
  AlertCircle,
  Boxes,
  Bug,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DiagnosticReportDialog } from "@/components/DiagnosticReportDialog";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
  FieldTitle,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { TelegramSpoiler } from "@/components/ui/telegram-spoiler";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ModelsStorageSection } from "@/features/settings/ModelsStorageSection";
import { notifyHardwareCapabilitiesChanged } from "@/hooks/useHardwareCapabilities";
import {
  type AppSettingsResponse,
  api,
  type HealthResponse,
  type SystemInfoResponse,
} from "@/lib/api";
import { type BackendLifecycleStatus, isTauriRuntime } from "@/lib/backend-lifecycle";
import { formatFileSize } from "@/lib/format";
import { isThemeMode, type ResolvedTheme, type ThemeMode } from "@/lib/theme";
import { readStoredBoolean, UI_STORAGE_KEYS, writeStoredBoolean } from "@/lib/ui-state";
import type { AppUpdaterState } from "@/lib/updater";
import { resetWorkspaceLayout } from "@/lib/workspace-layout";

export type SettingsScope = "general" | "huggingface" | "models" | "updates" | "system";

interface SettingsModalProps {
  open: boolean;
  initialScope?: SettingsScope;
  onClose: () => void;
  theme: ThemeMode;
  systemTheme: ResolvedTheme;
  onThemeChange: (theme: ThemeMode) => void;
  updater: AppUpdaterState;
  backendStatus: BackendLifecycleStatus;
  systemInfo: SystemInfoResponse | null;
  onRestartBackend: () => Promise<void>;
}

const AUTO_HIDE_REVEALED_MS = 10_000;
const AUTO_HIDE_AFTER_COPY_MS = 4_000;
const HF_TOKEN_PATTERN = /^hf_[A-Za-z0-9_-]{7,}$/;
const GITHUB_REPO_URL = "https://github.com/itsrodio/lora-studio";
const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;

interface ScopeNavItem {
  id: SettingsScope;
  label: string;
  description: string;
  icon: typeof SlidersHorizontal;
}

const SETTINGS_SCOPES: readonly ScopeNavItem[] = [
  {
    id: "general",
    label: "General",
    description: "Appearance, layout, and shortcuts",
    icon: SlidersHorizontal,
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description: "Hub authentication and model caching",
    icon: KeyRound,
  },
  {
    id: "models",
    label: "Models & Storage",
    description: "Managed HF cache, ComfyUI/WebUI paths, and local model index",
    icon: Boxes,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Auto-updates and manual version checks",
    icon: RefreshCw,
  },
  {
    id: "system",
    label: "System & Data",
    description: "Storage paths, local engine, and about",
    icon: HardDrive,
  },
] as const;

function validateTokenFormat(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/\s/.test(trimmed)) return "Token cannot contain spaces.";
  if (!trimmed.startsWith("hf_")) return 'Hugging Face tokens must start with "hf_".';
  if (trimmed.length < 10) return "Token is too short.";
  if (!HF_TOKEN_PATTERN.test(trimmed)) return "Token contains invalid characters.";
  return null;
}

function formatMaskedSavedToken(preview: string | null | undefined): string {
  const trimmed = preview?.trim();
  if (!trimmed) {
    return "hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  }
  if (trimmed.includes("…") || trimmed.includes("...")) {
    return trimmed.replace(/…|\.{3}/, "xxxxxxxxxxxxxxxxxxxxxxxx");
  }
  return trimmed;
}

function formatLastChecked(iso: string | null): string {
  if (!iso) return "Never checked";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never checked";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatReleaseDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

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

export function SettingsModal(props: SettingsModalProps) {
  if (!props.open) return null;
  return <SettingsModalContent key={props.initialScope ?? "general"} {...props} />;
}

function SettingsModalContent({
  open,
  initialScope = "general",
  onClose,
  theme,
  systemTheme,
  onThemeChange,
  updater,
  backendStatus,
  systemInfo,
  onRestartBackend,
}: SettingsModalProps) {
  const [activeScope, setActiveScope] = useState<SettingsScope>(initialScope);
  const [closeToTray, setCloseToTray] = useState<boolean>(() =>
    readStoredBoolean(UI_STORAGE_KEYS.closeToTray, false),
  );
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [showNewToken, setShowNewToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenRevealed, setTokenRevealed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const [diagnosticDialogOpen, setDiagnosticDialogOpen] = useState(false);
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  const [restartingBackend, setRestartingBackend] = useState(false);
  const [offlineFirst, setOfflineFirst] = useState(true);
  const [disableHubKernels, setDisableHubKernels] = useState(true);
  const [hideUnsupportedOptions, setHideUnsupportedOptions] = useState(true);
  const [savingHwFilter, setSavingHwFilter] = useState(false);
  const [loading, setLoading] = useState(backendStatus.state === "ready");
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tokenServerError, setTokenServerError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const hasSavedToken = Boolean(settings?.hf_token_configured);
  const maskedSavedToken = formatMaskedSavedToken(settings?.hf_token_preview);
  const tokenFormatError = !hasSavedToken ? validateTokenFormat(tokenInput) : null;
  const tokenError = !hasSavedToken ? (tokenFormatError ?? tokenServerError) : null;

  const hasUnsavedHfChanges =
    Boolean(tokenInput.trim()) ||
    (settings !== null &&
      (offlineFirst !== Boolean(settings.hf_offline_first ?? true) ||
        disableHubKernels !== Boolean(settings.hf_disable_hub_kernels ?? true)));

  const hasUpdateBadge = updater.status === "available" || updater.status === "ready-to-restart";
  const currentScopeMeta =
    SETTINGS_SCOPES.find((item) => item.id === activeScope) ?? SETTINGS_SCOPES[0];

  const clearAutoHideTimer = useCallback(() => {
    if (autoHideTimerRef.current !== null) {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(
    (delayMs: number) => {
      clearAutoHideTimer();
      autoHideTimerRef.current = window.setTimeout(() => {
        setTokenRevealed(false);
        setCopied(false);
        autoHideTimerRef.current = null;
      }, delayMs);
    },
    [clearAutoHideTimer],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      clearAutoHideTimer();
    };
  }, [clearAutoHideTimer]);

  useEffect(() => {
    if (backendStatus.state !== "ready") return;
    let active = true;
    Promise.all([api.getAppSettings(), api.getHealth().catch(() => null)])
      .then(([data, healthData]) => {
        if (!active) return;
        setSettings(data);
        setHealth(healthData);
        setOfflineFirst(Boolean(data.hf_offline_first ?? true));
        setDisableHubKernels(Boolean(data.hf_disable_hub_kernels ?? true));
        setHideUnsupportedOptions(Boolean(data.hide_unsupported_options ?? true));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [backendStatus.state]);

  const handleRevealToken = async () => {
    if (tokenRevealed || revealing) return;
    if (revealedToken) {
      setTokenRevealed(true);
      scheduleAutoHide(AUTO_HIDE_REVEALED_MS);
      return;
    }

    setRevealing(true);
    try {
      const res = await api.revealHfToken();
      if (!mountedRef.current) return;
      if (res.hf_token) {
        setRevealedToken(res.hf_token);
        setTokenRevealed(true);
        scheduleAutoHide(AUTO_HIDE_REVEALED_MS);
      } else {
        toast.error("No saved token available to reveal");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err instanceof Error ? err.message : "Failed to reveal token");
    } finally {
      if (mountedRef.current) setRevealing(false);
    }
  };

  const handleCopyToken = async () => {
    if (!revealedToken) return;
    try {
      await navigator.clipboard.writeText(revealedToken);
      setCopied(true);
      toast.success("Hugging Face token copied");
      scheduleAutoHide(AUTO_HIDE_AFTER_COPY_MS);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      toast.error("Failed to copy token to clipboard");
    }
  };

  const handleSaveHfSettings = async () => {
    const trimmedToken = tokenInput.trim();
    if (!hasSavedToken && trimmedToken) {
      const formatErr = validateTokenFormat(trimmedToken);
      if (formatErr) {
        setTokenServerError(formatErr);
        return;
      }
    }

    setError(null);
    setTokenServerError(null);

    let verifiedUsername: string | null = null;
    let offlineVerification = false;

    if (!hasSavedToken && trimmedToken) {
      setValidating(true);
      try {
        const check = await api.validateHfToken({ hf_token: trimmedToken });
        if (!check.valid) {
          if (check.status === "network_error") {
            offlineVerification = true;
          } else {
            setTokenServerError(check.message);
            return;
          }
        } else {
          verifiedUsername = check.username ?? null;
        }
      } catch (err) {
        setTokenServerError(err instanceof Error ? err.message : "Failed to validate token");
        return;
      } finally {
        setValidating(false);
      }
    }

    setSaving(true);
    try {
      const updated = await api.updateAppSettings({
        ...(trimmedToken ? { hf_token: trimmedToken } : {}),
        clear_hf_token: false,
        hf_offline_first: offlineFirst,
        hf_disable_hub_kernels: disableHubKernels,
      });
      setSettings(updated);
      setTokenInput("");
      setShowNewToken(false);
      if (offlineVerification) {
        toast.warning("Hugging Face settings saved — could not verify token online");
      } else if (verifiedUsername) {
        toast.success(`Hugging Face settings saved (verified as @${verifiedUsername})`);
      } else {
        toast.success("Hugging Face settings saved");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleDiscardHfChanges = () => {
    setTokenInput("");
    setShowNewToken(false);
    setTokenServerError(null);
    setError(null);
    if (settings) {
      setOfflineFirst(Boolean(settings.hf_offline_first ?? true));
      setDisableHubKernels(Boolean(settings.hf_disable_hub_kernels ?? true));
    }
  };

  const handleClearToken = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateAppSettings({ clear_hf_token: true });
      setSettings(updated);
      setTokenInput("");
      setShowNewToken(false);
      clearAutoHideTimer();
      setRevealedToken(null);
      setTokenRevealed(false);
      setCopied(false);
      setConfirmClearOpen(false);
      toast.success("Saved Hugging Face token removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear token");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleHideUnsupported = async (checked: boolean) => {
    setHideUnsupportedOptions(checked);
    setSavingHwFilter(true);
    try {
      const updated = await api.updateAppSettings({
        clear_hf_token: false,
        hide_unsupported_options: checked,
      });
      setSettings(updated);
      notifyHardwareCapabilitiesChanged();
      toast.success(
        checked
          ? "Smart hardware filter enabled (unsupported options hidden)"
          : "Advanced Mode enabled (all hardware options shown)",
      );
    } catch (err) {
      setHideUnsupportedOptions(!checked);
      toast.error(err instanceof Error ? err.message : "Failed to update hardware filter setting");
    } finally {
      setSavingHwFilter(false);
    }
  };

  const handleResetLayout = () => {
    resetWorkspaceLayout();
    toast.success("Workspace layout restored to defaults");
  };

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
      <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
        <DialogContent className="flex h-[580px] max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          {/* Top Header */}
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-11">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Settings2 className="size-4 text-primary" />
              Studio Settings
            </DialogTitle>
            <DialogDescription className="text-xs">
              Configure appearance, Hugging Face credentials, updates, and local engine paths.
            </DialogDescription>
          </DialogHeader>

          {/* Split Body: Left Scopes Navigation + Right Content */}
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            {/* Scope Sidebar / Responsive Tab Strip */}
            <nav
              aria-label="Settings sections"
              className="flex shrink-0 gap-1 overflow-x-auto border-b bg-muted/20 p-2 sm:w-48 sm:flex-col sm:overflow-x-visible sm:border-r sm:border-b-0"
            >
              {SETTINGS_SCOPES.map((scope) => {
                const Icon = scope.icon;
                const isActive = activeScope === scope.id;
                return (
                  <button
                    key={scope.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setActiveScope(scope.id)}
                    className={cn(
                      "flex shrink-0 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "bg-accent text-accent-foreground shadow-2xs"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="truncate">{scope.label}</span>
                    {scope.id === "updates" && hasUpdateBadge && (
                      <span
                        className="ml-auto size-2 shrink-0 rounded-full bg-primary"
                        aria-label="Update available"
                      />
                    )}
                    {scope.id === "huggingface" && hasUnsavedHfChanges && (
                      <span
                        className="ml-auto size-2 shrink-0 rounded-full bg-amber-500"
                        aria-label="Unsaved changes"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Right Scope Content Pane */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold tracking-tight">{currentScopeMeta.label}</h3>
                  <p className="text-xs text-muted-foreground">{currentScopeMeta.description}</p>
                </div>

                {/* GENERAL SCOPE */}
                {activeScope === "general" && (
                  <FieldGroup>
                    <Field orientation="horizontal" className="items-center justify-between gap-4">
                      <FieldContent>
                        <FieldTitle className="text-xs">Appearance</FieldTitle>
                        <FieldDescription className="text-xs">
                          {theme === "system"
                            ? `Follows your OS preference (currently ${systemTheme}).`
                            : `Pinned to ${theme} mode.`}
                        </FieldDescription>
                      </FieldContent>

                      <ToggleGroup
                        variant="outline"
                        size="sm"
                        spacing={0}
                        value={[theme]}
                        onValueChange={(values) => {
                          const next = values[0];
                          if (isThemeMode(next)) {
                            onThemeChange(next);
                          }
                        }}
                        aria-label="Color theme"
                      >
                        <ToggleGroupItem value="system" className="gap-1.5 text-xs">
                          <Monitor className="size-3.5" />
                          System
                        </ToggleGroupItem>
                        <ToggleGroupItem value="light" className="gap-1.5 text-xs">
                          <Sun className="size-3.5" />
                          Light
                        </ToggleGroupItem>
                        <ToggleGroupItem value="dark" className="gap-1.5 text-xs">
                          <Moon className="size-3.5" />
                          Dark
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </Field>

                    <FieldSeparator />

                    <Field orientation="horizontal" className="items-center justify-between gap-4">
                      <FieldContent>
                        <div className="flex items-center gap-2">
                          <FieldLabel
                            htmlFor="settings-hide-unsupported"
                            className="text-xs font-medium"
                          >
                            Hide unsupported hardware options
                          </FieldLabel>
                          <Badge
                            variant={hideUnsupportedOptions ? "secondary" : "outline"}
                            className={
                              hideUnsupportedOptions
                                ? "h-4.5 px-1.5 text-[10px]"
                                : "h-4.5 border-amber-500/35 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                            }
                          >
                            {hideUnsupportedOptions ? "Smart Filter" : "Advanced Mode"}
                          </Badge>
                        </div>
                        <FieldDescription className="text-xs">
                          Auto-selects the highest-quality settings for your rig with a Speed /
                          Quality slider and hides broken or irrational options in Dataset and
                          Training Studio. Turn off for full manual control (Advanced Mode).
                        </FieldDescription>
                      </FieldContent>
                      <Switch
                        id="settings-hide-unsupported"
                        checked={hideUnsupportedOptions}
                        disabled={backendStatus.state !== "ready" || savingHwFilter}
                        onCheckedChange={(checked) => void handleToggleHideUnsupported(checked)}
                      />
                    </Field>

                    <FieldSeparator />

                    <Field orientation="horizontal" className="items-center justify-between gap-4">
                      <FieldContent>
                        <FieldTitle className="text-xs">Workspace layout</FieldTitle>
                        <FieldDescription className="text-xs">
                          Restore default widths and visibility for the dataset sidebar and right
                          inspector panel.
                        </FieldDescription>
                      </FieldContent>
                      <Button type="button" variant="outline" size="sm" onClick={handleResetLayout}>
                        <RotateCcw className="size-3.5" />
                        Reset layout
                      </Button>
                    </Field>

                    {isTauriRuntime() && (
                      <>
                        <FieldSeparator />

                        <Field
                          orientation="horizontal"
                          className="items-center justify-between gap-4"
                        >
                          <FieldContent>
                            <FieldLabel
                              htmlFor="settings-close-to-tray"
                              className="text-xs font-medium"
                            >
                              Minimize to tray on close
                            </FieldLabel>
                            <FieldDescription className="text-xs">
                              Keep LoRA Studio running in the system tray when closing the window.
                              Use the tray menu to quit completely.
                            </FieldDescription>
                          </FieldContent>
                          <Switch
                            id="settings-close-to-tray"
                            checked={closeToTray}
                            onCheckedChange={(checked) => {
                              setCloseToTray(checked);
                              writeStoredBoolean(UI_STORAGE_KEYS.closeToTray, checked);
                            }}
                          />
                        </Field>
                      </>
                    )}

                    <FieldSeparator />

                    <Field>
                      <FieldTitle className="text-xs">Keyboard shortcuts</FieldTitle>
                      <div className="mt-1 space-y-2 rounded-lg border bg-muted/20 p-3 text-xs">
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">Toggle workspace sidebar</span>
                          <KbdGroup>
                            <Kbd>Ctrl</Kbd>
                            <span className="text-muted-foreground">+</span>
                            <Kbd>B</Kbd>
                          </KbdGroup>
                        </div>
                        <Separator />
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">Open Studio Settings</span>
                          <KbdGroup>
                            <Kbd>Ctrl</Kbd>
                            <span className="text-muted-foreground">+</span>
                            <Kbd>,</Kbd>
                          </KbdGroup>
                        </div>
                      </div>
                    </Field>
                  </FieldGroup>
                )}

                {/* HUGGING FACE SCOPE */}
                {activeScope === "huggingface" &&
                  (backendStatus.state !== "ready" ? (
                    <Alert>
                      <AlertCircle className="size-3.5" />
                      <AlertDescription className="text-xs">
                        Hugging Face settings become available once the local backend is connected.
                      </AlertDescription>
                    </Alert>
                  ) : loading ? (
                    <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
                      <Spinner className="mr-2 size-4" />
                      Loading Hugging Face settings...
                    </div>
                  ) : (
                    <FieldGroup>
                      {/* Hugging Face Token */}
                      <Field data-invalid={Boolean(tokenError)}>
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="settings-hf-token" className="text-xs">
                            <KeyRound className="size-3.5 text-muted-foreground" />
                            Hugging Face Token (HF_TOKEN)
                          </FieldLabel>
                          {settings?.hf_token_configured ? (
                            <Badge variant="secondary" className="gap-1 text-[11px]">
                              <CheckCircle2 className="size-3 text-emerald-500" />
                              {settings.hf_token_source === "settings"
                                ? `Saved (${settings.hf_token_preview})`
                                : `From env (${settings.hf_token_preview})`}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[11px] text-muted-foreground">
                              Not set
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {hasSavedToken ? (
                            <InputGroup className="flex-1">
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <div className="flex min-w-0 flex-1 items-center overflow-hidden px-2.5" />
                                  }
                                >
                                  <TelegramSpoiler
                                    revealed={tokenRevealed}
                                    onReveal={() => void handleRevealToken()}
                                    onRevealedClick={() => void handleCopyToken()}
                                    revealedLabel={copied ? "Copied" : "Click to copy token"}
                                    maskText={maskedSavedToken}
                                    className="w-full font-mono text-xs"
                                  >
                                    {revealedToken ?? maskedSavedToken}
                                  </TelegramSpoiler>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {tokenRevealed
                                    ? copied
                                      ? "Copied!"
                                      : "Click to copy token"
                                    : "Click to reveal token"}
                                </TooltipContent>
                              </Tooltip>
                            </InputGroup>
                          ) : (
                            <InputGroup className="flex-1">
                              <InputGroupInput
                                id="settings-hf-token"
                                type={showNewToken ? "text" : "password"}
                                value={tokenInput}
                                aria-invalid={Boolean(tokenError)}
                                onChange={(e) => {
                                  setTokenInput(e.target.value);
                                  if (tokenServerError) setTokenServerError(null);
                                }}
                                placeholder="hf_xxxxxxxxxxxxxxxxxxxxxxxx"
                                className="font-mono text-xs"
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                              />
                              <InputGroupAddon align="inline-end" className="gap-1.5">
                                <Separator orientation="vertical" className="h-4 self-center" />
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <InputGroupButton
                                        size="icon-xs"
                                        aria-pressed={showNewToken}
                                        aria-label={showNewToken ? "Hide token" : "Show token"}
                                        onClick={() => setShowNewToken((prev) => !prev)}
                                      />
                                    }
                                  >
                                    {showNewToken ? (
                                      <EyeOff className="size-3.5" />
                                    ) : (
                                      <Eye className="size-3.5" />
                                    )}
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {showNewToken ? "Hide token" : "Show token"}
                                  </TooltipContent>
                                </Tooltip>
                              </InputGroupAddon>
                            </InputGroup>
                          )}

                          {settings?.hf_token_source === "settings" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={saving || validating}
                              onClick={() => setConfirmClearOpen(true)}
                              title="Remove saved token"
                            >
                              <Trash2 className="size-3.5" />
                              Clear
                            </Button>
                          )}
                        </div>

                        {tokenError && <FieldError className="text-xs">{tokenError}</FieldError>}

                        <FieldDescription className="text-xs leading-relaxed">
                          Stored locally in your LoRA Studio database and passed to VLM auto-taggers
                          and training jobs. Eliminates anonymous IP rate limits (429) and unlocks
                          gated models (Flux, SD3.5).{" "}
                          <a
                            href="https://huggingface.co/settings/tokens"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-primary underline underline-offset-2"
                          >
                            Create a read token
                            <ExternalLink className="size-3" />
                          </a>
                        </FieldDescription>
                      </Field>

                      <FieldSeparator />

                      {/* Cache-first loading */}
                      <Field orientation="horizontal" className="justify-between gap-4">
                        <FieldContent>
                          <FieldLabel
                            htmlFor="settings-offline-first"
                            className="text-xs font-medium"
                          >
                            Cache-first model loading
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            Load VLM weights from the local Hugging Face cache first (
                            <code>local_files_only=True</code>) and only contact the Hub when a
                            model is not downloaded yet.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="settings-offline-first"
                          checked={offlineFirst}
                          onCheckedChange={(checked) => setOfflineFirst(checked)}
                        />
                      </Field>

                      {/* Disable Hub Kernels */}
                      <Field orientation="horizontal" className="justify-between gap-4">
                        <FieldContent>
                          <FieldLabel
                            htmlFor="settings-disable-kernels"
                            className="text-xs font-medium"
                          >
                            Disable Hugging Face Hub Kernels
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            Sets <code>USE_HUB_KERNELS=0</code> so Transformers uses built-in
                            PyTorch ops instead of querying <code>/api/kernels/...</code> on every
                            run.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="settings-disable-kernels"
                          checked={disableHubKernels}
                          onCheckedChange={(checked) => setDisableHubKernels(checked)}
                        />
                      </Field>

                      {error && (
                        <Alert variant="destructive">
                          <AlertDescription className="text-xs">{error}</AlertDescription>
                        </Alert>
                      )}
                    </FieldGroup>
                  ))}

                {/* MODELS & STORAGE SCOPE */}
                {activeScope === "models" && (
                  <ModelsStorageSection backendReady={backendStatus.state === "ready"} />
                )}

                {/* UPDATES SCOPE */}
                {activeScope === "updates" && (
                  <FieldGroup>
                    {/* Version & Manual Check Card */}
                    <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold">
                              LoRA Studio v{updater.appVersion}
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {updater.supported ? "Desktop" : "Web"}
                            </Badge>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {updater.status === "unsupported" &&
                              "In-app updates are available in the LoRA Studio desktop app."}
                            {updater.status === "idle" &&
                              `Last checked: ${formatLastChecked(updater.lastCheckedAt)}`}
                            {updater.status === "checking" && "Checking GitHub Releases..."}
                            {updater.status === "up-to-date" &&
                              `You're on the latest version · Checked ${formatLastChecked(updater.lastCheckedAt)}`}
                            {updater.status === "available" &&
                              updater.availableUpdate &&
                              `Version v${updater.availableUpdate.version} is ready to download.`}
                            {updater.status === "downloading" &&
                              "Downloading and installing update package..."}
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
                            disabled={
                              updater.status === "checking" || updater.status === "downloading"
                            }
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
                                  v{updater.availableUpdate.currentVersion} → v
                                  {updater.availableUpdate.version}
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

                            <div className="flex justify-end gap-2">
                              {updater.status === "ready-to-restart" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleRestartForUpdate()}
                                >
                                  <RefreshCw className="size-3.5" />
                                  Restart to Apply
                                </Button>
                              ) : (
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
                                  {updater.status === "downloading"
                                    ? "Downloading..."
                                    : "Download & Install"}
                                </Button>
                              )}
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
                          Check for new LoRA Studio desktop releases in the background on startup
                          and notify you when an update is available.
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
                )}

                {/* SYSTEM & DATA SCOPE */}
                {activeScope === "system" && (
                  <FieldGroup>
                    <Field>
                      <FieldTitle className="flex items-center gap-1.5 text-xs">
                        <FolderOpen className="size-3.5 text-muted-foreground" />
                        Storage &amp; Paths
                      </FieldTitle>
                      <div className="mt-1 space-y-2">
                        {health?.data_dir && (
                          <PathCopyRow label="Data Directory" value={health.data_dir} />
                        )}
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
                          Mode:{" "}
                          <span className="font-medium">{backendStatus.mode.toUpperCase()}</span>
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
                        Generate an anonymized diagnostic archive (.zip) or open a pre-filled GitHub
                        Issue with your hardware profile and sanitized logs. Tokens, usernames, and
                        prompts are stripped automatically.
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
                        Version v{updater.appVersion} · Local-first Photo LoRA dataset and training
                        studio.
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
                )}
              </div>

              {/* Contextual Footer: Save bar for Hugging Face scope, Close button otherwise */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/40 px-5 py-3">
                {activeScope === "huggingface" ? (
                  <>
                    <div className="text-[11px] text-muted-foreground">
                      {hasUnsavedHfChanges
                        ? "You have unsaved Hugging Face changes."
                        : "All Hugging Face settings are saved."}
                    </div>
                    <div className="flex items-center gap-2">
                      {hasUnsavedHfChanges && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || validating}
                          onClick={handleDiscardHfChanges}
                        >
                          Discard
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleSaveHfSettings()}
                        disabled={
                          loading ||
                          saving ||
                          validating ||
                          !hasUnsavedHfChanges ||
                          Boolean(tokenFormatError)
                        }
                      >
                        {(saving || validating) && <Spinner className="size-3.5" />}
                        {validating ? "Verifying token..." : "Save Changes"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[11px] text-muted-foreground">
                      Changes in this section apply immediately.
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={onClose}>
                      Done
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove saved token?</AlertDialogTitle>
            <AlertDialogDescription>
              This will delete your saved Hugging Face token
              {settings?.hf_token_preview ? ` (${settings.hf_token_preview})` : ""} from LoRA Studio
              settings. You can enter a new token afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={saving}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              disabled={saving}
              onClick={() => void handleClearToken()}
            >
              {saving && <Spinner className="size-3.5" />}
              Remove token
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
      <DiagnosticReportDialog open={diagnosticDialogOpen} onOpenChange={setDiagnosticDialogOpen} />
    </>
  );
}
