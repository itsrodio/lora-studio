import { Film, Images, Play } from "lucide-react";
import { useState } from "react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { resolveApiUrl, type SampleImage, type TrainingPreviewMode } from "@/lib/api";

function isVideoSample(sample: SampleImage): boolean {
  if (sample.media_type === "video") return true;
  const low = sample.filename.toLowerCase();
  return low.endsWith(".mp4") || low.endsWith(".webm");
}

interface TrainingSampleGalleryCardProps {
  samples: SampleImage[];
  sampleEvery: number;
  previewMode?: TrainingPreviewMode;
}

export function TrainingSampleGalleryCard({
  samples,
  sampleEvery,
  previewMode = "during",
}: TrainingSampleGalleryCardProps) {
  const [lightboxSample, setLightboxSample] = useState<SampleImage | null>(null);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Intermediate Generation Samples</CardTitle>
          <CardDescription className="text-xs">
            Inspect generated samples across steps to spot overfitting early and stop training at
            the optimal checkpoint.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {samples.length === 0 ? (
            <Empty className="border border-border p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Images />
                </EmptyMedia>
                <EmptyDescription className="text-xs">
                  {previewMode === "post_training"
                    ? "Mid-training previews were skipped to save VRAM and time. Use Post-Training Checkpoint Comparison below once training finishes."
                    : previewMode === "off"
                      ? "Automatic previews during training are disabled. You can compare saved checkpoints below after training finishes."
                      : `Samples will appear here automatically every ${sampleEvery} steps.`}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {samples.map((sample) => {
                const isVideo = isVideoSample(sample);
                const src = resolveApiUrl(sample.url);
                return (
                  <Card
                    key={sample.filename}
                    size="sm"
                    onClick={() => setLightboxSample(sample)}
                    className="group cursor-pointer gap-0 bg-background py-0 transition hover:ring-primary"
                  >
                    <AspectRatio
                      ratio={isVideo ? 16 / 9 : 1}
                      className="relative overflow-hidden bg-muted"
                    >
                      {isVideo ? (
                        <>
                          <video
                            src={src}
                            width={480}
                            height={270}
                            preload="metadata"
                            muted
                            playsInline
                            className="size-full bg-black object-cover"
                          />
                          <div className="pointer-events-none absolute top-1.5 right-1.5">
                            <Badge className="h-4.5 gap-1 border-0 bg-black/75 px-1.5 text-[10px] text-white backdrop-blur-sm">
                              <Film className="size-2.5" aria-hidden="true" />
                              Video
                            </Badge>
                          </div>
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 opacity-80 transition group-hover:opacity-100">
                            <span className="flex size-8 items-center justify-center rounded-full bg-black/65 text-white shadow">
                              <Play className="size-4 translate-x-0.5" aria-hidden="true" />
                            </span>
                          </div>
                        </>
                      ) : (
                        <img
                          src={src}
                          alt={sample.filename}
                          loading="lazy"
                          className="size-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      )}
                    </AspectRatio>
                    <div className="flex items-center justify-between px-2 py-1.5 text-[11px]">
                      <span className="truncate font-medium">
                        {sample.step !== null && sample.step !== undefined
                          ? `Step ${sample.step}`
                          : sample.filename}
                      </span>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sample Lightbox Modal */}
      <Dialog
        open={Boolean(lightboxSample)}
        onOpenChange={(next) => {
          if (!next) setLightboxSample(null);
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {lightboxSample?.step !== null && lightboxSample?.step !== undefined
                ? `Sample · Step ${lightboxSample.step}`
                : (lightboxSample?.filename ?? "Sample Preview")}
            </DialogTitle>
          </DialogHeader>
          {lightboxSample &&
            (isVideoSample(lightboxSample) ? (
              <video
                key={lightboxSample.url}
                src={resolveApiUrl(lightboxSample.url)}
                controls
                autoPlay
                loop
                playsInline
                width={832}
                height={480}
                className="mx-auto max-h-[70vh] w-full rounded-lg bg-black object-contain"
              />
            ) : (
              <img
                src={resolveApiUrl(lightboxSample.url)}
                alt={lightboxSample.filename}
                className="mx-auto max-h-[70vh] rounded-lg object-contain"
              />
            ))}
        </DialogContent>
      </Dialog>
    </>
  );
}
