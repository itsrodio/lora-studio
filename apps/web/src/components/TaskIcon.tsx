import { Crop, Flame, Gauge, Maximize2, Package, Scissors, Sparkles } from "lucide-react";
import type { ActiveTaskInfo } from "@/lib/api";

export function TaskIcon({
  kind,
  className = "size-3.5",
}: {
  kind: ActiveTaskInfo["kind"];
  className?: string;
}) {
  switch (kind) {
    case "training":
      return <Flame className={`${className} shrink-0 text-orange-500`} />;
    case "autotag":
      return <Sparkles className={`${className} shrink-0 text-sky-500`} />;
    case "autocrop":
      return <Crop className={`${className} shrink-0 text-emerald-500`} />;
    case "upscale":
      return <Maximize2 className={`${className} shrink-0 text-violet-500`} />;
    case "video_split":
      return <Scissors className={`${className} shrink-0 text-emerald-500`} />;
    case "video_fps":
      return <Gauge className={`${className} shrink-0 text-violet-500`} />;
    case "video_caption":
      return <Sparkles className={`${className} shrink-0 text-sky-500`} />;
    case "runtime_install":
      return <Package className={`${className} shrink-0 text-amber-500`} />;
    case "engine_install":
      return <Package className={`${className} shrink-0 text-orange-500`} />;
  }
}
