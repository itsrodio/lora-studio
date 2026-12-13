import { CheckCircle2, ExternalLink, Eye, EyeOff, KeyRound, Settings2, Trash2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { TelegramSpoiler } from "@/components/ui/telegram-spoiler";
import { type AppSettingsResponse, api } from "@/lib/api";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

function formatMaskedSavedToken(preview: string | null | undefined): string {
  const trimmed = preview?.trim();
  if (!trimmed) {
    return "hf_••••••••••••••••••••••••••••";
  }
  if (trimmed.includes("…") || trimmed.includes("...")) {
    return trimmed.replace(/…|\.{3}/, "••••••••••••••••••••");
  }
  return trimmed;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [offlineFirst, setOfflineFirst] = useState(true);
  const [disableHubKernels, setDisableHubKernels] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasSavedToken = Boolean(settings?.hf_token_configured);
  const maskedSavedToken = formatMaskedSavedToken(settings?.hf_token_preview);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setTokenInput("");
    setShowToken(false);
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
  }, [open]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const trimmedToken = tokenInput.trim();
      const updated = await api.updateAppSettings({
        ...(trimmedToken ? { hf_token: trimmedToken } : {}),
        clear_hf_token: false,
        hf_offline_first: offlineFirst,
        hf_disable_hub_kernels: disableHubKernels,
      });
      setSettings(updated);
      setTokenInput("");
      toast.success("Settings saved");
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
      setShowToken(false);
      setConfirmClearOpen(false);
      toast.success("Saved Hugging Face token removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear token");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="size-4 text-primary" />
            Studio Settings
          </DialogTitle>
          <DialogDescription>
            Configure Hugging Face authentication and model-loading behavior for Auto-Tagging and
            LoRA training.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
            <Spinner className="mr-2 size-4" />
            Loading settings...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Hugging Face Token */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="settings-hf-token" className="flex items-center gap-1.5 text-xs">
                  <KeyRound className="size-3.5 text-muted-foreground" />
                  Hugging Face Token (HF_TOKEN)
                </Label>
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
                <div className="relative flex-1">
                  <Input
                    id="settings-hf-token"
                    type={showToken ? "text" : "password"}
                    value={hasSavedToken ? "" : tokenInput}
                    disabled={hasSavedToken}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={hasSavedToken ? "" : "hf_xxxxxxxxxxxxxxxxxxxxxxxx"}
                    className="pr-9 font-mono text-xs"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                  {hasSavedToken && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 right-9 left-2.5 flex items-center overflow-hidden"
                    >
                      <TelegramSpoiler revealed={showToken} className="font-mono text-xs">
                        {maskedSavedToken}
                      </TelegramSpoiler>
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-pressed={showToken}
                    aria-label={showToken ? "Hide token" : "Show token"}
                    onClick={() => setShowToken((prev) => !prev)}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  >
                    {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                </div>

                {settings?.hf_token_source === "settings" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => setConfirmClearOpen(true)}
                    title="Remove saved token"
                  >
                    <Trash2 className="size-3.5" />
                    Clear
                  </Button>
                )}
              </div>

              <p className="text-[11px] leading-relaxed text-muted-foreground">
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
              </p>
            </div>

            <Separator />

            {/* Cache-first loading */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="settings-offline-first" className="text-xs font-medium">
                  Cache-first model loading
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Load VLM weights from the local Hugging Face cache first (
                  <code>local_files_only=True</code>) and only contact the Hub when a model is not
                  downloaded yet.
                </p>
              </div>
              <Switch
                id="settings-offline-first"
                checked={offlineFirst}
                onCheckedChange={(checked) => setOfflineFirst(checked)}
              />
            </div>

            {/* Disable Hub Kernels */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="settings-disable-kernels" className="text-xs font-medium">
                  Disable Hugging Face Hub Kernels
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Sets <code>USE_HUB_KERNELS=0</code> so Transformers uses built-in PyTorch ops
                  instead of querying <code>/api/kernels/...</code> on every run.
                </p>
              </div>
              <Switch
                id="settings-disable-kernels"
                checked={disableHubKernels}
                onCheckedChange={(checked) => setDisableHubKernels(checked)}
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSave()}
            disabled={loading || saving}
          >
            {saving && <Spinner className="size-3.5" />}
            Save Settings
          </Button>
        </DialogFooter>
      </DialogContent>

      <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove saved token?</DialogTitle>
            <DialogDescription>
              This will delete your saved Hugging Face token
              {settings?.hf_token_preview ? ` (${settings.hf_token_preview})` : ""} from LoRA Studio
              settings. You can enter a new token afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => setConfirmClearOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={saving}
              onClick={() => void handleClearToken()}
            >
              {saving && <Spinner className="size-3.5" />}
              Remove token
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
