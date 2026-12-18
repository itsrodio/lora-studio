import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  RefreshCw,
  Server,
  Settings2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import type { RemoteServerStatusState } from "@/hooks/useRemoteServerStatus";
import { formatGb } from "@/lib/format";

interface RemoteGpuOverviewCardProps {
  remoteStatus: RemoteServerStatusState;
  onOpenRemoteSettings: () => void;
}

export function RemoteGpuOverviewCard({
  remoteStatus,
  onOpenRemoteSettings,
}: RemoteGpuOverviewCardProps) {
  const { config, probe, probing, refresh } = remoteStatus;
  if (!config?.enabled || !config?.url) {
    return null;
  }

  const label = config.name || config.url;
  const connected = Boolean(probe?.reachable && probe?.auth_ok);
  const gpu = probe?.gpus?.[0];
  const engine = probe?.engine_health;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Server className="size-4 text-primary" />
            <span>Remote Headless GPU</span>
            {probing && !probe ? (
              <Spinner className="size-3.5 text-primary" />
            ) : connected ? (
              <Badge
                variant="secondary"
                className="gap-1 bg-emerald-500/15 text-[10px] text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2 className="size-3" />
                Connected
              </Badge>
            ) : (
              <Badge variant="destructive" className="gap-1 text-[10px]">
                <XCircle className="size-3" />
                {probe?.reachable ? "Auth Failed" : "Unreachable"}
              </Badge>
            )}
            {probe?.remote_version && (
              <Badge variant="outline" className="font-mono text-[10px]">
                v{probe.remote_version}
              </Badge>
            )}
            {probe?.version_mismatch && (
              <Badge
                variant="outline"
                className="gap-1 border-amber-500/35 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-300"
              >
                <AlertTriangle className="size-3" />
                Version skew
              </Badge>
            )}
          </CardTitle>
          <CardDescription className="font-mono text-xs">
            {label}
            {config.name && config.url ? ` (${config.url})` : ""}
          </CardDescription>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={probing}
            onClick={() => void refresh()}
          >
            {probing ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
            Refresh
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={onOpenRemoteSettings}>
            <Settings2 className="size-3" />
            Configure
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {probe?.error && <p className="text-destructive">{probe.error}</p>}

        {connected && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-2.5 rounded-lg border bg-muted/20 p-3">
              <Cpu className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <div className="font-medium text-foreground">
                  {gpu ? gpu.name : "No discrete GPU detected"}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  {gpu ? (
                    <>
                      <span>
                        {formatGb(gpu.vram_used_mb, 1)} / {formatGb(gpu.vram_total_mb, 1)} VRAM
                      </span>
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] uppercase">
                        {gpu.vendor}
                      </Badge>
                      {gpu.cuda_version && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          CUDA {gpu.cuda_version}
                        </Badge>
                      )}
                      {gpu.rocm_version && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          ROCm {gpu.rocm_version}
                        </Badge>
                      )}
                      {gpu.supports_bf16 && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          bf16
                        </Badge>
                      )}
                      {gpu.supports_fp8 && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          fp8
                        </Badge>
                      )}
                    </>
                  ) : (
                    <span>CPU-only remote host</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-lg border bg-muted/20 p-3">
              <Server className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <div className="font-medium text-foreground">
                  {engine
                    ? `${engine.engine} (${engine.ready ? "Ready" : "Not ready"})`
                    : "Training engine unknown"}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  {engine?.torch_version && <span>PyTorch {engine.torch_version}</span>}
                  {probe?.recommended_vram_tier && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px] uppercase">
                      Tier: {probe.recommended_vram_tier.replace("_", " ")}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
