import { Archive, CheckCircle2, Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { api, resolveApiUrl, type TrainingCheckpoint } from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import { formatCheckpointLabel } from "./trainingMonitorHelpers";

interface TrainingCheckpointsCardProps {
  jobId: string;
  jobName: string;
  checkpoints: TrainingCheckpoint[];
}

export function TrainingCheckpointsCard({
  jobId,
  jobName,
  checkpoints,
}: TrainingCheckpointsCardProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);

  if (checkpoints.length === 0) {
    return null;
  }

  const validSelected = checkpoints
    .filter((cp) => selected.has(cp.filename))
    .map((c) => c.filename);
  const allSelected = validSelected.length === checkpoints.length;

  const toggleOne = (filename: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(checkpoints.map((cp) => cp.filename)));
    }
  };

  const handleExportZip = async () => {
    const targets = validSelected.length > 0 ? validSelected : checkpoints.map((c) => c.filename);
    setExporting(true);
    try {
      const res = await api.exportTrainingCheckpointsZip(jobId, targets);
      toast.success(`Exported ${targets.length} checkpoint(s) to ${res.filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export checkpoints ZIP");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Saved LoRA Checkpoints</CardTitle>
        <CardDescription className="text-xs">
          Download any individual step checkpoint or select multiple checkpoints to export as a ZIP
          archive.
        </CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center gap-2">
            {checkpoints.length > 1 && (
              <Button type="button" size="sm" variant="ghost" onClick={toggleAll}>
                {allSelected ? "Clear selection" : "Select all"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting}
              onClick={() => void handleExportZip()}
            >
              {exporting ? <Spinner className="size-3.5" /> : <Archive className="size-3.5" />}
              {validSelected.length > 0
                ? `Export Selected (${validSelected.length}) ZIP`
                : `Export All (${checkpoints.length}) ZIP`}
            </Button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="divide-y divide-border rounded-lg border border-border">
          {checkpoints.map((cp) => {
            const checked = selected.has(cp.filename);
            return (
              <div
                key={cp.filename}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs transition hover:bg-muted/30"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleOne(cp.filename)}
                    aria-label={`Select checkpoint ${cp.filename}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {formatCheckpointLabel(cp)}
                      </span>
                      {cp.is_final && (
                        <Badge className="h-4.5 gap-1 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="size-2.5" aria-hidden="true" />
                          Final
                        </Badge>
                      )}
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatFileSize(cp.size_bytes)}
                      </span>
                    </div>
                    <p className="truncate font-mono text-[10px] text-muted-foreground">
                      {cp.filename}
                    </p>
                  </div>
                </label>

                <a
                  href={resolveApiUrl(cp.download_url)}
                  download={cp.filename || `${jobName}.safetensors`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:bg-muted"
                >
                  <Download className="size-3" aria-hidden="true" />
                  Download
                </a>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
