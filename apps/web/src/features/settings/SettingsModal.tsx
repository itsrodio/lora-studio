import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Monitor,
  Moon,
  Settings2,
  Sun,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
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
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { TelegramSpoiler } from "@/components/ui/telegram-spoiler";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AppSettingsResponse, api } from "@/lib/api";
import { isThemeMode, type ResolvedTheme, type ThemeMode } from "@/lib/theme";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  theme: ThemeMode;
  systemTheme: ResolvedTheme;
  onThemeChange: (theme: ThemeMode) => void;
}

const AUTO_HIDE_REVEALED_MS = 10_000;
const AUTO_HIDE_AFTER_COPY_MS = 4_000;
const HF_TOKEN_PATTERN = /^hf_[A-Za-z0-9_-]{7,}$/;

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

export function SettingsModal({
  open,
  onClose,
  theme,
  systemTheme,
  onThemeChange,
}: SettingsModalProps) {
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [showNewToken, setShowNewToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenRevealed, setTokenRevealed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [offlineFirst, setOfflineFirst] = useState(true);
  const [disableHubKernels, setDisableHubKernels] = useState(true);
  const [loading, setLoading] = useState(false);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tokenServerError, setTokenServerError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);

  const hasSavedToken = Boolean(settings?.hf_token_configured);
  const maskedSavedToken = formatMaskedSavedToken(settings?.hf_token_preview);
  const tokenFormatError = !hasSavedToken ? validateTokenFormat(tokenInput) : null;
  const tokenError = !hasSavedToken ? (tokenFormatError ?? tokenServerError) : null;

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
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      clearAutoHideTimer();
    };
  }, [clearAutoHideTimer]);

  useEffect(() => {
    if (!open) {
      clearAutoHideTimer();
      setRevealedToken(null);
      setTokenRevealed(false);
      setCopied(false);
      return;
    }

    let active = true;
    clearAutoHideTimer();
    setLoading(true);
    setError(null);
    setTokenServerError(null);
    setTokenInput("");
    setShowNewToken(false);
    setRevealedToken(null);
    setTokenRevealed(false);
    setCopied(false);
    setConfirmClearOpen(false);

    api
      .getAppSettings()
      .then((data) => {
        if (!active) return;
        setSettings(data);
        setOfflineFirst(Boolean(data.hf_offline_first ?? true));
        setDisableHubKernels(Boolean(data.hf_disable_hub_kernels ?? true));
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
  }, [clearAutoHideTimer, open]);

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
      if (res.hf_token) {
        setRevealedToken(res.hf_token);
        setTokenRevealed(true);
        scheduleAutoHide(AUTO_HIDE_REVEALED_MS);
      } else {
        toast.error("No saved token available to reveal");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reveal token");
    } finally {
      setRevealing(false);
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

  const handleSave = async () => {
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
        toast.warning("Settings saved — could not verify token online");
      } else if (verifiedUsername) {
        toast.success(`Settings saved (verified as @${verifiedUsername})`);
      } else {
        toast.success("Settings saved");
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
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

  return (
    <>
      <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings2 className="size-4 text-primary" />
              Studio Settings
            </DialogTitle>
            <DialogDescription>
              Configure appearance, Hugging Face authentication, and model-loading behavior.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
              <Spinner className="mr-2 size-4" />
              Loading settings...
            </div>
          ) : (
            <FieldGroup>
              {/* Appearance / Theme */}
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
                  Stored locally in your LoRA Studio database and passed to VLM auto-taggers and
                  training jobs. Eliminates anonymous IP rate limits (429) and unlocks gated models
                  (Flux, SD3.5).{" "}
                  <a
                    href="https://huggingface.co/settings/tokens"
                    target="_blank"
                    rel="noreferrer"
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
                  <FieldLabel htmlFor="settings-offline-first" className="text-xs font-medium">
                    Cache-first model loading
                  </FieldLabel>
                  <FieldDescription className="text-xs">
                    Load VLM weights from the local Hugging Face cache first (
                    <code>local_files_only=True</code>) and only contact the Hub when a model is not
                    downloaded yet.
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
                  <FieldLabel htmlFor="settings-disable-kernels" className="text-xs font-medium">
                    Disable Hugging Face Hub Kernels
                  </FieldLabel>
                  <FieldDescription className="text-xs">
                    Sets <code>USE_HUB_KERNELS=0</code> so Transformers uses built-in PyTorch ops
                    instead of querying <code>/api/kernels/...</code> on every run.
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
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              disabled={saving || validating}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSave()}
              disabled={loading || saving || validating || Boolean(tokenFormatError)}
            >
              {(saving || validating) && <Spinner className="size-3.5" />}
              {validating ? "Verifying token..." : "Save Settings"}
            </Button>
          </DialogFooter>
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
    </>
  );
}
