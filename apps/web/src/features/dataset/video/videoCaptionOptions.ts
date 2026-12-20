import { Activity, Camera, Palette, User } from "lucide-react";
import type { ModelChip } from "@/features/dataset/modelOptionHelpers";
import type { WorkerTaskPresetItem } from "@/features/dataset/WorkerTaskPresets";
import {
  filterOptionsByCapability,
  indexCapabilities,
  pickRecommendedOption,
} from "@/hooks/useHardwareCapabilities";
import type {
  HardwareCapabilitiesResponse,
  QualitySpeedTier,
  VideoCaptionStartRequest,
} from "@/lib/api";

export type VideoCaptionModel = NonNullable<VideoCaptionStartRequest["model"]>;
export type VideoCaptionQuant = NonNullable<VideoCaptionStartRequest["quantization"]>;
export type VideoCaptionStyle = NonNullable<VideoCaptionStartRequest["prompt_style"]>;

export interface VideoCaptionModelOption {
  value: VideoCaptionModel;
  name: string;
  label: string;
  chips: ModelChip[];
}

export const VIDEO_CAPTION_MODEL_OPTIONS: VideoCaptionModelOption[] = [
  {
    value: "qwen25vl3b",
    name: "Qwen2.5-VL-3B",
    label: "Qwen2.5-VL-3B (4-bit · Multi-Frame)",
    chips: [
      { label: "4-bit", tone: "sky" },
      { label: "Fast 8GB", tone: "emerald" },
    ],
  },
  {
    value: "qwen25vl",
    name: "Qwen2.5-VL-7B",
    label: "Qwen2.5-VL-7B (4-bit · Best)",
    chips: [
      { label: "4-bit", tone: "sky" },
      { label: "Best", tone: "primary" },
    ],
  },
  {
    value: "florence2",
    name: "Florence-2",
    label: "Florence-2 (Ultra-Fast · Low VRAM)",
    chips: [
      { label: "Ultra-Fast", tone: "emerald" },
      { label: "Low VRAM", tone: "neutral" },
    ],
  },
  {
    value: "heuristic",
    name: "Local Heuristic",
    label: "Local Heuristic (Offline · No AI)",
    chips: [{ label: "Offline", tone: "neutral" }],
  },
];

export const VIDEO_CAPTION_QUANT_OPTIONS: Array<{ value: VideoCaptionQuant; label: string }> = [
  { value: "4bit", label: "4-bit NF4 (bitsandbytes)" },
  { value: "bf16", label: "bfloat16" },
  { value: "fp16", label: "float16" },
  { value: "none", label: "None (CPU / Full)" },
];

export const VIDEO_CAPTION_STYLE_OPTIONS: Array<{ value: VideoCaptionStyle; label: string }> = [
  { value: "detailed", label: "Detailed Scene + Motion" },
  { value: "motion_focus", label: "Motion & Camera Focus" },
  { value: "concise", label: "Concise One-Sentence" },
];

export type VideoCaptionPresetId =
  | "action_motion"
  | "character_video"
  | "camera_movement"
  | "style_video";

export interface VideoCaptionPreset extends WorkerTaskPresetItem<VideoCaptionPresetId> {
  promptStyle: VideoCaptionStyle;
  customPrompt: string;
}

