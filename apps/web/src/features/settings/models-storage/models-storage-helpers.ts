import type { IndexedModelInfo, ModelSearchPath } from "@/lib/api";
import { formatFileSize } from "@/lib/format";

export const SOURCE_LABELS: Record<NonNullable<ModelSearchPath["source"]>, string> = {
  manual: "Manual",
  hf_cache: "HF Cache",
  comfyui: "ComfyUI",
  stability_matrix: "Stability Matrix",
  a1111: "A1111",
  forge: "Forge",
};

export const ARCH_LABELS: Record<IndexedModelInfo["architecture"], string> = {
  flux: "FLUX",
  sdxl: "SDXL",
  sd35: "SD3.5",
  sd15: "SD1.5",
  wan: "Wan",
  qwen: "Qwen",
  vlm: "VLM",
  unknown: "Unknown",
};

export const COMPONENT_LABELS: Record<IndexedModelInfo["component"], string> = {
  checkpoint: "Checkpoint",
  transformer: "Transformer",
  unet: "UNet",
  vae: "VAE",
  text_encoder: "Text Encoder",
  lora: "LoRA",
  diffusers_pipeline: "Diffusers",
  vlm: "VLM",
  unknown: "Weights",
};

export function formatGbOrMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return formatFileSize(bytes);
}

export function filterIndexedModels(models: IndexedModelInfo[], query: string): IndexedModelInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return models;
  return models.filter(
    (m) =>
      m.filename.toLowerCase().includes(q) ||
      m.architecture.toLowerCase().includes(q) ||
      m.component.toLowerCase().includes(q) ||
      (m.hf_repo ?? "").toLowerCase().includes(q),
  );
}
