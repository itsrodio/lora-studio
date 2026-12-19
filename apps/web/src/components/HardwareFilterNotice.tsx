import { EyeOff, Settings, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
  variant?: "inline" | "banner";
}

export function HardwareFilterNotice({
  hardware,
  hideUnsupported,
  hiddenCount,
  unsupportedCount,
  onOpenSettings,
  compact = false,
  variant = "inline",
}: HardwareFilterNoticeProps) {
  if (hideUnsupported && hiddenCount === 0) {
    return null;
  }
  if (!hideUnsupported && unsupportedCount === 0) {
    return null;
  }

  const hwLabel = formatHardwareLabel(hardware);

  if (variant === "inline") {
    if (hideUnsupported) {
      const label = (
        <>
          <EyeOff className="size-3 shrink-0" aria-hidden="true" />
          <span>{hiddenCount} hidden · Advanced Mode →</span>
        </>
      );
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              onOpenSettings ? (
                <button
                  type="button"
                  onClick={() => onOpenSettings("general")}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                />
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 px-1 py-0.5 text-[11px] font-medium text-muted-foreground" />
              )
            }
          >
            {label}
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-xs">
            {hiddenCount} unsupported/irrational {hiddenCount === 1 ? "option" : "options"} hidden
            for {hwLabel}. Click to open Settings → Advanced Mode.
          </TooltipContent>
        </Tooltip>
      );
    }

    const advancedLabel = (
      <>
        <SlidersHorizontal className="size-3 shrink-0 text-amber-500" aria-hidden="true" />
        <span>Advanced · {unsupportedCount} shown</span>
      </>
    );

    return (
      <Tooltip>
        <TooltipTrigger
          render={
            onOpenSettings ? (
              <button
                type="button"
                onClick={() => onOpenSettings("general")}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium text-amber-600 transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400"
              />
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1 px-1 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400" />
            )
          }
        >
          {advancedLabel}
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">
          Advanced Mode enabled — showing {unsupportedCount}{" "}
          {unsupportedCount === 1 ? "option" : "options"} not recommended for {hwLabel}.
        </TooltipContent>
      </Tooltip>
    );
  }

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