export const VIDEO_CAPTION_PRESETS: readonly VideoCaptionPreset[] = [
  {
    id: "action_motion",
    label: "Action / Motion",
    icon: Activity,
    promptStyle: "motion_focus",
    customPrompt:
      "Describe the subject's motion progression across these ordered frames: what moves, direction, speed, transitions, and camera behavior. Keep descriptions objective for Video LoRA training.",
    hint: "Emphasizes temporal progression, action verbs, and motion speed.",
  },
  {
    id: "character_video",
    label: "Character Video",
    icon: User,
    promptStyle: "detailed",
    customPrompt:
      "Describe the subject's clothing, pose changes, expression, movement, background, lighting, and camera framing across the clip. Avoid naming the person so identity stays in the trigger word.",
    hint: "Keeps appearance & action descriptive while preserving trigger-word identity.",
  },
  {
    id: "camera_movement",
    label: "Camera Work",
    icon: Camera,
    promptStyle: "motion_focus",
    customPrompt:
      "Focus on camera movement (pan, tilt, dolly, handheld, zoom, static), framing changes, depth of field, and main subject motion across these frames.",
    hint: "Ideal for training cinematic camera motion or lens LoRAs.",
  },
  {
    id: "style_video",
    label: "Video Style",
    icon: Palette,
    promptStyle: "detailed",
    customPrompt:
      "Describe only the subjects, actions, environment, lighting, and camera movement across the frames. Do NOT mention art style, medium, rendering technique, or film grain so the LoRA learns the style.",
    hint: "Omits medium/style terms so the LoRA absorbs the visual aesthetic.",
  },
];

export function resolveVideoCaptionCapabilities({
  capabilities,
  hideUnsupported,
  qualityTier,
  manualModel,
  manualQuant,
}: {
  capabilities: HardwareCapabilitiesResponse | null;
  hideUnsupported: boolean;
  qualityTier: QualitySpeedTier;
  manualModel: VideoCaptionModel | null;
  manualQuant: VideoCaptionQuant | null;
}) {
  const rawProfile =
    capabilities?.dataset.autotag_profiles?.find((p) => p.tier === qualityTier) ?? null;
  const videoModelIds = new Set<string>(VIDEO_CAPTION_MODEL_OPTIONS.map((o) => o.value));
  const activeProfile = rawProfile && videoModelIds.has(rawProfile.model) ? rawProfile : null;

  const modelCapMap = indexCapabilities(capabilities?.dataset.autotag_models);
  const filteredModels = filterOptionsByCapability(
    VIDEO_CAPTION_MODEL_OPTIONS,
    modelCapMap,
    hideUnsupported,
  );

  const desiredModel = (manualModel ?? activeProfile?.model ?? "qwen25vl3b") as VideoCaptionModel;
  const effectiveModel = (
    filteredModels.visible.some((o) => o.value === desiredModel)
      ? desiredModel
      : (pickRecommendedOption(filteredModels.visible, modelCapMap) ?? desiredModel)
  ) as VideoCaptionModel;

  const quantCapMap = indexCapabilities(
    capabilities?.dataset.autotag_model_quantizations?.[effectiveModel] ??
      capabilities?.dataset.autotag_quantizations,
  );
  const filteredQuants = filterOptionsByCapability(
    VIDEO_CAPTION_QUANT_OPTIONS,
    quantCapMap,
    hideUnsupported,
  );

  const desiredQuant = (manualQuant ??
    (activeProfile && activeProfile.model === effectiveModel ? activeProfile.quantization : null) ??
    pickRecommendedOption(filteredQuants.visible, quantCapMap) ??
    "4bit") as VideoCaptionQuant;
  const effectiveQuant = (
    filteredQuants.visible.some((o) => o.value === desiredQuant)
      ? desiredQuant
      : (pickRecommendedOption(filteredQuants.visible, quantCapMap) ?? desiredQuant)
  ) as VideoCaptionQuant;

  const selectedModelCap = modelCapMap.get(effectiveModel);
  const selectedQuantCap = quantCapMap.get(effectiveQuant);
  const showQuantField = !hideUnsupported || effectiveModel !== "heuristic";
  const totalHiddenCount =
    filteredModels.hiddenCount + (showQuantField ? filteredQuants.hiddenCount : 0);
  const totalUnsupportedCount =
    filteredModels.unsupportedCount + (showQuantField ? filteredQuants.unsupportedCount : 0);

  return {
    activeProfile,
    modelCapMap,
    filteredModels,
    effectiveModel,
    quantCapMap,
    filteredQuants,
    effectiveQuant,
    selectedModelCap,
    selectedQuantCap,
    showQuantField,
    totalHiddenCount,
    totalUnsupportedCount,
  };
}
