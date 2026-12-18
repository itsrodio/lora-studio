import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  RefreshCw,
  Shield,
  ShieldOff,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { TelegramSpoiler } from "@/components/ui/telegram-spoiler";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  api,
  type HostAccessStatusResponse,
  setApiAuthToken,
  type SystemInfoResponse,
} from "@/lib/api";
import {
  buildQuickPickUrls,
  downloadPairingFile,
  encodePairingCode,
  formatMaskedRemoteToken,
  suggestHostUrl,
} from "./remote-pairing";
import { useTokenSpoiler } from "./useTokenSpoiler";

interface RemoteHostPanelProps {
  backendReady: boolean;
  systemInfo: SystemInfoResponse | null;
}

export function RemoteHostPanel({ backendReady, systemInfo }: RemoteHostPanelProps) {
  const [status, setStatus] = useState<HostAccessStatusResponse | null>(null);
  const [advertisedUrl, setAdvertisedUrl] = useState("");
  const [serverLabel, setServerLabel] = useState("");
  const [loading, setLoading] = useState(backendReady);
  const [mutating, setMutating] = useState(false);
  const [copiedPairing, setCopiedPairing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"rotate" | "revoke" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const spoiler = useTokenSpoiler({
    fetchToken: async () => {
      const res = await api.revealHostAccessToken();
      return res.token ?? null;
    },
    copiedToast: "Host access key copied",
  });
  const { prime: primeSpoiler, reset: resetSpoiler } = spoiler;

  const primaryGpuName = systemInfo?.gpus?.[0]?.name;

  const loadStatus = useCallback(
    async (preserveInputs = false) => {
      try {
        const res = await api.getHostAccessStatus();
        setStatus(res);
        if (!preserveInputs) {
          setAdvertisedUrl((prev) => prev || suggestHostUrl(res));
          setServerLabel((prev) => prev || primaryGpuName || res.server_name || "Headless GPU");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load host access status");
      }
    },
    [primaryGpuName],
  );

  useEffect(() => {
    if (!backendReady) return;
    let active = true;
    api
      .getHostAccessStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        setAdvertisedUrl((prev) => prev || suggestHostUrl(res));
        setServerLabel((prev) => prev || primaryGpuName || res.server_name || "Headless GPU");
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load host access status");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendReady, primaryGpuName]);

  const handleGenerateOrRotate = async () => {
    setMutating(true);
    setError(null);
    try {
      const res = await api.rotateHostAccessToken();
      setApiAuthToken(res.token);
      await api.createAuthSession(res.token).catch(() => {});
      setStatus(res.status);
      primeSpoiler(res.token);
      setConfirmAction(null);
      toast.success(
        confirmAction === "rotate"
          ? "Rotated host access key — previous keys are now invalid"
          : "Generated new host access key",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate host access key");
    } finally {
      setMutating(false);
    }
  };

  const handleRevoke = async () => {
    setMutating(true);
    setError(null);
    try {
      const updated = await api.revokeHostAccessToken();
      setApiAuthToken(null);
      await api.deleteAuthSession().catch(() => {});
      setStatus(updated);
      resetSpoiler();
      setConfirmAction(null);
      toast.info("Revoked host access key (server is now open without Bearer auth)");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke host access key");
    } finally {
      setMutating(false);
    }
  };

  const resolvePairingBundle = async () => {
    const cleanUrl = advertisedUrl.trim().replace(/\/+$/, "");
    if (!cleanUrl || (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://"))) {
      throw new Error("Enter a valid http:// or https:// Advertised Server URL first.");
    }
    let tokenValue = spoiler.revealedToken;
    if (status?.token_configured && !tokenValue) {
      const revealed = await api.revealHostAccessToken();
      tokenValue = revealed.token ?? null;
      if (tokenValue) primeSpoiler(tokenValue);
    }
    return {
      v: 1 as const,
      url: cleanUrl,
      ...(serverLabel.trim() ? { name: serverLabel.trim() } : {}),
      ...(tokenValue ? { token: tokenValue } : {}),
    };
  };

  const handleCopyPairingCode = async () => {
    setError(null);
    try {
      const bundle = await resolvePairingBundle();
      const code = encodePairingCode(bundle);
      await navigator.clipboard.writeText(code);
      setCopiedPairing(true);
      toast.success("Pairing code copied — paste it in your client's Remote GPU settings");
      window.setTimeout(() => setCopiedPairing(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create pairing code");
    }
  };

  const handleDownloadPairingFile = async () => {
    setError(null);
    try {
      const bundle = await resolvePairingBundle();
      const filename = downloadPairingFile(bundle);
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export pairing file");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
        <Spinner className="mr-2 size-4" />
        Loading host access key settings...
      </div>
    );
  }

  const tokenConfigured = Boolean(status?.token_configured);
  const isEnvPinned = status?.token_source === "env";
  const maskedToken = formatMaskedRemoteToken(status?.token_preview);
  const quickPickUrls = buildQuickPickUrls(status);
  const normalizedAdvertised = advertisedUrl.trim().replace(/\/+$/, "");

  return (
    <>
      <FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <Alert>
          <Shield className="size-3.5" />
          <AlertDescription className="text-xs">
            Use this tab on your <strong>headless GPU machine</strong> to issue an access key and
            export a 1-click pairing config for your laptop or desktop client.
          </AlertDescription>
        </Alert>

        {/* Host Incoming Access Key */}
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel className="text-xs">
              <KeyRound className="size-3.5 text-muted-foreground" />
              Server Access Key
            </FieldLabel>
            {tokenConfigured ? (
              <Badge variant="secondary" className="gap-1 text-[11px]">
                <CheckCircle2 className="size-3 text-emerald-500" />
                {isEnvPinned ? "Pinned (CLI / ENV)" : `Active (${status?.token_preview})`}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="gap-1 text-[11px] text-amber-600 dark:text-amber-400"
              >
                <AlertCircle className="size-3" />
                Open (No Auth)
              </Badge>
            )}
          </div>

          {tokenConfigured ? (
            <div className="flex items-center gap-1.5">
              <InputGroup className="flex-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <div className="flex min-w-0 flex-1 items-center overflow-hidden px-2.5" />
                    }
                  >
                    <TelegramSpoiler
                      revealed={spoiler.revealed}
                      onReveal={() => void spoiler.handleReveal()}
                      onRevealedClick={() => void spoiler.handleCopy()}
                      revealedLabel={spoiler.copied ? "Copied" : "Click to copy access key"}
                      maskText={maskedToken}
                      className="w-full font-mono text-xs"
                    >
                      {spoiler.revealedToken ?? maskedToken}
                    </TelegramSpoiler>
                  </TooltipTrigger>
                  <TooltipContent>
                    {spoiler.revealed
                      ? spoiler.copied
                        ? "Copied!"
                        : "Click to copy access key"
                      : "Click to reveal access key"}
                  </TooltipContent>
                </Tooltip>
              </InputGroup>

              {!isEnvPinned && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={mutating}
                    onClick={() => setConfirmAction("rotate")}
                  >
                    <RefreshCw className="size-3.5" />
                    Rotate
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={mutating}
                    onClick={() => setConfirmAction("revoke")}
                  >
                    <ShieldOff className="size-3.5 text-destructive" />
                    Revoke
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 px-3 py-2.5 text-xs">
              <span className="text-muted-foreground">
                No Bearer key active. Generate one to require authentication on remote API calls.
              </span>
              <Button
                type="button"
                size="sm"
                disabled={!backendReady || mutating}
                onClick={() => void handleGenerateOrRotate()}
              >
                {mutating ? <Spinner className="size-3.5" /> : <KeyRound className="size-3.5" />}
                Generate Key
              </Button>
            </div>
          )}

          {isEnvPinned && (
            <FieldDescription className="text-xs">
              Managed by <code>LORA_STUDIO_API_TOKEN</code> / <code>--token</code>. Unset it on the
              server process to rotate or revoke keys from the Web UI.
            </FieldDescription>
          )}
        </Field>

        <FieldSeparator />

        {/* Export Pairing Bundle */}
        <Field>
          <FieldLabel htmlFor="host-advertised-url" className="text-xs">
            Advertised Server URL (for Client Pairing)
          </FieldLabel>
          <Input
            id="host-advertised-url"
            type="url"
            value={advertisedUrl}
            onChange={(e) => setAdvertisedUrl(e.target.value)}
            placeholder="http://192.168.1.50:8420 or https://your-pod.example.com"
            className="font-mono text-xs"
          />
          {quickPickUrls.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-muted-foreground">Detected:</span>
              {quickPickUrls.map((entry) => {
                const selected = normalizedAdvertised === entry.url;
                return (
                  <Button
                    key={entry.url}
                    type="button"
                    size="xs"
                    variant={selected ? "secondary" : "outline"}
                    className="h-5 max-w-full px-2 text-[10px]"
                    onClick={() => setAdvertisedUrl(entry.url)}
                    title={entry.url}
                  >
                    <span className="font-medium">{entry.label}</span>
                    <span className="truncate font-mono text-muted-foreground">{entry.url}</span>
                  </Button>
                );
              })}
            </div>
          )}
          <FieldDescription className="text-xs">
            Auto-detects RunPod, Vast.ai, Hugging Face Spaces, Tailscale, LAN IPv4, or{" "}
            <code>LORA_STUDIO_PUBLIC_URL</code>. Adjust if using a custom reverse proxy.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="host-server-label" className="text-xs">
            Server Name (for Client Pairing)
          </FieldLabel>
          <Input
            id="host-server-label"
            type="text"
            value={serverLabel}
            onChange={(e) => setServerLabel(e.target.value)}
            placeholder="e.g. Home RTX 4090 / RunPod"
            className="text-xs"
          />
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button type="button" variant="ghost" size="xs" onClick={() => void loadStatus(true)}>
            <RefreshCw className="size-3" />
            Refresh Status
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!backendReady}
              onClick={() => void handleDownloadPairingFile()}
            >
              <Download className="size-3.5" />
              Download .json
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!backendReady}
              onClick={() => void handleCopyPairingCode()}
            >
              {copiedPairing ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copiedPairing ? "Copied Pairing Code" : "Copy Pairing Code"}
            </Button>
          </div>
        </div>

        <div className="rounded-lg border border-dashed bg-muted/15 px-3 py-2 text-[11px] text-muted-foreground">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
            <Terminal className="size-3" />
            Headless CLI launch (for binding to LAN / public interfaces)
          </div>
          <code className="block overflow-x-auto font-mono text-[10px]">
            lora-studio --host 0.0.0.0 --port {status?.default_port || 8420}
          </code>
        </div>
      </FieldGroup>

      <AlertDialog
        open={confirmAction !== null}
        onOpenChange={(open) => !open && setConfirmAction(null)}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmAction === "rotate" ? "Rotate host access key?" : "Revoke host access key?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction === "rotate"
                ? "Generating a new key immediately invalidates the old key. Paired clients will need the updated pairing code or key."
                : "Removing the key disables Bearer token protection until a new key is generated."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={mutating}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              disabled={mutating}
              onClick={() =>
                void (confirmAction === "rotate" ? handleGenerateOrRotate() : handleRevoke())
              }
            >
              {mutating && <Spinner className="size-3.5" />}
              {confirmAction === "rotate" ? "Rotate key" : "Revoke key"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
