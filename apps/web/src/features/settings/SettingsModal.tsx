import { cn } from "cn";
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ModelsStorageSection } from "@/features/settings/ModelsStorageSection";
import {
  type AppSettingsResponse,
  api,
  type HealthResponse,
  type SystemInfoResponse,
} from "@/lib/api";
import { type BackendLifecycleStatus, isHeadlessWebRuntime } from "@/lib/backend-lifecycle";
import type { ResolvedTheme, ThemeMode } from "@/lib/theme";
import type { AppUpdaterState } from "@/lib/updater";
import { GeneralSettingsSection } from "./sections/GeneralSettingsSection";
import { HuggingFaceSettingsSection } from "./sections/HuggingFaceSettingsSection";
import { RemoteServerSettingsSection } from "./sections/RemoteServerSettingsSection";
import { SETTINGS_SCOPES, type SettingsScope } from "./sections/settings-helpers";
import { SystemSettingsSection } from "./sections/SystemSettingsSection";
import { UpdatesSettingsSection } from "./sections/UpdatesSettingsSection";
import { useHuggingFaceSettings } from "./sections/useHuggingFaceSettings";

export type { SettingsScope };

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
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(backendStatus.state === "ready");
  const [loadError, setLoadError] = useState<string | null>(null);

  const hf = useHuggingFaceSettings({
    settings,
    onSettingsChange: setSettings,
  });
  const { syncFromSettings } = hf;

  const hasUpdateBadge = updater.status === "available" || updater.status === "ready-to-restart";
  const headlessWeb = isHeadlessWebRuntime();
  const scopeLabel = (scope: (typeof SETTINGS_SCOPES)[number]) =>
    scope.id === "remote" && headlessWeb ? "Remote Access" : scope.label;
  const currentScopeMeta =
    SETTINGS_SCOPES.find((item) => item.id === activeScope) ?? SETTINGS_SCOPES[0];
  const currentScopeTitle = scopeLabel(currentScopeMeta);
  const currentScopeDesc =
    currentScopeMeta.id === "remote" && headlessWeb
      ? "Issue access keys and pairing config for remote desktop clients"
      : currentScopeMeta.description;
  const backendReady = backendStatus.state === "ready";

  useEffect(() => {
    if (!backendReady) return;
    let active = true;
    Promise.all([api.getAppSettings(), api.getHealth().catch(() => null)])
      .then(([data, healthData]) => {
        if (!active) return;
        setSettings(data);
        setHealth(healthData);
        syncFromSettings(data);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [backendReady, syncFromSettings]);

  return (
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
                  <span className="truncate">{scopeLabel(scope)}</span>
                  {scope.id === "updates" && hasUpdateBadge && (
                    <span
                      className="ml-auto size-2 shrink-0 rounded-full bg-primary"
                      aria-label="Update available"
                    />
                  )}
                  {scope.id === "huggingface" && hf.hasUnsavedHfChanges && (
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
                <h3 className="text-sm font-semibold tracking-tight">{currentScopeTitle}</h3>
                <p className="text-xs text-muted-foreground">{currentScopeDesc}</p>
              </div>

              {activeScope === "general" && (
                <GeneralSettingsSection
                  theme={theme}
                  systemTheme={systemTheme}
                  onThemeChange={onThemeChange}
                  backendReady={backendReady}
                  settings={settings}
                  onSettingsChange={setSettings}
                />
              )}

              {activeScope === "huggingface" && (
                <HuggingFaceSettingsSection
                  backendReady={backendReady}
                  loading={loading}
                  settings={settings}
                  error={loadError ?? hf.error}
                  hf={hf}
                />
              )}

              {activeScope === "models" && <ModelsStorageSection backendReady={backendReady} />}

              {activeScope === "remote" && (
                <RemoteServerSettingsSection backendReady={backendReady} systemInfo={systemInfo} />
              )}

              {activeScope === "updates" && <UpdatesSettingsSection updater={updater} />}

              {activeScope === "system" && (
                <SystemSettingsSection
                  health={health}
                  systemInfo={systemInfo}
                  backendStatus={backendStatus}
                  appVersion={updater.appVersion}
                  onRestartBackend={onRestartBackend}
                />
              )}
            </div>

            {/* Contextual Footer: Save bar for Hugging Face scope, Close button otherwise */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/40 px-5 py-3">
              {activeScope === "huggingface" ? (
                <>
                  <div className="text-[11px] text-muted-foreground">
                    {hf.hasUnsavedHfChanges
                      ? "You have unsaved Hugging Face changes."
                      : "All Hugging Face settings are saved."}
                  </div>
                  <div className="flex items-center gap-2">
                    {hf.hasUnsavedHfChanges && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={hf.saving || hf.validating}
                        onClick={hf.handleDiscardHfChanges}
                      >
                        Discard
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void hf.handleSaveHfSettings()}
                      disabled={
                        loading ||
                        hf.saving ||
                        hf.validating ||
                        !hf.hasUnsavedHfChanges ||
                        Boolean(hf.tokenFormatError)
                      }
                    >
                      {(hf.saving || hf.validating) && <Spinner className="size-3.5" />}
                      {hf.validating ? "Verifying token..." : "Save Changes"}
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
  );
}
