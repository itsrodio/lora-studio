import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { notifyRemoteServerChanged } from "@/hooks/useRemoteServerStatus";
import { api, type RemoteServerConfigResponse, type RemoteServerProbeResponse } from "@/lib/api";
import { formatMaskedRemoteToken, parsePairingInput } from "./remote-pairing";
import { useTokenSpoiler } from "./useTokenSpoiler";

export function useRemoteClientSettings(backendReady: boolean) {
  const [config, setConfig] = useState<RemoteServerConfigResponse | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [editingToken, setEditingToken] = useState(false);
  const [showNewToken, setShowNewToken] = useState(false);
  const [pairingInput, setPairingInput] = useState("");
  const [loading, setLoading] = useState(backendReady);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [updatingRemote, setUpdatingRemote] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [probe, setProbe] = useState<RemoteServerProbeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const spoiler = useTokenSpoiler({
    fetchToken: async () => {
      const res = await api.revealRemoteServerToken();
      return res.token ?? null;
    },
    copiedToast: "Remote API token copied",
  });
  const { reset: resetSpoiler } = spoiler;

  const syncFromConfig = useCallback((res: RemoteServerConfigResponse) => {
    setConfig(res);
    setEnabled(res.enabled);
    setUrlInput(res.url ?? "");
    setNameInput(res.name ?? "");
  }, []);

  useEffect(() => {
    if (!backendReady) return;
    let active = true;
    api
      .getRemoteServerConfig()
      .then((res) => {
        if (!active) return;
        syncFromConfig(res);
        if (res.url) {
          void api
            .probeRemoteServer({})
            .then((p) => {
              if (active) setProbe(p);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load remote server settings");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendReady, syncFromConfig]);

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    setEnabled(nextEnabled);
    setError(null);
    try {
      const updated = await api.updateRemoteServerConfig({
        enabled: nextEnabled,
        clear_token: false,
      });
      setConfig(updated);
      notifyRemoteServerChanged();
    } catch (err) {
      setEnabled(!nextEnabled);
      setError(err instanceof Error ? err.message : "Failed to update setting");
    }
  };

  const saveAndProbe = async (overrides?: {
    enabled?: boolean;
    url?: string;
    name?: string;
    token?: string;
    clear_token?: boolean;
  }) => {
    const nextEnabled = overrides?.enabled ?? enabled;
    const nextUrl = (overrides?.url ?? urlInput).trim();
    const nextName = (overrides?.name ?? nameInput).trim();
    const nextToken = (overrides?.token ?? tokenInput).trim();
    const nextClearToken = Boolean(overrides?.clear_token);

    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateRemoteServerConfig({
        enabled: nextEnabled,
        url: nextUrl,
        name: nextName,
        clear_token: nextClearToken,
        ...(nextToken ? { token: nextToken } : {}),
      });
      syncFromConfig(updated);
      setTokenInput("");
      setEditingToken(false);
      setShowNewToken(false);
      resetSpoiler();
      notifyRemoteServerChanged();

      if (updated.url) {
        const probeRes = await api.probeRemoteServer({});
        setProbe(probeRes);
        if (probeRes.reachable && probeRes.auth_ok) {
          toast.success(`Saved and connected to ${updated.name || probeRes.url}`);
        } else {
          toast.warning(probeRes.error ?? "Settings saved, but remote check failed");
        }
      } else {
        setProbe(null);
        toast.success("Remote GPU settings saved");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save remote server settings");
    } finally {
      setSaving(false);
    }
  };

  const applyPairingPayload = async (rawText: string) => {
    setError(null);
    try {
      const bundle = parsePairingInput(rawText);
      setEnabled(true);
      setUrlInput(bundle.url);
      if (bundle.name !== undefined) setNameInput(bundle.name);
      if (bundle.token) setTokenInput(bundle.token);
      setPairingInput("");
      await saveAndProbe({
        enabled: true,
        url: bundle.url,
        name: bundle.name ?? nameInput,
        token: bundle.token,
        clear_token: !bundle.token,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import pairing config");
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    await applyPairingPayload(await file.text());
  };

  const handleClearToken = async () => {
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateRemoteServerConfig({ clear_token: true });
      setConfig(updated);
      setTokenInput("");
      setEditingToken(false);
      setShowNewToken(false);
      resetSpoiler();
      setConfirmClearOpen(false);
      notifyRemoteServerChanged();
      toast.info("Cleared saved remote API token");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear token");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveServer = async () => {
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateRemoteServerConfig({
        enabled: false,
        url: "",
        name: "",
        clear_token: true,
      });
      syncFromConfig(updated);
      setTokenInput("");
      setEditingToken(false);
      setShowNewToken(false);
      setPairingInput("");
      setProbe(null);
      resetSpoiler();
      setConfirmRemoveOpen(false);
      notifyRemoteServerChanged();
      toast.success("Remote GPU configuration removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove remote configuration");
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl && !config?.url) {
      setError("Enter a remote server URL or import a pairing config first.");
      return;
    }
    setError(null);
    setProbing(true);
    try {
      const res = await api.probeRemoteServer({
        ...(trimmedUrl ? { url: trimmedUrl } : {}),
        ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
      });
      setProbe(res);
      if (res.reachable && res.auth_ok) {
        toast.success(`Connected to ${res.url}`);
      } else {
        toast.error(res.error ?? "Remote connection check failed");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to probe remote server";
      setError(msg);
      toast.error(msg);
    } finally {
      setProbing(false);
    }
  };

  const handleRemoteUpdate = async (action: "install" | "restart") => {
    const trimmedUrl = urlInput.trim();
    setUpdatingRemote(true);
    setError(null);
    try {
      const res = await api.updateRemoteServer({
        action,
        ...(trimmedUrl ? { url: trimmedUrl } : {}),
        ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
      });
      toast.success(res.message);
      window.setTimeout(
        () => {
          void handleTestConnection();
        },
        action === "restart" ? 3000 : 1200,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update remote server";
      setError(msg);
      toast.error(msg);
    } finally {
      setUpdatingRemote(false);
    }
  };

  const hasSavedToken = Boolean(config?.token_configured);
  const hasSavedConfig = Boolean(
    config?.url || config?.name || config?.token_configured || config?.enabled,
  );
  const hasUnsavedChanges =
    Boolean(tokenInput.trim()) ||
    urlInput.trim() !== (config?.url ?? "") ||
    nameInput.trim() !== (config?.name ?? "");

  return {
    config,
    enabled,
    urlInput,
    setUrlInput,
    nameInput,
    setNameInput,
    tokenInput,
    setTokenInput,
    editingToken,
    setEditingToken,
    showNewToken,
    setShowNewToken,
    pairingInput,
    setPairingInput,
    loading,
    saving,
    probing,
    updatingRemote,
    confirmClearOpen,
    setConfirmClearOpen,
    confirmRemoveOpen,
    setConfirmRemoveOpen,
    probe,
    error,
    spoiler,
    hasSavedToken,
    hasSavedConfig,
    hasUnsavedChanges,
    maskedToken: formatMaskedRemoteToken(config?.token_preview),
    handleToggleEnabled,
    saveAndProbe,
    applyPairingPayload,
    handleImportFile,
    handleClearToken,
    handleRemoveServer,
    handleTestConnection,
    handleRemoteUpdate,
  };
}
