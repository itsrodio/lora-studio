import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api, type RemoteServerConfigResponse, type RemoteServerProbeResponse } from "@/lib/api";

interface RemoteServerSettingsSectionProps {
  backendReady: boolean;
}

export function RemoteServerSettingsSection({ backendReady }: RemoteServerSettingsSectionProps) {
  const [config, setConfig] = useState<RemoteServerConfigResponse | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [loading, setLoading] = useState(backendReady);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [updatingRemote, setUpdatingRemote] = useState(false);
  const [probe, setProbe] = useState<RemoteServerProbeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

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
        if (active) syncFromConfig(res);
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
    } catch (err) {
      setEnabled(!nextEnabled);
      setError(err instanceof Error ? err.message : "Failed to update setting");
    }
  };

  const handleSave = async () => {
    setError(null);
    setSaving(true);
    try {
      const trimmedUrl = urlInput.trim();
      const updated = await api.updateRemoteServerConfig({
        enabled,
        url: trimmedUrl,
        name: nameInput.trim(),
        clear_token: false,
        ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
      });
      syncFromConfig(updated);
      setTokenInput("");
      toast.success("Remote GPU server settings saved");
      if (updated.url) {
        const probeRes = await api.probeRemoteServer({});
        setProbe(probeRes);
      } else {
        setProbe(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save remote server settings");
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = async () => {
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateRemoteServerConfig({ clear_token: true });
      setConfig(updated);
      setTokenInput("");
      toast.info("Cleared saved remote API token");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear token");
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl && !config?.url) {
      setError("Enter a remote server URL first.");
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

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
        <Spinner className="size-4 text-primary" />
        <span>Loading remote GPU configuration...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/20 px-4 py-3">
        <div className="space-y-0.5">
          <div className="text-xs font-medium text-foreground">Enable Remote GPU Execution</div>
          <p className="text-[11px] text-muted-foreground">
            Show a Remote GPU target toggle in Training Studio to offload runs to a headless Linux
            or cloud GPU server.
          </p>
        </div>
        <Switch
          checked={enabled}
          disabled={!backendReady || saving}
          onCheckedChange={(checked) => void handleToggleEnabled(Boolean(checked))}
          aria-label="Enable Remote GPU Execution"
        />
      </div>

      <div className="space-y-3 rounded-xl border p-4">
        <Field>
          <FieldLabel htmlFor="remote-server-url" className="text-xs">
            Remote Headless Server URL
          </FieldLabel>
          <Input
            id="remote-server-url"
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="http://192.168.1.50:8420 or https://gpu.example.com"
          />
          <FieldDescription className="text-[11px]">
            Base HTTP(S) URL of a running <code>lora-studio</code> headless backend (default port{" "}
            <code>8420</code>).
          </FieldDescription>
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="remote-server-name" className="text-xs">
              Display Label (Optional)
            </FieldLabel>
            <Input
              id="remote-server-name"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Home RTX 4090 / RunPod"
            />
          </Field>

          <Field>
            <FieldLabel
              htmlFor="remote-server-token"
              className="flex items-center justify-between text-xs"
            >
              <span>API Bearer Token</span>
              {config?.token_configured && (
                <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
                  Saved: {config.token_preview}
                </Badge>
              )}
            </FieldLabel>
            <div className="flex items-center gap-1.5">
              <Input
                id="remote-server-token"
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder={
                  config?.token_configured
                    ? "Leave blank to keep saved token"
                    : "Optional Bearer token"
                }
              />
              {config?.token_configured && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => void handleClearToken()}
                  title="Clear saved token"
                  aria-label="Clear saved token"
                >
                  <Trash2 className="size-3.5 text-destructive" />
                </Button>
              )}
            </div>
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!backendReady || probing}
            onClick={() => void handleTestConnection()}
          >
            {probing ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
            Test Connection
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!backendReady || saving}
            onClick={() => void handleSave()}
          >
            {saving && <Spinner className="size-3.5" />}
            Save Remote Server
          </Button>
        </div>
      </div>

      {probe && (
        <div className="space-y-3 rounded-xl border bg-muted/15 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-foreground">
              {probe.reachable && probe.auth_ok ? (
                <CheckCircle2 className="size-4 text-emerald-500" />
              ) : (
                <XCircle className="size-4 text-destructive" />
              )}
              <span>
                {probe.reachable && probe.auth_ok
                  ? "Connected"
                  : probe.reachable
                    ? "Authentication Failed"
                    : "Unreachable"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {probe.remote_version && (
                <Badge variant="outline" className="h-5 px-1.5 font-mono text-[10px]">
                  Remote v{probe.remote_version}
                </Badge>
              )}
              <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px]">
                <ShieldCheck className="size-3" />
                {probe.auth_required ? "Token Auth" : "Open"}
              </Badge>
            </div>
          </div>

          {probe.error && <p className="text-[11px] text-destructive">{probe.error}</p>}

          {probe.reachable && probe.auth_ok && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-2 rounded-lg border bg-background/60 px-3 py-2">
                <Cpu className="size-3.5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {probe.gpus?.[0]?.name ?? "No GPU detected"}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {probe.gpus?.[0]
                      ? `${(probe.gpus[0].vram_total_mb / 1024).toFixed(1)} GB VRAM · ${probe.gpus[0].vendor.toUpperCase()}`
                      : "CPU-only host"}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 rounded-lg border bg-background/60 px-3 py-2">
                <Server className="size-3.5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {probe.engine_health
                      ? `${probe.engine_health.engine} (${probe.engine_health.ready ? "Ready" : "Not ready"})`
                      : "Engine unknown"}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {probe.engine_health?.torch_version
                      ? `PyTorch ${probe.engine_health.torch_version}`
                      : "Remote training backend"}
                  </div>
                </div>
              </div>
            </div>
          )}

          {probe.version_mismatch && (
            <Alert className="border-amber-500/30 bg-amber-500/5">
              <AlertTriangle className="text-amber-500" />
              <AlertTitle className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  Version skew: Local v{probe.local_version} vs Remote v{probe.remote_version}
                </span>
                {probe.can_remote_update && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      disabled={updatingRemote}
                      onClick={() => void handleRemoteUpdate("install")}
                    >
                      {updatingRemote ? (
                        <Spinner className="size-3" />
                      ) : (
                        <Download className="size-3" />
                      )}
                      Update Remote Server
                    </Button>
                    {probe.remote_update_status?.status === "ready-to-restart" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={updatingRemote}
                        onClick={() => void handleRemoteUpdate("restart")}
                      >
                        Restart Remote
                      </Button>
                    )}
                  </div>
                )}
              </AlertTitle>
              <AlertDescription className="text-[11px]">
                Keep local and remote LoRA Studio versions aligned so training schemas and job SSE
                events match cleanly.
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      <div className="rounded-xl border border-dashed bg-muted/15 px-3.5 py-2.5 text-[11px] text-muted-foreground">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
          <Terminal className="size-3.5" />
          Headless server launch command
        </div>
        <code className="block overflow-x-auto font-mono text-[10px]">
          lora-studio --host 0.0.0.0 --port 8420 --token &quot;your-secret-token&quot;
        </code>
      </div>
    </div>
  );
}
