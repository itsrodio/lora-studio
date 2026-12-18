import type { AutoCropStartRequest } from "@/lib/api";

export type AutoCropModelGroup = "yolo" | "vlm" | "offline";

export interface AutoCropModelOption {
  value: NonNullable<AutoCropStartRequest["model"]>;
  label: string;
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
    label: "YOLOv11s Face (Photo / General)",
    group: "yolo",
    description:
      "Fast face detector for precise headshot, upper-body, and portrait centering without GPU VRAM.",
  },
  {
    value: "yolo_person",
    label: "YOLOv11s Person (Photo / General)",
    group: "yolo",
    description: "Detects full human silhouettes for upper-body or full-body photo LoRA framing.",
  },
  {
    value: "yolo_anime_face",
    label: "YOLOv8s Anime Face v1.4",
    group: "yolo",
    description: "Tuned for anime and 2D illustration faces with accurate headshot/bust framing.",
  },
  {
    value: "yolo_anime_person",
    label: "YOLOv8s Anime Person v1.3",
    group: "yolo",
    description: "Detects full anime/illustration characters for body-aware cropping.",
  },
  {
    value: "florence2",
    label: "Florence-2 Subject Grounding (AI · GPU)",
    group: "vlm",
    description: "Open-vocabulary subject grounding for arbitrary objects, scenes, or prompts.",
  },
  {
    value: "heuristic",
    label: "Fast Local Saliency (Offline · No GPU)",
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
