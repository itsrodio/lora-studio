import { type ActiveTaskInfo, api } from "@/lib/api";
import { getModalityTheme } from "@/lib/modality-theme";
import { projectRoute, type StudioRoute } from "@/lib/router";

export interface DatasetTaskAction {
  nonce: number;
  datasetId: string;
  itemId?: string | null;
  modal: "autotag" | "autocrop" | "upscale" | "video_split" | "video_fps" | "video_caption";
}

export function taskKey(task: ActiveTaskInfo): string {
  return `${task.kind}:${task.id}`;
}

export function parseUpscalePreviewTask(task: ActiveTaskInfo) {
  if (
    task.kind === "upscale" &&
    task.id.startsWith("preview:") &&
    task.dataset_id &&
    task.item_id
  ) {
    return {
      datasetId: task.dataset_id,
      itemId: task.item_id,
      sessionId: task.id.slice("preview:".length),
    };
  }
  return null;
}

export function taskToDatasetAction(task: ActiveTaskInfo): Omit<DatasetTaskAction, "nonce"> | null {
  const preview = parseUpscalePreviewTask(task);
  if (preview) {
    return {
      datasetId: preview.datasetId,
      itemId: preview.itemId,
      modal: "upscale",
    };
  }
  if (
    task.kind === "autotag" ||
    task.kind === "autocrop" ||
    task.kind === "upscale" ||
    task.kind === "video_split" ||
    task.kind === "video_fps" ||
    task.kind === "video_caption"
  ) {
    return {
      datasetId: task.dataset_id ?? task.id,
      itemId: null,
      modal: task.kind,
    };
  }
  return null;
}

export function taskDestinationLabel(task: ActiveTaskInfo): string {
  if (parseUpscalePreviewTask(task)) {
    return "Open Upscale Previews";
  }
  switch (task.kind) {
    case "autotag":
      return "Open Auto-Tag";
    case "autocrop":
      return "Open Auto-Crop";
    case "upscale":
      return "Open Upscaler";
    case "video_split":
      return "Open Scene Split";
    case "video_fps":
      return "Open Resample FPS";
    case "video_caption":
      return "Open Video Caption";
    case "comparison":
      return "Open Comparison";
    case "training":
    case "engine_install":
      return "Go to Training";
    case "runtime_install":
      return "Go to System";
  }
}

export function taskStopTooltip(kind: ActiveTaskInfo["kind"]): string {
  if (kind === "autotag" || kind === "upscale" || kind === "video_caption") {
    return "Stop & release VRAM";
  }
  if (kind === "autocrop" || kind === "video_split" || kind === "video_fps") {
    return "Stop worker";
  }
  if (kind === "comparison") {
    return "Stop preview generation & release VRAM";
  }
  if (kind === "training") {
    return "Stop training job";
  }
  return "Cancel installation";
}

