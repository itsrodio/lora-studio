import { Images } from "lucide-react";
import { useState } from "react";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { resolveApiUrl, type SampleImage } from "@/lib/api";

interface TrainingSampleGalleryCardProps {
  samples: SampleImage[];
  sampleEvery: number;
}

export function TrainingSampleGalleryCard({
  samples,
  sampleEvery,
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
                  Samples will appear here automatically every {sampleEvery} steps.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {samples.map((sample) => (
                <Card
                  key={sample.filename}
                  size="sm"
                  onClick={() => setLightboxSample(sample)}
                  className="group cursor-pointer gap-0 bg-background py-0 transition hover:ring-primary"
                >
                  <AspectRatio ratio={1} className="overflow-hidden bg-muted">
                    <img
                      src={resolveApiUrl(sample.url)}
                      alt={sample.filename}
                      loading="lazy"
                      className="size-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  </AspectRatio>
                  <div className="flex items-center justify-between px-2 py-1.5 text-[11px]">
                    <span className="truncate font-medium">
                      {sample.step !== null && sample.step !== undefined
                        ? `Step ${sample.step}`
                        : sample.filename}
                    </span>
                  </div>
                </Card>
              ))}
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
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {lightboxSample?.step !== null && lightboxSample?.step !== undefined
                ? `Sample · Step ${lightboxSample.step}`
                : (lightboxSample?.filename ?? "Sample Preview")}
            </DialogTitle>
          </DialogHeader>
          {lightboxSample && (
            <img
              src={resolveApiUrl(lightboxSample.url)}
              alt={lightboxSample.filename}
              className="mx-auto max-h-[70vh] rounded-lg object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
