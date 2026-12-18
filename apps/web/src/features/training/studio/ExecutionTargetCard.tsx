import { Laptop, Server, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type {
  RemoteServerConfigResponse,
  RemoteServerProbeResponse,
  TrainingConfig,
} from "@/lib/api";
import { formatGb } from "@/lib/format";

interface ExecutionTargetCardProps {
  config: TrainingConfig;
  remoteConfig: RemoteServerConfigResponse | null;
  remoteProbe: RemoteServerProbeResponse | null;
  hasLocalGpu: boolean;
  onSelectTarget: (target: "local" | "remote") => void;
  onOpenSettings?: (scope: SettingsScope) => void;
}

export function ExecutionTargetCard({
  config,
  remoteConfig,
  remoteProbe,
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
  const remoteOk = Boolean(remoteProbe?.reachable && remoteProbe?.auth_ok);
  const remoteGpu = remoteProbe?.gpus?.[0];
  const remoteEngine = remoteProbe?.engine_health;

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
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className="h-5 max-w-[200px] truncate px-1.5 font-mono text-[10px]"
            >
              {remoteLabel}
            </Badge>
            {remoteProbe && (
              <Badge
                variant="secondary"
                className={
                  remoteOk
                    ? "h-5 gap-1 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                    : "h-5 bg-destructive/15 px-1.5 text-[10px] text-destructive"
                }
              >
                {remoteOk
                  ? remoteGpu
                    ? `${remoteGpu.name} · ${formatGb(remoteGpu.vram_total_mb, 0)}`
                    : "CPU-only remote host"
                  : remoteProbe.reachable
                    ? "Auth failed"
                    : "Offline"}
              </Badge>
            )}
            {remoteOk && remoteEngine && (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                {remoteEngine.engine} {remoteEngine.ready ? "ready" : "not ready"}
              </Badge>
            )}
          </div>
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
