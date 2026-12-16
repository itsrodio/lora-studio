import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { type AppSettingsResponse, api } from "@/lib/api";
import {
  AUTO_HIDE_AFTER_COPY_MS,
  AUTO_HIDE_REVEALED_MS,
  formatMaskedSavedToken,
  validateTokenFormat,
} from "./settings-helpers";

interface UseHuggingFaceSettingsParams {
  settings: AppSettingsResponse | null;
  onSettingsChange: (updated: AppSettingsResponse) => void;
}

export function useHuggingFaceSettings({
  settings,
  onSettingsChange,
}: UseHuggingFaceSettingsParams) {
  const [tokenInput, setTokenInput] = useState("");
  const [showNewToken, setShowNewToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenRevealed, setTokenRevealed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [offlineFirst, setOfflineFirst] = useState(true);
  const [disableHubKernels, setDisableHubKernels] = useState(true);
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

  const syncFromSettings = useCallback((data: AppSettingsResponse) => {
    setOfflineFirst(Boolean(data.hf_offline_first ?? true));
    setDisableHubKernels(Boolean(data.hf_disable_hub_kernels ?? true));
  }, []);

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
      onSettingsChange(updated);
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
      onSettingsChange(updated);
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

  return {
    tokenInput,
    setTokenInput,
    showNewToken,
    setShowNewToken,
    revealedToken,
    tokenRevealed,
    copied,
    confirmClearOpen,
    setConfirmClearOpen,
    offlineFirst,
    setOfflineFirst,
    disableHubKernels,
    setDisableHubKernels,
    validating,
    saving,
    tokenServerError,
    setTokenServerError,
    error,
    hasSavedToken,
    maskedSavedToken,
    tokenFormatError,
    tokenError,
    hasUnsavedHfChanges,
    syncFromSettings,
    handleRevealToken,
    handleCopyToken,
    handleSaveHfSettings,
    handleDiscardHfChanges,
    handleClearToken,
  };
}
