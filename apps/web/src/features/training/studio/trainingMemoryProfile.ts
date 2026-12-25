import { formatHardwareLabel } from "@/hooks/useHardwareCapabilities";
import type {
  BaseModelOption,
  HardwareProfile,
  RemoteServerProbeResponse,
  TrainingConfig,
} from "@/lib/api";
import { resolveCustomModelArch } from "./trainingConfigHelpers";
import { MAX_LORA_DIMENSION } from "./trainingParamLimits";

export interface TrainingHardwareContext {
  isRemote: boolean;
  hasGpu: boolean;
  vramGb: number;
  ramGb: number;
  isAppleMflux: boolean;
  supportsBf16: boolean;
  supportsBnb: boolean;
  label: string;
}

export function resolveTrainingHardwareContext({
  hardware,
  remoteProbe,
  isRemote,
  supportsBnb,
}: {
  hardware?: HardwareProfile;
  remoteProbe?: RemoteServerProbeResponse | null;
  isRemote: boolean;
  supportsBnb: boolean;
}): TrainingHardwareContext {
  if (isRemote) {
    const remoteGpu = remoteProbe?.gpus?.[0];
    const vramGb = remoteGpu ? remoteGpu.vram_total_mb / 1024 : 24;
    const label = remoteGpu ? `${remoteGpu.name} (${Math.round(vramGb)} GB)` : "Remote GPU";
    return {
      isRemote: true,
      hasGpu: true,
      vramGb,
      ramGb: Math.max(64, vramGb * 2),
      isAppleMflux: false,
      supportsBf16: remoteGpu?.supports_bf16 ?? true,
      supportsBnb: true,
      label,
    };
  }

  const vendor = hardware?.gpu_vendor ?? "cpu";
  const isAppleMflux = vendor === "apple";
  const vramGb = (hardware?.vram_total_mb ?? 0) / 1024;
  const ramGb = (hardware?.ram_total_mb ?? 0) / 1024;
  const hasGpu = vendor !== "cpu" && (isAppleMflux ? ramGb >= 24 : true);
  return {
    isRemote: false,
    hasGpu,
    vramGb,
    ramGb,
    isAppleMflux,
    supportsBf16: Boolean(hardware?.supports_bf16),
    supportsBnb,
    label: hardware ? formatHardwareLabel(hardware) : "your system",
  };
}

export function resolveEffectiveArch(
  model: BaseModelOption | undefined,
  customArch: string | null | undefined,
  modality: "image" | "video",
): string {
  const raw = model?.arch ?? (modality === "video" ? "wan21" : "sdxl");
  if (raw === "custom") {
    return resolveCustomModelArch(customArch, modality).toLowerCase();
  }
  return raw.toLowerCase();
}

export function isVideoArch(arch: string): boolean {
  return arch === "wan21" || arch === "ltx_video" || arch === "ltx2" || arch === "hunyuan_video";
}

export function isHeavyImageArch(arch: string): boolean {
  return arch === "flux" || arch === "sd35";
}

export function resolveModelSafeRankLimit(
  model: BaseModelOption | undefined,
  customArch: string | null | undefined,
  modality: "image" | "video",
  hw: TrainingHardwareContext,
  hideUnsupported: boolean,
): number {
  if (!hideUnsupported || hw.isRemote) return MAX_LORA_DIMENSION;
  if (hw.isAppleMflux) return hw.ramGb >= 48 ? 32 : 16;

  const arch = resolveEffectiveArch(model, customArch, modality);
  if (arch === "sd15") return 32;
  if (arch === "sdxl") return hw.vramGb >= 10.5 ? 32 : 16;
  if (isVideoArch(arch) || modality === "video") {
    const minVram = model?.min_vram_gb ?? 12;
    if (minVram >= 24) return hw.vramGb >= 22 ? 32 : 16;
    return hw.vramGb >= 14.5 ? 32 : 16;
  }
  // flux / sd35 / custom DiT
  return hw.vramGb >= 14.5 ? 32 : 16;
}

export interface ModelMemoryProfile {
  dtype: NonNullable<TrainingConfig["dtype"]>;
  optimizer: NonNullable<TrainingConfig["optimizer"]>;
  quantize: boolean;
  low_vram: boolean;
  gradient_checkpointing: boolean;
  cache_text_embeddings: boolean;
  batch_size: number;
  gradient_accumulation: number;
  preview_mode: NonNullable<TrainingConfig["preview_mode"]>;
  video_cache_latents?: boolean;
}