export function progressBarClass(kind: ActiveTaskInfo["kind"], indeterminate: boolean): string {
  const pulse = indeterminate ? " animate-pulse" : "";
  const imageBar = getModalityTheme("image").progressIndicatorClass;
  const videoBar = getModalityTheme("video").progressIndicatorClass;

  switch (kind) {
    case "training":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-orange-500${pulse}`;
    case "comparison":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-sky-500${pulse}`;
    case "autotag":
    case "autocrop":
    case "upscale":
      return `[&_[data-slot=progress-track]]:h-1.5 ${imageBar}${pulse}`;
    case "video_split":
    case "video_fps":
    case "video_caption":
      return `[&_[data-slot=progress-track]]:h-1.5 ${videoBar}${pulse}`;
    case "runtime_install":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-amber-500${pulse}`;
    case "engine_install":
      return `[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-orange-500${pulse}`;
  }
}

export function taskToStudioRoute(task: ActiveTaskInfo): StudioRoute | null {
  const preview = parseUpscalePreviewTask(task);
  if (preview) {
    return projectRoute(preview.datasetId, "data", { itemId: preview.itemId });
  }
  if (
    task.kind === "autotag" ||
    task.kind === "autocrop" ||
    task.kind === "upscale" ||
    task.kind === "video_split" ||
    task.kind === "video_fps" ||
    task.kind === "video_caption"
  ) {
    return projectRoute(task.dataset_id ?? task.id, "data");
  }
  if (task.kind === "training" || task.kind === "comparison") {
    return task.dataset_id
      ? projectRoute(task.dataset_id, "train", { jobId: task.id })
      : { view: "projects" };
  }
  return null;
}

export function formatTaskCounter(task: ActiveTaskInfo): string | null {
  if (
    task.current !== null &&
    task.current !== undefined &&
    task.total !== null &&
    task.total !== undefined &&
    task.total > 0
  ) {
    return `${task.current}/${task.total}`;
  }
  if (task.progress !== null && task.progress !== undefined) {
    return `${task.progress}%`;
  }
  return null;
}

export function formatInspectCounter(task: ActiveTaskInfo, isFinished: boolean): string {
  if (isFinished) return "100%";
  if (
    task.current !== null &&
    task.current !== undefined &&
    task.total !== null &&
    task.total !== undefined &&
    task.total > 0
  ) {
    const pctSuffix =
      task.progress !== null && task.progress !== undefined ? ` (${task.progress}%)` : "";
    return `${task.current} / ${task.total}${pctSuffix}`;
  }
  if (task.progress !== null && task.progress !== undefined) {
    return `${task.progress}%`;
  }
  return "Working...";
}

export async function resolveEndedTaskOutcome(
  task: ActiveTaskInfo,
): Promise<{ status: "completed" | "failed" | "stopped"; errorDetail: string | null }> {
  let status: "completed" | "failed" | "stopped" = "completed";
  let errorDetail: string | null = null;

  try {
    if (task.kind === "training") {
      const job = await api.getTrainingJob(task.id);
      if (job.status === "failed") {
        status = "failed";
        errorDetail = job.error_message ?? null;
      } else if (job.status === "stopped") {
        status = "stopped";
      }
    } else if (task.kind === "comparison") {
      const st = await api.getTrainingComparison(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.error ?? st.message ?? null;
      } else if (st.status === "stopped") {
        status = "stopped";
      }
    } else if (task.kind === "engine_install") {
      const res = await api.getTrainingEngineStatus();
      if (res.install.status === "failed") {
        status = res.install.error === "Cancelled" ? "stopped" : "failed";
        errorDetail = res.install.error ?? res.install.message ?? null;
      }
    } else if (task.kind === "runtime_install") {
      const st = await api.getMlRuntimeStatus();
      if (st.status === "failed") {
        status = st.error === "Cancelled" ? "stopped" : "failed";
        errorDetail = st.error ?? st.message ?? null;
      }
    } else if (task.kind === "autotag") {
      const st = await api.getAutotagStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    } else if (task.kind === "autocrop") {
      const st = await api.getAutoCropStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    } else if (task.kind === "upscale") {
      const preview = parseUpscalePreviewTask(task);
      const st = preview
        ? await api.getUpscalePreviewStatus(preview.datasetId, preview.itemId, preview.sessionId)
        : await api.getUpscaleStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    } else if (task.kind === "video_split") {
      const st = await api.getVideoSplitStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    } else if (task.kind === "video_fps") {
      const st = await api.getVideoFpsStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    } else if (task.kind === "video_caption") {
      const st = await api.getVideoCaptionStatus(task.id);
      if (st.status === "failed") {
        status = "failed";
        errorDetail = st.message ?? null;
      } else if (st.status === "cancelled") {
        status = "stopped";
      }
    }
  } catch {
    // Fall back to generic notification if status lookup fails
  }

  return { status, errorDetail };
}

export async function stopTaskByKind(task: ActiveTaskInfo): Promise<string> {
  if (task.kind === "autotag") {
    await api.stopAutotag(task.id);
    return `Auto-tagging stopped for "${task.label}" & VRAM released`;
  }
  if (task.kind === "autocrop") {
    await api.stopAutoCrop(task.id);
    return `Smart Auto-Crop stopped for "${task.label}"`;
  }
  if (task.kind === "upscale") {
    const preview = parseUpscalePreviewTask(task);
    if (preview) {
      await api.stopUpscalePreview(preview.datasetId, preview.itemId, preview.sessionId);
      return `Upscale preview stopped for "${task.label}" & VRAM released`;
    }
    await api.stopUpscale(task.id);
    return `Upscaling stopped for "${task.label}" & VRAM released`;
  }
  if (task.kind === "video_split") {
    await api.stopVideoSplit(task.id);
    return `Scene Split stopped for "${task.label}"`;
  }
  if (task.kind === "video_fps") {
    await api.stopVideoFps(task.id);
    return `FPS Resampling stopped for "${task.label}"`;
  }
  if (task.kind === "video_caption") {
    await api.stopVideoCaption(task.id);
    return `Video captioning stopped for "${task.label}" & VRAM released`;
  }
  if (task.kind === "training") {
    await api.stopTrainingJob(task.id);
    return `Training stopped: "${task.label}"`;
  }
  if (task.kind === "comparison") {
    await api.stopTrainingComparison(task.id);
    return `Checkpoint previews stopped: "${task.label}"`;
  }
  if (task.kind === "engine_install") {
    await api.stopTrainingEngineInstall();
    return "Training engine installation cancelled";
  }
  await api.stopVlmRuntimeInstall();
  return "ML runtime installation cancelled";
}
