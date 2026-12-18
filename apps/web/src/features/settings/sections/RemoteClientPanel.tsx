import {
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  FileUp,
  KeyRound,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useRef } from "react";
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
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RemoteProbeResultCard } from "./RemoteProbeResultCard";
import { useRemoteClientSettings } from "./useRemoteClientSettings";

interface RemoteClientPanelProps {
  backendReady: boolean;
}

export function RemoteClientPanel({ backendReady }: RemoteClientPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const client = useRemoteClientSettings(backendReady);

  if (client.loading) {
    return (
      <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
        <Spinner className="mr-2 size-4" />
        Loading remote GPU configuration...
      </div>
    );
  }

  const showingSavedSpoiler = client.hasSavedToken && !client.editingToken;

  return (
    <>
      <FieldGroup>
        {client.error && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{client.error}</AlertDescription>
          </Alert>
        )}

        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="remote-pairing-input" className="text-xs">
              <ClipboardPaste className="size-3.5 text-muted-foreground" />
              Quick Pair from Headless Server
            </FieldLabel>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.lorastudio-remote.json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void client.handleImportFile(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!backendReady || client.saving}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp className="size-3" />
              Import .json
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="remote-pairing-input"
              type="text"
              value={client.pairingInput}
              onChange={(e) => client.setPairingInput(e.target.value)}
              placeholder="Paste lorastudio-remote:v1:... code or JSON config"
              className="flex-1 font-mono text-xs"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!backendReady || client.saving || !client.pairingInput.trim()}
              onClick={() => void client.applyPairingPayload(client.pairingInput)}
            >
              Apply
            </Button>
          </div>
          <FieldDescription className="text-xs">
            Generate a pairing code or file in the GPU server&apos;s{" "}
            <strong>Host Access Key</strong> tab, then paste or import it here. You can edit URL or
            name below at any time.
          </FieldDescription>
        </Field>

        <FieldSeparator />

        <Field orientation="horizontal" className="items-center justify-between gap-4">
          <FieldContent>
            <FieldLabel htmlFor="remote-gpu-enabled" className="text-xs font-medium">
              Enable Remote GPU Execution
            </FieldLabel>
            <FieldDescription className="text-xs">
              Show the Remote GPU execution target in Training Studio and surface remote hardware
              status in the studio bar.
            </FieldDescription>
          </FieldContent>
          <Switch
            id="remote-gpu-enabled"
            checked={client.enabled}
            disabled={!backendReady || client.saving}
            onCheckedChange={(checked) => void client.handleToggleEnabled(Boolean(checked))}
          />
        </Field>

        <FieldSeparator />

        <Field>
          <FieldLabel htmlFor="remote-server-url" className="text-xs">
            Remote Server URL
          </FieldLabel>
          <Input
            id="remote-server-url"
            type="url"
            value={client.urlInput}
            onChange={(e) => client.setUrlInput(e.target.value)}
            placeholder="http://192.168.1.50:8420 or https://gpu.example.com"
            className="font-mono text-xs"
          />
          <FieldDescription className="text-xs">
            Editable HTTP(S) address of the remote LoRA Studio Headless instance (default port{" "}
            <code>8420</code>).
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="remote-server-name" className="text-xs">
            Display Label (Optional)
          </FieldLabel>
          <Input
            id="remote-server-name"
            type="text"
            value={client.nameInput}
            onChange={(e) => client.setNameInput(e.target.value)}
            placeholder="e.g. Home RTX 4090 / RunPod"
            className="text-xs"
          />
        </Field>

        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="remote-server-token" className="text-xs">
              <KeyRound className="size-3.5 text-muted-foreground" />
              API Bearer Token
            </FieldLabel>
            {client.hasSavedToken ? (
              <Badge variant="secondary" className="gap-1 text-[11px]">
                <CheckCircle2 className="size-3 text-emerald-500" />
                Saved ({client.config?.token_preview})
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[11px] text-muted-foreground">
                Not set
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {showingSavedSpoiler ? (
              <InputGroup className="flex-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <div className="flex min-w-0 flex-1 items-center overflow-hidden px-2.5" />
                    }
                  >
                    <TelegramSpoiler
                      revealed={client.spoiler.revealed}
                      onReveal={() => void client.spoiler.handleReveal()}
                      onRevealedClick={() => void client.spoiler.handleCopy()}
                      revealedLabel={client.spoiler.copied ? "Copied" : "Click to copy token"}
                      maskText={client.maskedToken}
                      className="w-full font-mono text-xs"
                    >
                      {client.spoiler.revealedToken ?? client.maskedToken}
                    </TelegramSpoiler>
                  </TooltipTrigger>
                  <TooltipContent>
                    {client.spoiler.revealed
                      ? client.spoiler.copied
                        ? "Copied!"
                        : "Click to copy token"
                      : "Click to reveal token"}
                  </TooltipContent>
                </Tooltip>
              </InputGroup>
            ) : (
              <InputGroup className="flex-1">
                <InputGroupInput
                  id="remote-server-token"
                  type={client.showNewToken ? "text" : "password"}
                  value={client.tokenInput}
                  onChange={(e) => client.setTokenInput(e.target.value)}
                  placeholder="lsr_xxxxxxxxxxxxxxxxxxxxxxxx (optional if server is open)"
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
                          aria-pressed={client.showNewToken}
                          aria-label={client.showNewToken ? "Hide token" : "Show token"}
                          onClick={() => client.setShowNewToken((prev) => !prev)}
                        />
                      }
                    >
                      {client.showNewToken ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </TooltipTrigger>
                    <TooltipContent>
                      {client.showNewToken ? "Hide token" : "Show token"}
                    </TooltipContent>
                  </Tooltip>
                </InputGroupAddon>
              </InputGroup>
            )}

            {showingSavedSpoiler ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={client.saving}
                  onClick={() => {
                    client.setTokenInput("");
                    client.setEditingToken(true);
                  }}
                >
                  <Pencil className="size-3.5" />
                  Replace
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={client.saving}
                  onClick={() => client.setConfirmClearOpen(true)}
                  title="Remove saved token"
                >
                  <Trash2 className="size-3.5" />
                  Clear
                </Button>
              </>
            ) : (
              client.hasSavedToken && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    client.setTokenInput("");
                    client.setEditingToken(false);
                  }}
                >
                  Cancel
                </Button>
              )
            )}
          </div>
          <FieldDescription className="text-xs">
            Stored in local database and sent only from your backend to the remote server. Never
            exposed to remote artifacts or logs.
          </FieldDescription>
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>
            {client.hasSavedConfig && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={!backendReady || client.saving}
                onClick={() => client.setConfirmRemoveOpen(true)}
              >
                <Trash2 className="size-3.5" />
                Remove Server
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {client.hasUnsavedChanges && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">Unsaved edits</span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!backendReady || client.probing}
              onClick={() => void client.handleTestConnection()}
            >
              {client.probing ? (
                <Spinner className="size-3.5" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Test Connection
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!backendReady || client.saving}
              onClick={() => void client.saveAndProbe()}
            >
              {client.saving && <Spinner className="size-3.5" />}
              Save &amp; Connect
            </Button>
          </div>
        </div>

        {client.probe && (
          <RemoteProbeResultCard
            probe={client.probe}
            updatingRemote={client.updatingRemote}
            onRemoteUpdate={(action) => void client.handleRemoteUpdate(action)}
          />
        )}
      </FieldGroup>

      <AlertDialog open={client.confirmClearOpen} onOpenChange={client.setConfirmClearOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove saved remote token?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes your saved API Bearer token
              {client.config?.token_preview ? ` (${client.config.token_preview})` : ""} for the
              remote server. You can paste a new pairing code or token afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={client.saving}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              disabled={client.saving}
              onClick={() => void client.handleClearToken()}
            >
              {client.saving && <Spinner className="size-3.5" />}
              Remove token
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={client.confirmRemoveOpen} onOpenChange={client.setConfirmRemoveOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Remote GPU configuration?</AlertDialogTitle>
            <AlertDialogDescription>
              This clears the saved remote URL, display label, and API Bearer token, and disables
              Remote GPU execution.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={client.saving}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              disabled={client.saving}
              onClick={() => void client.handleRemoveServer()}
            >
              {client.saving && <Spinner className="size-3.5" />}
              Remove server
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