export function resolveModelMemoryProfile(
  model: BaseModelOption | undefined,
  customArch: string | null | undefined,
  modality: "image" | "video",
  hw: TrainingHardwareContext,
  preferUnquantized = false,
): ModelMemoryProfile {
  const dtype: NonNullable<TrainingConfig["dtype"]> =
    hw.hasGpu && hw.supportsBf16 ? "bf16" : "fp16";
  const optimizer: NonNullable<TrainingConfig["optimizer"]> = hw.isAppleMflux
    ? "adamw"
    : hw.hasGpu && hw.supportsBnb
      ? "adamw8bit"
      : "adamw";
  const arch = resolveEffectiveArch(model, customArch, modality);

  if (arch === "sd15") {
    return {
      dtype,
      optimizer,
      quantize: false,
      low_vram: !hw.hasGpu || hw.vramGb < 6,
      gradient_checkpointing: true,
      cache_text_embeddings: true,
      batch_size: hw.hasGpu && hw.vramGb >= 14.5 ? 2 : 1,
      gradient_accumulation: 1,
      preview_mode: hw.hasGpu && hw.vramGb >= 10.5 ? "during" : "post_training",
    };
  }

  if (arch === "sdxl") {
    const lowTier = !hw.hasGpu || hw.vramGb < 10.5;
    return {
      dtype,
      optimizer,
      quantize: lowTier,
      low_vram: lowTier,
      gradient_checkpointing: true,
      cache_text_embeddings: false,
      batch_size: hw.hasGpu && hw.vramGb >= 14.5 ? 2 : 1,
      gradient_accumulation: 1,
      preview_mode: hw.hasGpu && hw.vramGb >= 14.5 ? "during" : "post_training",
    };
  }

  if (model?.id === "sd35-medium") {
    return {
      dtype,
      optimizer,
      quantize: !hw.hasGpu || hw.vramGb < 14.5,
      low_vram: !hw.hasGpu || hw.vramGb < 11.5,
      gradient_checkpointing: true,
      cache_text_embeddings: true,
      batch_size: hw.hasGpu && hw.vramGb >= 22 ? 2 : 1,
      gradient_accumulation: 1,
      preview_mode: hw.hasGpu && hw.vramGb >= 14.5 ? "during" : "post_training",
    };
  }

  if (isVideoArch(arch) || modality === "video") {
    const minVram = model?.min_vram_gb ?? 12;
    return {
      dtype,
      optimizer,
      quantize: true,
      low_vram: !hw.hasGpu || hw.vramGb < minVram + 8,
      gradient_checkpointing: true,
      cache_text_embeddings: true,
      video_cache_latents: true,
      batch_size: 1,
      gradient_accumulation: 1,
      preview_mode: hw.hasGpu && hw.vramGb >= 22 ? "during" : "post_training",
    };
  }

  // FLUX / SD3.5 Large / custom DiT
  if (hw.isAppleMflux) {
    return {
      dtype,
      optimizer,
      quantize: hw.ramGb < 48,
      low_vram: hw.ramGb < 48,
      gradient_checkpointing: true,
      cache_text_embeddings: false,
      batch_size: 1,
      gradient_accumulation: 1,
      preview_mode: hw.ramGb >= 32 ? "during" : "post_training",
    };
  }

  if (hw.hasGpu && hw.vramGb >= 22) {
    return {
      dtype,
      optimizer,
      quantize: !preferUnquantized || model?.id === "flux-dev-fp8",
      low_vram: false,
      gradient_checkpointing: true,
      cache_text_embeddings: !preferUnquantized,
      batch_size: 2,
      gradient_accumulation: 1,
      preview_mode: "during",
    };
  }

  if (hw.hasGpu && hw.vramGb >= 14.5) {
    return {
      dtype,
      optimizer,
      quantize: true,
      low_vram: false,
      gradient_checkpointing: true,
      cache_text_embeddings: true,
      batch_size: 1,
      gradient_accumulation: 1,
      preview_mode: "during",
    };
  }

  return {
    dtype,
    optimizer,
    quantize: true,
    low_vram: true,
    gradient_checkpointing: true,
    cache_text_embeddings: true,
    batch_size: 1,
    gradient_accumulation: 1,
    preview_mode: "post_training",
  };
}

export function isMemoryProfileMatched(
  config: TrainingConfig,
  recommended: ModelMemoryProfile,
): boolean {
  return (
    Boolean(config.quantize) === recommended.quantize &&
    Boolean(config.low_vram) === recommended.low_vram &&
    Boolean(config.gradient_checkpointing) === recommended.gradient_checkpointing &&
    Boolean(config.cache_text_embeddings) === recommended.cache_text_embeddings &&
    (config.batch_size ?? 1) === recommended.batch_size &&
    (config.dtype ?? "bf16") === recommended.dtype &&
    (config.optimizer ?? "adamw8bit") === recommended.optimizer
  );
}
