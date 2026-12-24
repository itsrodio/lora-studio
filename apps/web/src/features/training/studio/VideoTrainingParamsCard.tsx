import { cn } from "cn";
import { Film } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { BaseModelOption, TrainingConfig } from "@/lib/api";
import { getModalityTheme } from "@/lib/modality-theme";
import { VIDEO_FPS_PRESETS, VIDEO_FRAME_PRESETS } from "./trainingConfigHelpers";

interface VideoTrainingParamsCardProps {
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  selectedBaseModel?: BaseModelOption;
}

export function VideoTrainingParamsCard({
  config,
  setConfig,
  selectedBaseModel,
}: VideoTrainingParamsCardProps) {
  const videoTheme = getModalityTheme("video");
  const numFrames = config.video_num_frames ?? 49;
  const targetFps = config.video_fps ?? 16;
  const sampleFrames = config.sample_num_frames ?? 41;
  const sampleFps = config.sample_fps ?? targetFps;
  const estClipSec = targetFps > 0 ? (numFrames / targetFps).toFixed(1) : "—";

  return (
    <Card className={videoTheme.cardBorderClass}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Film className={cn("size-4", videoTheme.iconClass)} aria-hidden="true" />
            <span>Video Parameters</span>
          </CardTitle>
          <Badge
            variant="outline"
            className={cn("h-5 px-2 text-[10px] font-medium", videoTheme.badgeClass)}
          >
            {selectedBaseModel?.arch === "custom"
              ? config.custom_model_arch?.trim() || "wan21"
              : (selectedBaseModel?.arch ?? "video")}{" "}
            · ~{estClipSec}s window
          </Badge>
        </div>
        <CardDescription className="text-xs">
          Temporal training window, frame rate normalization, and validation preview clip settings.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field>
              <FieldLabel htmlFor="video-num-frames" className="text-xs">
                Target Frames
              </FieldLabel>
              <Input
                id="video-num-frames"
                type="number"
                min={1}
                max={257}
                step={1}
                value={numFrames}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((c) => ({
                    ...c,
                    video_num_frames: Number.isFinite(val)
                      ? Math.max(1, Math.min(257, Math.trunc(val)))
                      : c.video_num_frames,
                  }));
                }}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {VIDEO_FRAME_PRESETS.map((preset) => {
                  const active = numFrames === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, video_num_frames: preset }))}
                      className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition ${
                        active
                          ? videoTheme.chipActiveClass
                          : "border-border bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      }`}
                    >
                      {preset}f
                    </button>
                  );
                })}
              </div>
              <FieldDescription className="text-[10px]">
                Use 4n+1 / 8n+1 (e.g. 17, 33, 49, 81) for temporal VAEs.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="video-fps" className="text-xs">
                Target FPS
              </FieldLabel>
              <Input
                id="video-fps"
                type="number"
                min={1}
                max={60}
                step={1}
                value={targetFps}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((c) => ({
                    ...c,
                    video_fps: Number.isFinite(val)
                      ? Math.max(1, Math.min(60, Math.trunc(val)))
                      : c.video_fps,
                  }));
                }}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {VIDEO_FPS_PRESETS.map((preset) => {
                  const active = targetFps === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({ ...c, video_fps: preset, sample_fps: preset }))
                      }
                      className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition ${
                        active
                          ? videoTheme.chipActiveClass
                          : "border-border bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      }`}
                    >
                      {preset} fps
                    </button>
                  );
                })}
              </div>
              <FieldDescription className="text-[10px]">
                Wan 2.1 uses 16 fps; LTX / Hunyuan use 24 fps.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="video-sample-frames" className="text-xs">
                Sample Frames
              </FieldLabel>
              <Input
                id="video-sample-frames"
                type="number"
                min={1}
                max={257}
                step={1}
                value={sampleFrames}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((c) => ({
                    ...c,
                    sample_num_frames: Number.isFinite(val)
                      ? Math.max(1, Math.min(257, Math.trunc(val)))
                      : c.sample_num_frames,
                  }));
                }}
              />
              <FieldDescription className="text-[10px]">
                Length of generated validation preview clips.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="video-sample-fps" className="text-xs">
                Sample FPS
              </FieldLabel>
              <Input
                id="video-sample-fps"
                type="number"
                min={1}
                max={60}
                step={1}
                value={sampleFps}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((c) => ({
                    ...c,
                    sample_fps: Number.isFinite(val)
                      ? Math.max(1, Math.min(60, Math.trunc(val)))
                      : c.sample_fps,
                  }));
                }}
              />
              <FieldDescription className="text-[10px]">
                Playback speed for validation previews.
              </FieldDescription>
            </Field>
          </div>

          <FieldSeparator />

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field orientation="horizontal" className="justify-between gap-3">
              <FieldContent>
                <FieldLabel htmlFor="opt-shrink-video" className="text-xs font-medium">
                  Shrink clips to target frames
                </FieldLabel>
                <FieldDescription className="text-xs">
                  Evenly subsample longer clips to fit target frame count during training.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="opt-shrink-video"
                size="sm"
                checked={Boolean(config.shrink_video_to_frames ?? true)}
                onCheckedChange={(checked) =>
                  setConfig((c) => ({ ...c, shrink_video_to_frames: checked }))
                }
              />
            </Field>

            <Field orientation="horizontal" className="justify-between gap-3">
              <FieldContent>
                <FieldLabel htmlFor="opt-cache-video-latents" className="text-xs font-medium">
                  Cache video latents to disk
                </FieldLabel>
                <FieldDescription className="text-xs">
                  Pre-encode VAE video latents once to dramatically reduce VRAM and step time.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="opt-cache-video-latents"
                size="sm"
                checked={Boolean(config.video_cache_latents ?? true)}
                onCheckedChange={(checked) =>
                  setConfig((c) => ({ ...c, video_cache_latents: checked }))
                }
              />
            </Field>
          </div>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
