import { EyeOff, Settings, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { formatHardwareLabel } from "@/hooks/useHardwareCapabilities";
import type { HardwareProfile } from "@/lib/api";

interface HardwareFilterNoticeProps {
  hardware?: HardwareProfile;
  hideUnsupported: boolean;
  hiddenCount: number;
  unsupportedCount: number;
  onOpenSettings?: (scope: SettingsScope) => void;
  compact?: boolean;
}

export function HardwareFilterNotice({
  hardware,
  hideUnsupported,
  hiddenCount,
  unsupportedCount,
  onOpenSettings,
  compact = false,
}: HardwareFilterNoticeProps) {
  if (hideUnsupported && hiddenCount === 0) {
    return null;
  }
  if (!hideUnsupported && unsupportedCount === 0) {
    return null;
  }

  const hwLabel = formatHardwareLabel(hardware);

  if (hideUnsupported) {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 ${
          compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <EyeOff className="size-3.5 shrink-0" />
          <span className="truncate">
            <strong className="font-medium text-foreground">
              {hiddenCount} unsupported/irrational {hiddenCount === 1 ? "option" : "options"} hidden
            </strong>{" "}
            for {hwLabel}
          </span>
        </div>
        {onOpenSettings && (
          <Button
            type="button"
            size="xs"
            variant="link"
            className="h-auto gap-1 px-1 py-0 text-[11px]"
            onClick={() => onOpenSettings("general")}
          >
            <Settings className="size-3" />
            Settings → Advanced Mode
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 ${
        compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
      }`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-muted-foreground">
        <SlidersHorizontal className="size-3.5 shrink-0 text-amber-500" />
        <Badge
          variant="outline"
          className="h-4.5 border-amber-500/30 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
        >
          Advanced Mode
        </Badge>
        <span className="truncate">
          Showing {unsupportedCount} {unsupportedCount === 1 ? "option" : "options"} not recommended
          for {hwLabel}
        </span>
      </div>
      {onOpenSettings && (
        <Button
          type="button"
          size="xs"
          variant="link"
          className="h-auto gap-1 px-1 py-0 text-[11px]"
          onClick={() => onOpenSettings("general")}
        >
          <Settings className="size-3" />
          Settings
        </Button>
      )}
    </div>
  );
}
