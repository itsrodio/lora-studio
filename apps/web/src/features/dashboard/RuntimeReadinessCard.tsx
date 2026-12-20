import { CheckCircle2, Download, Flame, Square, XCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import type {
  RuntimeInstallStatus,
  SystemInfoResponse,
  TrainingEngineInstallStatus,
} from "@/lib/api";
import { AutoHideBanner } from "./AutoHideBanner";
import { isEngineStatusAutoHideable } from "./useRuntimeInstallStreams";

interface RuntimeEntry {
  label: string;
  ready: boolean;
  detail: string;
}

function buildRuntimeEntries(
  env: SystemInfoResponse["environment"],
  primaryGpuVendor?: string,
): RuntimeEntry[] {
  const torchBackend = env.torch_cuda_available
    ? "CUDA"
    : env.torch_rocm_available
      ? "ROCm"
      : env.torch_mps_available
        ? "MPS"
        : "CPU";
  const isWindowsAmd = primaryGpuVendor === "amd" && env.os_name.toLowerCase() === "windows";
  const isApple = primaryGpuVendor === "apple";
  return [
    {
      label: "PyTorch",
      ready: env.torch_installed,
      detail: env.torch_installed
        ? `${env.torch_version ?? "installed"} (${torchBackend})`
        : "Optional for local VLM / trainer",
    },
    {
      label: "Transformers (VLM)",
      ready: env.transformers_installed,
      detail: env.transformers_installed
        ? "Florence-2 / Qwen2.5-VL ready"
        : "Heuristic captioner active",
    },
    isApple
      ? {
          label: "MLX VLM (4-bit)",
          ready: Boolean(env.mlx_vlm_installed),
          detail: env.mlx_vlm_installed
            ? "4-bit MLX Qwen2.5-VL ready"
            : "Needed for 4-bit Qwen2.5-VL on Apple Silicon",
        }
      : {
          label: "bitsandbytes (4-bit)",
          ready: env.bitsandbytes_installed,
          detail: env.bitsandbytes_installed
            ? "4-bit quantization available"
            : isWindowsAmd
              ? "Not available on Windows AMD (uses fp16/bf16)"
              : "Needed for 4-bit VLM on 8-12GB",
        },
    isApple
      ? {
          label: "mflux (MLX Trainer)",
          ready: Boolean(env.mflux_ready),
          detail: env.mflux_ready
            ? (env.mflux_path ?? "Ready")
            : env.mflux_installed
              ? "Installed · dependencies incomplete"
              : "Not installed · FLUX LoRA trainer for Apple Silicon",
        }
      : {
          label: "ostris/ai-toolkit",
          ready: Boolean(env.ai_toolkit_ready),
          detail: env.ai_toolkit_ready
            ? (env.ai_toolkit_path ?? "Ready")
            : env.ai_toolkit_installed
              ? "Installed · dependencies incomplete"
              : "Not installed · one-click install available",
        },
    {
      label: "FFmpeg (Video)",
      ready: Boolean(env.ffmpeg_available),
      detail: env.ffmpeg_available
        ? env.ffmpeg_source === "system"
          ? "System FFmpeg"
          : "Bundled FFmpeg (imageio-ffmpeg)"
        : "Required for Video LoRA projects",
    },
  ];
}

interface InstallProgressBannerProps {
  status: string;
  message: string;
  progress: number;
  error: string | null | undefined;
  autoHide: boolean;
  onHidden: () => void;
  activeIndicatorClass: string;
  canCancel?: boolean;
  onCancel?: () => void;
}

function InstallProgressBanner({
  status,
  message,
  progress,
  error,
  autoHide,
  onHidden,
  activeIndicatorClass,
  canCancel = false,
  onCancel,
}: InstallProgressBannerProps) {
  const indicatorClass =
    status === "failed"
      ? "[&_[data-slot=progress-indicator]]:bg-destructive"
      : status === "ready"
        ? "[&_[data-slot=progress-indicator]]:bg-emerald-500"
        : activeIndicatorClass;

  return (
    <AutoHideBanner autoHide={autoHide} onHidden={onHidden}>
      <Alert variant={status === "failed" ? "destructive" : "default"}>
        <AlertDescription className="w-full space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-foreground">{message}</span>
            <div className="flex shrink-0 items-center gap-2">
              <span className="tabular-nums text-muted-foreground">{progress}%</span>
              {canCancel && onCancel && (
                <Button type="button" size="xs" variant="destructive" onClick={onCancel}>
                  <Square className="size-3" />
                  Cancel
                </Button>
              )}
            </div>
          </div>
          <Progress
            value={progress}
            className={`[&_[data-slot=progress-track]]:h-1.5 ${indicatorClass}`}
          />
          {error && <p className="text-destructive">{error}</p>}
        </AlertDescription>
      </Alert>
    </AutoHideBanner>
  );
}

interface RuntimeReadinessCardProps {
  systemInfo: SystemInfoResponse;
  installStatus: RuntimeInstallStatus | null;
  engineInstallStatus: TrainingEngineInstallStatus | null;
  compact?: boolean;
  onInstallVlm: () => void;
  onInstallEngine: () => void;
  onStopEngineInstall: () => void;
  onDismissVlmStatus: () => void;
  onDismissEngineStatus: () => void;
}

export function RuntimeReadinessCard({
  systemInfo,
  installStatus,
  engineInstallStatus,
  compact = false,
  onInstallVlm,
  onInstallEngine,
  onStopEngineInstall,
  onDismissVlmStatus,
  onDismissEngineStatus,
}: RuntimeReadinessCardProps) {
  const env = systemInfo.environment;
  const primaryGpuVendor = systemInfo.gpus?.[0]?.vendor;
  const isApple = primaryGpuVendor === "apple";
  const needsVlmRuntime =
    !env.torch_installed || !env.transformers_installed || (isApple && !env.mlx_vlm_installed);
  const needsTrainingEngine = isApple ? !env.mflux_ready : !env.ai_toolkit_ready;
  const isInstalling = installStatus?.status === "installing";
  const isInstallingEngine = engineInstallStatus?.status === "installing";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">ML Runtime &amp; Engines</CardTitle>
        <CardDescription className="text-xs">
          {env.os_name} {env.os_version} · Python {env.python_version}
        </CardDescription>
        {(needsVlmRuntime || needsTrainingEngine) && (
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
              {needsVlmRuntime && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isInstalling}
                  onClick={onInstallVlm}
                >
                  {isInstalling ? (
                    <>
                      <Spinner className="size-3.5" />
                      Installing VLM Runtime ({installStatus?.progress ?? 0}%)...
                    </>
                  ) : (
                    <>
                      <Download className="size-3.5" />
                      Install VLM Runtime
                    </>
                  )}
                </Button>
              )}
              {needsTrainingEngine && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isInstallingEngine}
                  onClick={onInstallEngine}
                >
                  {isInstallingEngine ? (
                    <>
                      <Spinner className="size-3.5" />
                      Installing {isApple ? "mflux" : "ai-toolkit"} (
                      {engineInstallStatus?.progress ?? 0}%)...
                    </>
                  ) : (
                    <>
                      <Flame className="size-3.5" />
                      {isApple
                        ? env.mflux_installed
                          ? "Repair mflux"
                          : "Install mflux"
                        : env.ai_toolkit_installed
                          ? "Repair ai-toolkit"
                          : "Install ai-toolkit"}
                    </>
                  )}
                </Button>
              )}
            </div>
          </CardAction>
        )}
      </CardHeader>

      <CardContent>
        {installStatus && installStatus.status !== "idle" && (
          <InstallProgressBanner
            status={installStatus.status}
            message={installStatus.message}
            progress={installStatus.progress}
            error={installStatus.error}
            autoHide={installStatus.status === "ready"}
            onHidden={onDismissVlmStatus}
            activeIndicatorClass="[&_[data-slot=progress-indicator]]:bg-sky-500"
          />
        )}

        {engineInstallStatus && engineInstallStatus.status !== "idle" && (
          <InstallProgressBanner
            status={engineInstallStatus.status}
            message={`[${isApple ? "mflux" : "ai-toolkit"}] ${engineInstallStatus.message}`}
            progress={engineInstallStatus.progress ?? 0}
            error={engineInstallStatus.error}
            autoHide={isEngineStatusAutoHideable(engineInstallStatus)}
            onHidden={onDismissEngineStatus}
            activeIndicatorClass="[&_[data-slot=progress-indicator]]:bg-orange-500"
            canCancel={isInstallingEngine}
            onCancel={onStopEngineInstall}
          />
        )}

        <ItemGroup
          className={
            compact ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          }
        >
          {buildRuntimeEntries(env, primaryGpuVendor).map((entry) => (
            <Item
              key={entry.label}
              variant="muted"
              size="sm"
              className="flex-nowrap items-start border-border/60"
            >
              <ItemMedia variant="icon">
                {entry.ready ? (
                  <CheckCircle2 className="text-emerald-500" />
                ) : (
                  <XCircle className="text-muted-foreground" />
                )}
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="text-xs">{entry.label}</ItemTitle>
                <ItemDescription className="truncate text-xs" title={entry.detail}>
                  {entry.detail}
                </ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      </CardContent>
    </Card>
  );
}
