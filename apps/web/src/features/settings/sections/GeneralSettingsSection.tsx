import { Monitor, Moon, RotateCcw, Sun } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
  FieldTitle,
} from "@/components/ui/field";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { notifyHardwareCapabilitiesChanged } from "@/hooks/useHardwareCapabilities";
import { type AppSettingsResponse, api } from "@/lib/api";
import { isTauriRuntime } from "@/lib/backend-lifecycle";
import { isThemeMode, type ResolvedTheme, type ThemeMode } from "@/lib/theme";
import { readStoredBoolean, UI_STORAGE_KEYS, writeStoredBoolean } from "@/lib/ui-state";
import { resetWorkspaceLayout } from "@/lib/workspace-layout";

interface GeneralSettingsSectionProps {
  theme: ThemeMode;
  systemTheme: ResolvedTheme;
  onThemeChange: (theme: ThemeMode) => void;
  backendReady: boolean;
  settings: AppSettingsResponse | null;
  onSettingsChange: (updated: AppSettingsResponse) => void;
}

export function GeneralSettingsSection({
  theme,
  systemTheme,
  onThemeChange,
  backendReady,
  settings,
  onSettingsChange,
}: GeneralSettingsSectionProps) {
  const [closeToTray, setCloseToTray] = useState<boolean>(() =>
    readStoredBoolean(UI_STORAGE_KEYS.closeToTray, false),
  );
  const [optimisticHideUnsupported, setOptimisticHideUnsupported] = useState<boolean | null>(null);
  const [savingHwFilter, setSavingHwFilter] = useState(false);

  const hideUnsupportedOptions =
    optimisticHideUnsupported ?? Boolean(settings?.hide_unsupported_options ?? true);

  const handleToggleHideUnsupported = async (checked: boolean) => {
    setOptimisticHideUnsupported(checked);
    setSavingHwFilter(true);
    try {
      const updated = await api.updateAppSettings({
        clear_hf_token: false,
        hide_unsupported_options: checked,
      });
      onSettingsChange(updated);
      notifyHardwareCapabilitiesChanged();
      toast.success(
        checked
          ? "Smart hardware filter enabled (unsupported options hidden)"
          : "Advanced Mode enabled (all hardware options shown)",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update hardware filter setting");
    } finally {
      setOptimisticHideUnsupported(null);
      setSavingHwFilter(false);
    }
  };

  const handleResetLayout = () => {
    resetWorkspaceLayout();
    toast.success("Workspace layout restored to defaults");
  };

  return (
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
            <FieldLabel htmlFor="settings-hide-unsupported" className="text-xs font-medium">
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
            Auto-selects the highest-quality settings for your rig with a Speed / Quality slider and
            hides broken or irrational options in Dataset and Training Studio. Turn off for full
            manual control (Advanced Mode).
          </FieldDescription>
        </FieldContent>
        <Switch
          id="settings-hide-unsupported"
          checked={hideUnsupportedOptions}
          disabled={!backendReady || savingHwFilter}
          onCheckedChange={(checked) => void handleToggleHideUnsupported(checked)}
        />
      </Field>

      <FieldSeparator />

      <Field orientation="horizontal" className="items-center justify-between gap-4">
        <FieldContent>
          <FieldTitle className="text-xs">Workspace layout</FieldTitle>
          <FieldDescription className="text-xs">
            Restore default widths and visibility for the dataset sidebar and right inspector panel.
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

          <Field orientation="horizontal" className="items-center justify-between gap-4">
            <FieldContent>
              <FieldLabel htmlFor="settings-close-to-tray" className="text-xs font-medium">
                Minimize to tray on close
              </FieldLabel>
              <FieldDescription className="text-xs">
                Keep LoRA Studio running in the system tray when closing the window. Use the tray
                menu to quit completely.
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
  );
}
