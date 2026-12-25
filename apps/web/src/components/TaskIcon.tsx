import { Crop, Flame, Gauge, Grid2x2, Maximize2, Package, Scissors, Sparkles } from "lucide-react";
import type { ActiveTaskInfo } from "@/lib/api";
import { getModalityTheme } from "@/lib/modality-theme";

export function TaskIcon({
  kind,
  className = "size-3.5",
}: {
  kind: ActiveTaskInfo["kind"];
  className?: string;
}) {
  const imageIcon = getModalityTheme("image").iconClass;
  const videoIcon = getModalityTheme("video").iconClass;

  switch (kind) {
    case "training":
      return <Flame className={`${className} shrink-0 text-orange-500`} />;
    case "comparison":
      return <Grid2x2 className={`${className} shrink-0 text-sky-500`} />;
    case "autotag":
      return <Sparkles className={`${className} shrink-0 ${imageIcon}`} />;
    case "autocrop":
      return <Crop className={`${className} shrink-0 ${imageIcon}`} />;
    case "upscale":
      return <Maximize2 className={`${className} shrink-0 ${imageIcon}`} />;
    case "video_split":
      return <Scissors className={`${className} shrink-0 ${videoIcon}`} />;
    case "video_fps":
      return <Gauge className={`${className} shrink-0 ${videoIcon}`} />;
    case "video_caption":
      return <Sparkles className={`${className} shrink-0 ${videoIcon}`} />;
    case "runtime_install":
      return <Package className={`${className} shrink-0 text-amber-500`} />;
    case "engine_install":
      return <Package className={`${className} shrink-0 text-orange-500`} />;
  }
}
