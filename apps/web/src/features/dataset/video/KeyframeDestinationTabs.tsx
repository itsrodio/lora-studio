import { Download, FolderOutput } from "lucide-react";
import { ModalityIcon } from "@/components/ModalityBadge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DatasetSummary } from "@/lib/api";

const RESOLUTION_OPTIONS = [512, 768, 1024] as const;

interface KeyframeDestinationTabsProps {
  destTab: "project" | "export";
  onDestTabChange: (tab: "project" | "export") => void;
  projectMode: "new" | "existing";
  onProjectModeChange: (mode: "new" | "existing") => void;
  imageDatasets: DatasetSummary[];
  newName: string;
  onNewNameChange: (name: string) => void;
  triggerWord: string;
  onTriggerWordChange: (word: string) => void;
  targetResolution: number;
  onTargetResolutionChange: (res: number) => void;
  existingDatasetId: string;
  onExistingDatasetIdChange: (id: string) => void;
  hasClipCaption: boolean;
  copyCaption: boolean;
  onCopyCaptionChange: (copy: boolean) => void;
  folderPath: string;
  onFolderPathChange: (path: string) => void;
  selectedCount: number;
  canExport: boolean;
  submitting: boolean;
  onExportZip: () => void;
  onExportFolder: () => void;
}

export function KeyframeDestinationTabs({
  destTab,
  onDestTabChange,
  projectMode,
  onProjectModeChange,
  imageDatasets,
  newName,
  onNewNameChange,
  triggerWord,
  onTriggerWordChange,
  targetResolution,
  onTargetResolutionChange,
  existingDatasetId,
  onExistingDatasetIdChange,
  hasClipCaption,
  copyCaption,
  onCopyCaptionChange,
  folderPath,
  onFolderPathChange,
  selectedCount,
  canExport,
  submitting,
  onExportZip,
  onExportFolder,
}: KeyframeDestinationTabsProps) {
  return (
    <Tabs
      value={destTab}
      onValueChange={(v) => onDestTabChange(v === "export" ? "export" : "project")}
    >
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="project" className="text-xs">
          <ModalityIcon modality="image" className="size-3.5" />
          Image LoRA Project
        </TabsTrigger>
        <TabsTrigger value="export" className="text-xs">
          <FolderOutput className="size-3.5" />
          Local Folder / ZIP
        </TabsTrigger>
      </TabsList>

      <TabsContent value="project" className="space-y-3 pt-3">
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="xs"
            variant={projectMode === "new" ? "secondary" : "outline"}
            onClick={() => onProjectModeChange("new")}
          >
            New Image project
          </Button>
          <Button
            type="button"
            size="xs"
            variant={projectMode === "existing" ? "secondary" : "outline"}
            disabled={imageDatasets.length === 0}
            onClick={() => onProjectModeChange("existing")}
          >
            Existing Image project ({imageDatasets.length})
          </Button>
        </div>

        {projectMode === "new" ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="kf-proj-name" className="text-xs">
                Project Name
              </FieldLabel>
              <Input
                id="kf-proj-name"
                value={newName}
                onChange={(e) => onNewNameChange(e.target.value)}
                className="h-8 text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="kf-proj-res" className="text-xs">
                Target Resolution
              </FieldLabel>
              <Select
                value={String(targetResolution)}
                onValueChange={(v) => {
                  if (v) onTargetResolutionChange(Number(v));
                }}
              >
                <SelectTrigger id="kf-proj-res" className="h-8 text-xs">
                  <SelectValue>{targetResolution}px</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RESOLUTION_OPTIONS.map((r) => (
                    <SelectItem key={r} value={String(r)} className="text-xs">
                      {r}px
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="sm:col-span-3">
              <FieldLabel htmlFor="kf-proj-trigger" className="text-xs">
                Trigger Word (optional)
              </FieldLabel>
              <Input
                id="kf-proj-trigger"
                value={triggerWord}
                onChange={(e) => onTriggerWordChange(e.target.value)}
                placeholder="ohwx person"
                className="h-8 text-xs"
              />
            </Field>
          </div>
        ) : (
          <Field>
            <FieldLabel htmlFor="kf-existing-proj" className="text-xs">
              Destination Image LoRA Project
            </FieldLabel>
            <Select
              value={existingDatasetId}
              onValueChange={(v) => {
                if (v) onExistingDatasetIdChange(v);
              }}
            >
              <SelectTrigger id="kf-existing-proj" className="h-8 text-xs">
                <SelectValue>
                  {imageDatasets.find((d) => d.id === existingDatasetId)?.name ??
                    "Select project..."}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {imageDatasets.map((ds) => (
                  <SelectItem key={ds.id} value={ds.id} className="text-xs">
                    {ds.name} ({ds.item_count} imgs)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        {hasClipCaption && (
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox
              checked={copyCaption}
              onCheckedChange={(checked) => onCopyCaptionChange(Boolean(checked))}
            />
            <span>Copy clip caption to extracted frames</span>
          </label>
        )}
      </TabsContent>

      <TabsContent value="export" className="space-y-3 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="text-xs text-muted-foreground">
            Download selected PNG keyframes as a ZIP archive.
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!canExport}
            onClick={onExportZip}
          >
            {submitting ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />}
            Download ZIP ({selectedCount})
          </Button>
        </div>

        <Field>
          <FieldLabel htmlFor="kf-export-folder" className="text-xs">
            Or save PNGs to a local folder
          </FieldLabel>
          <div className="flex gap-2">
            <Input
              id="kf-export-folder"
              value={folderPath}
              onChange={(e) => onFolderPathChange(e.target.value)}
              placeholder="C:\Users\...\keyframes"
              className="h-8 flex-1 text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canExport || !folderPath.trim()}
              onClick={onExportFolder}
            >
              <FolderOutput className="size-3.5" />
              Export Folder
            </Button>
          </div>
        </Field>
      </TabsContent>
    </Tabs>
  );
}
