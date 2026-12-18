import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { RemoteServerProbeResponse } from "@/lib/api";

interface RemoteProbeResultCardProps {
  probe: RemoteServerProbeResponse;
  updatingRemote: boolean;
  onRemoteUpdate: (action: "install" | "restart") => void;
}

export function RemoteProbeResultCard({
  probe,
  updatingRemote,
  onRemoteUpdate,
}: RemoteProbeResultCardProps) {
  const primaryGpu = probe.gpus?.[0];

  return (
    <div className="space-y-3 rounded-xl border bg-muted/15 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium text-foreground">
          {probe.reachable && probe.auth_ok ? (
            <CheckCircle2 className="size-4 text-emerald-500" />
          ) : (
            <XCircle className="size-4 text-destructive" />
          )}
          <span>
            {probe.reachable && probe.auth_ok
              ? "Connected"
              : probe.reachable
                ? "Authentication Failed"
                : "Unreachable"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {probe.remote_version && (
            <Badge variant="outline" className="h-5 px-1.5 font-mono text-[10px]">
              Remote v{probe.remote_version}
            </Badge>
          )}
          <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px]">
            <ShieldCheck className="size-3" />
            {probe.auth_required ? "Token Auth" : "Open"}
          </Badge>
        </div>
      </div>

      {probe.error && <p className="text-[11px] text-destructive">{probe.error}</p>}

      {probe.reachable && probe.auth_ok && (
        <div className="space-y-2">
          <div className="flex items-start gap-2.5 rounded-lg border bg-background/60 px-3 py-2">
            <Cpu className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-medium text-foreground">
                {primaryGpu?.name ?? "No discrete GPU detected"}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>
                  {primaryGpu
                    ? `${(primaryGpu.vram_total_mb / 1024).toFixed(1)} GB VRAM (${primaryGpu.vendor.toUpperCase()})`
                    : "CPU-only host"}
                </span>
                {primaryGpu?.cuda_version && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    CUDA {primaryGpu.cuda_version}
                  </Badge>
                )}
                {primaryGpu?.rocm_version && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    ROCm {primaryGpu.rocm_version}
                  </Badge>
                )}
                {primaryGpu?.supports_bf16 && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    bf16
                  </Badge>
                )}
                {primaryGpu?.supports_fp8 && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    fp8
                  </Badge>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border bg-background/60 px-3 py-2">
            <div className="flex items-center gap-2">
              <Server className="size-3.5 shrink-0 text-primary" />
              <span className="font-medium">
                {probe.engine_health
                  ? `${probe.engine_health.engine} (${probe.engine_health.ready ? "Ready" : "Not ready"})`
                  : "Engine unknown"}
              </span>
            </div>
            {probe.engine_health?.torch_version && (
              <span className="text-[11px] text-muted-foreground">
                PyTorch {probe.engine_health.torch_version}
              </span>
            )}
          </div>
        </div>
      )}

      {probe.version_mismatch && (
        <Alert className="border-amber-500/30 bg-amber-500/5">
          <AlertTriangle className="text-amber-500" />
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              Version skew: Local v{probe.local_version} vs Remote v{probe.remote_version}
            </span>
            {probe.can_remote_update && (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  disabled={updatingRemote}
                  onClick={() => onRemoteUpdate("install")}
                >
                  {updatingRemote ? (
                    <Spinner className="size-3" />
                  ) : (
                    <Download className="size-3" />
                  )}
                  Update Remote Server
                </Button>
                {probe.remote_update_status?.status === "ready-to-restart" && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={updatingRemote}
                    onClick={() => onRemoteUpdate("restart")}
                  >
                    Restart Remote
                  </Button>
                )}
              </div>
            )}
          </AlertTitle>
          <AlertDescription className="text-[11px]">
            Update the headless server so training schemas and SSE telemetry match.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
