import { Laptop, Server, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { RemoteServerConfigResponse, TrainingConfig } from "@/lib/api";

interface ExecutionTargetCardProps {
  config: TrainingConfig;
  remoteConfig: RemoteServerConfigResponse | null;
  hasLocalGpu: boolean;
  onSelectTarget: (target: "local" | "remote") => void;
  onOpenSettings?: (scope: SettingsScope) => void;
}

export function ExecutionTargetCard({
  config,
  remoteConfig,
  hasLocalGpu,
  onSelectTarget,
  onOpenSettings,
}: ExecutionTargetCardProps) {
  const remoteConfigured = Boolean(remoteConfig?.enabled && remoteConfig?.url);
  if (!remoteConfigured && hasLocalGpu) {
    return null;
  }

  const isRemote = config.engine === "remote";
  const remoteLabel = remoteConfig?.name || remoteConfig?.url || "Not configured";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3.5 py-2.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">Execution Target</span>
        <div className="inline-flex items-center rounded-md border bg-background p-0.5">
          <Button
            type="button"
            size="xs"
            variant={!isRemote ? "secondary" : "ghost"}
            onClick={() => onSelectTarget("local")}
          >
            <Laptop className="size-3" />
            Local Machine
          </Button>
          <Button
            type="button"
            size="xs"
            variant={isRemote ? "secondary" : "ghost"}
            disabled={!remoteConfigured}
            onClick={() => onSelectTarget("remote")}
          >
            <Server className="size-3" />
            Remote GPU
          </Button>
        </div>
        {remoteConfigured ? (
          <Badge
            variant="outline"
            className="h-5 max-w-[220px] truncate px-1.5 font-mono text-[10px]"
          >
            {remoteLabel}
          </Badge>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            No local GPU detected — configure a Remote Headless GPU server to train remotely.
          </span>
        )}
      </div>

      {onOpenSettings && (
        <Button type="button" size="xs" variant="ghost" onClick={() => onOpenSettings("remote")}>
          <Settings2 className="size-3" />
          Remote Settings
        </Button>
      )}
    </div>
  );
}
