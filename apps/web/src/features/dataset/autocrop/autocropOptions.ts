import { Box, Film, PersonStanding, Sparkles, User } from "lucide-react";
import type { ModelChip } from "@/features/dataset/modelOptionHelpers";
import type { WorkerTaskPresetItem } from "@/features/dataset/WorkerTaskPresets";
import type { AutoCropStartRequest } from "@/lib/api";

export type AutoCropModelGroup = "yolo" | "vlm" | "offline";

export interface AutoCropModelOption {
  value: NonNullable<AutoCropStartRequest["model"]>;
  name: string;
  label: string;
  chips: ModelChip[];
  group: AutoCropModelGroup;
  description: string;
}

export const AUTOCROP_GROUP_ORDER: readonly AutoCropModelGroup[] = ["yolo", "vlm", "offline"];

export const AUTOCROP_GROUP_LABELS: Record<AutoCropModelGroup, string> = {
  yolo: "YOLO Face & Person (Fast ONNX · CPU/GPU)",
  vlm: "Vision-Language Grounding (GPU)",
  offline: "Offline Fallback",
};

export const AUTOCROP_MODEL_OPTIONS: AutoCropModelOption[] = [
  {
    value: "yolo_face",
    name: "YOLOv11s Face",
    label: "YOLOv11s Face (Photo / General)",
    chips: [
      { label: "Photo", tone: "sky" },
      { label: "Fast ONNX", tone: "emerald" },
      { label: "No VRAM", tone: "neutral" },
    ],
    group: "yolo",
    description:
      "Fast face detector for precise headshot, upper-body, and portrait centering without GPU VRAM.",
  },
  {
    value: "yolo_person",
    name: "YOLOv11s Person",
    label: "YOLOv11s Person (Photo / General)",
    chips: [
      { label: "Photo", tone: "sky" },
      { label: "Full Body", tone: "primary" },
      { label: "Fast ONNX", tone: "emerald" },
    ],
    group: "yolo",
    description: "Detects full human silhouettes for upper-body or full-body photo LoRA framing.",
  },
  {
    value: "yolo_anime_face",
    name: "YOLOv8s Anime Face",
    label: "YOLOv8s Anime Face v1.4",
    chips: [
      { label: "Anime", tone: "amber" },
      { label: "Face", tone: "sky" },
      { label: "ONNX", tone: "emerald" },
    ],
    group: "yolo",
    description: "Tuned for anime and 2D illustration faces with accurate headshot/bust framing.",
  },
  {
    value: "yolo_anime_person",
    name: "YOLOv8s Anime Person",
    label: "YOLOv8s Anime Person v1.3",
    chips: [
      { label: "Anime", tone: "amber" },
      { label: "Full Body", tone: "primary" },
      { label: "ONNX", tone: "emerald" },
    ],
    group: "yolo",
    description: "Detects full anime/illustration characters for body-aware cropping.",
  },
  {
    value: "florence2",
    name: "Florence-2 Grounding",
    label: "Florence-2 Subject Grounding (AI · GPU)",
    chips: [
      { label: "Any Object", tone: "primary" },
      { label: "GPU", tone: "sky" },
    ],
    group: "vlm",
    description: "Open-vocabulary subject grounding for arbitrary objects, scenes, or prompts.",
  },
  {
    value: "heuristic",
    name: "Local Saliency",
    label: "Fast Local Saliency (Offline · No GPU)",
    chips: [
      { label: "Offline", tone: "neutral" },
      { label: "Instant", tone: "emerald" },
    ],
    group: "offline",
    description: "Instant Pillow edge-saliency framing with zero ML dependencies.",
  },
];

export function isYoloAutoCropModel(model: string): boolean {
  return model.startsWith("yolo_");
}

export const FRAMING_PRESET_OPTIONS: Array<{
  value: NonNullable<AutoCropStartRequest["framing_preset"]>;
  label: string;
}> = [
  { value: "auto", label: "Auto (Tight Subject)" },
  { value: "headshot", label: "Headshot (Face & Hair)" },
  { value: "upper_body", label: "Upper Body (Bust / Torso)" },
  { value: "full_body", label: "Full Body (Full Silhouette)" },
];

export const ASPECT_OPTIONS: Array<{
  value: NonNullable<AutoCropStartRequest["aspect"]>;
  label: string;
}> = [
  { value: "auto_bucket", label: "Auto (Closest Trainer Bucket)" },
  { value: "1:1", label: "1:1 Square" },
  { value: "4:5", label: "4:5 Portrait" },
  { value: "3:4", label: "3:4 Portrait" },
  { value: "2:3", label: "2:3 Portrait" },
  { value: "9:16", label: "9:16 Vertical" },
  { value: "5:4", label: "5:4 Landscape" },
  { value: "4:3", label: "4:3 Landscape" },
  { value: "3:2", label: "3:2 Landscape" },
  { value: "16:9", label: "16:9 Widescreen" },
];

export type AutoCropTaskPresetId =
  | "portrait_photo"
  | "full_body"
  | "anime_character"
  | "product_object"
  | "wide_scene";

export interface AutoCropTaskPreset extends WorkerTaskPresetItem<AutoCropTaskPresetId> {
  preferredModels: readonly NonNullable<AutoCropStartRequest["model"]>[];
  framing: NonNullable<AutoCropStartRequest["framing_preset"]>;
  aspect: NonNullable<AutoCropStartRequest["aspect"]>;
  padding: number;
  subjectPrompt?: string;
}

export const AUTOCROP_TASK_PRESETS: readonly AutoCropTaskPreset[] = [
  {
    id: "portrait_photo",
    label: "Photo Portrait",
    icon: User,
    preferredModels: ["yolo_face", "florence2", "heuristic"],
    framing: "headshot",
    aspect: "auto_bucket",
    padding: 0.22,
    hint: "YOLOv11s Face · Headshot framing · 22% breathing room",
  },
  {
    id: "full_body",
    label: "Full Body",
    icon: PersonStanding,
    preferredModels: ["yolo_person", "florence2", "heuristic"],
    framing: "full_body",
    aspect: "2:3",
    padding: 0.14,
    hint: "YOLOv11s Person · Full silhouette · 2:3 vertical",
  },
  {
    id: "anime_character",
    label: "Anime Character",
    icon: Sparkles,
    preferredModels: ["yolo_anime_face", "yolo_anime_person", "florence2"],
    framing: "upper_body",
    aspect: "auto_bucket",
    padding: 0.2,
    hint: "YOLOv8s Anime Face · Upper body · Closest bucket",
  },
  {
    id: "product_object",
    label: "Product / Object",
    icon: Box,
    preferredModels: ["florence2", "heuristic"],
    framing: "auto",
    aspect: "1:1",
    subjectPrompt: "main object, product",
    padding: 0.16,
    hint: "Florence-2 Grounding · 1:1 square · Object-centered",
  },
  {
    id: "wide_scene",
    label: "Wide / Scene",
    icon: Film,
    preferredModels: ["heuristic", "florence2"],
    framing: "auto",
    aspect: "16:9",
    padding: 0.08,
    hint: "Fast Saliency · 16:9 widescreen · Minimal crop",
  },
];
