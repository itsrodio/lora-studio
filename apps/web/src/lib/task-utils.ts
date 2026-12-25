import type { ActiveTaskInfo } from "@/lib/api";

export function taskKindLabel(kind: ActiveTaskInfo["kind"]): string {
  switch (kind) {
    case "autotag":
      return "VLM Auto-Tag";
    case "autocrop":
      return "Smart Auto-Crop";
    case "upscale":
      return "Upscale";
    case "video_split":
      return "Scene Split";
    case "video_fps":
      return "Resample FPS";
    case "video_caption":
      return "Video Caption";
    case "training":
      return "LoRA Training";
    case "comparison":
      return "Checkpoint Previews";
    case "runtime_install":
      return "ML Runtime";
    case "engine_install":
      return "Training Engine";
  }
}

export function formatTaskTitle(task: ActiveTaskInfo): string {
  switch (task.kind) {
    case "training":
      return `Training: ${task.label}`;
    case "comparison":
      return `Checkpoint Previews: ${task.label}`;
    case "autotag":
      return `Auto-Tagging (${task.subtitle || "VLM"}): ${task.label}`;
    case "autocrop":
      return `Smart Auto-Crop (${task.subtitle || "Auto"}): ${task.label}`;
    case "upscale":
      return `Upscaling (${task.subtitle || "AI"}): ${task.label}`;
    case "video_split":
      return `Scene Split: ${task.label}`;
    case "video_fps":
      return `Resampling FPS: ${task.label}`;
    case "video_caption":
      return `Video Captioning (${task.subtitle || "VLM"}): ${task.label}`;
    case "runtime_install":
    case "engine_install":
      return task.label;
  }
}
