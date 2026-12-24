import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import type { ProjectModality } from "@/lib/api";
import { getModalityTheme } from "@/lib/modality-theme";

interface ModalityIconProps {
  modality?: ProjectModality | string | null;
  className?: string;
}

export function ModalityIcon({ modality, className }: ModalityIconProps) {
  const theme = getModalityTheme(modality);
  const Icon = theme.icon;
  return <Icon className={cn(theme.iconClass, className)} aria-hidden="true" />;
}

interface ModalityBadgeProps {
  modality?: ProjectModality | string | null;
  short?: boolean;
  className?: string;
}

export function ModalityBadge({ modality, short = false, className }: ModalityBadgeProps) {
  const theme = getModalityTheme(modality);
  const Icon = theme.icon;
  return (
    <Badge
      variant="outline"
      className={cn("h-5 gap-1 px-1.5 text-[10px]", theme.badgeClass, className)}
    >
      <Icon className="size-2.5" aria-hidden="true" />
      {short ? theme.shortLabel : theme.label}
    </Badge>
  );
}
