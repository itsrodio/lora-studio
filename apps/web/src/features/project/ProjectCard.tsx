import { cn } from "cn";
import {
  CheckCircle2,
  Copy,
  Download,
  Film,
  Flame,
  FolderOpen,
  Image,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ProjectStep } from "@/features/project/ProjectStepper";
import { getProjectStatus } from "@/features/project/projectStatus";
import type { DatasetSummary } from "@/lib/api";
import { formatRelativeDate } from "@/lib/format";

interface ProjectCardProps {
  project: DatasetSummary;
  onOpenProject: (projectId: string, step: ProjectStep) => void;
  onEditProject: (project: DatasetSummary) => void;
  onDeleteProject: (project: DatasetSummary) => void;
  onOpenExportArchive: (projectId: string) => void;
}

const MINI_STAGE_LABELS = ["Data", "Prepare", "Train", "Export"] as const;

export function ProjectCard({
  project,
  onOpenProject,
  onEditProject,
  onDeleteProject,
  onOpenExportArchive,
}: ProjectCardProps) {
  const activeItems = Math.max(0, project.item_count - project.excluded_count);
  const runCount = project.run_count ?? 0;
  const artifactCount = project.artifact_count ?? 0;
  const activeRunCount = project.active_run_count ?? 0;
  const isDataDone = project.item_count > 0;
  const isPrepareDone = activeItems > 0 && project.tagged_count >= activeItems;
  const isTrainDone = artifactCount > 0;
  const stageFlags = [isDataDone, isPrepareDone, isTrainDone, isTrainDone];
  const hasTrigger = project.trigger_word.trim().length > 0;
  const updatedLabel = formatRelativeDate(project.updated_at);
  const status = getProjectStatus(project);

  const handleCopyTrigger = () => {
    void navigator.clipboard.writeText(project.trigger_word);
    toast.success(`Copied "${project.trigger_word}"`);
  };

  const statusBadge =
    status === "training" ? (
      <Badge
        variant="secondary"
        className="h-5 gap-1 bg-sky-500/15 px-1.5 text-[10px] text-sky-700 dark:text-sky-300"
      >
        <span className="size-1.5 animate-pulse rounded-full bg-sky-500" aria-hidden="true" />
        Training
      </Badge>
    ) : status === "trained" ? (
      <Badge
        variant="secondary"
        className="h-5 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
      >
        {artifactCount} LoRA ready
      </Badge>
    ) : status === "ready" ? (
      <Badge variant="secondary" className="h-5 bg-primary/15 px-1.5 text-[10px] text-primary">
        Ready to train
      </Badge>
    ) : (
      <Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground">
        Draft
      </Badge>
    );

  const renderMenuItems = (
    Item: typeof DropdownMenuItem | typeof ContextMenuItem,
    Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator,
  ) => (
    <>
      <Item onClick={() => onOpenProject(project.id, "data")}>
        <FolderOpen />
        Open Project
      </Item>
      <Item disabled={!isDataDone} onClick={() => onOpenProject(project.id, "prepare")}>
        <Sparkles />
        Prepare &amp; Health
      </Item>
      <Item disabled={!isDataDone} onClick={() => onOpenProject(project.id, "train")}>
        <Flame />
        Train LoRA
      </Item>
      <Item disabled={!isDataDone} onClick={() => onOpenProject(project.id, "export")}>
        <PackageCheck />
        Test &amp; Export
      </Item>
      <Separator />
      <Item onClick={() => onEditProject(project)}>
        <Pencil />
        Edit Project Settings...
      </Item>
      <Item disabled={!isDataDone} onClick={() => onOpenExportArchive(project.id)}>
        <Download />
        Export Dataset Archive...
      </Item>
      {hasTrigger && (
        <Item onClick={handleCopyTrigger}>
          <Copy />
          Copy Trigger Word
        </Item>
      )}
      <Separator />
      <Item variant="destructive" onClick={() => onDeleteProject(project)}>
        <Trash2 />
        Delete Project...
      </Item>
    </>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Card
            size="sm"
            className="group relative transition focus-within:ring-2 focus-within:ring-primary hover:border-primary/50 hover:bg-accent/40"
          />
        }
      >
        <button
          type="button"
          aria-label={`Open project ${project.name}`}
          onClick={() => onOpenProject(project.id, "data")}
          className="absolute inset-0 z-0 cursor-pointer rounded-xl outline-none"
        />

        <CardHeader className="space-y-2 pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {project.modality === "video" ? (
                <Badge
                  variant="outline"
                  className="h-5 gap-1 border-violet-500/35 bg-violet-500/10 px-1.5 text-[10px] text-violet-700 dark:text-violet-300"
                >
                  <Film className="size-2.5" aria-hidden="true" />
                  Video LoRA
                </Badge>
              ) : (
                <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
                  <Image className="size-2.5" aria-hidden="true" />
                  Image LoRA
                </Badge>
              )}
              {statusBadge}
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Actions for ${project.name}`}
                    title="Project actions"
                    onClick={(e) => e.stopPropagation()}
                    className="relative z-10 -mr-1 shrink-0 text-muted-foreground opacity-70 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                  />
                }
              >
                <MoreHorizontal className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {renderMenuItems(DropdownMenuItem, DropdownMenuSeparator)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="space-y-0.5">
            <CardTitle className="min-w-0 truncate text-sm group-hover:text-primary">
              {project.name}
            </CardTitle>
            {project.description ? (
              <CardDescription className="line-clamp-1 text-xs">
                {project.description}
              </CardDescription>
            ) : (
              <CardDescription className="text-xs tabular-nums">
                {project.target_resolution}px target
              </CardDescription>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-3 pt-0">
          <div className="grid grid-cols-4 gap-1" aria-label="Project pipeline progress">
            {MINI_STAGE_LABELS.map((label, idx) => {
              const done = stageFlags[idx];
              return (
                <div key={label} className="space-y-1">
                  <div
                    className={cn(
                      "h-1 rounded-full",
                      done
                        ? "bg-emerald-500"
                        : idx === 2 && activeRunCount > 0
                          ? "animate-pulse bg-sky-500"
                          : "bg-muted",
                    )}
                  />
                  <div className="flex items-center gap-0.5 text-[9px] font-medium text-muted-foreground">
                    {done && (
                      <CheckCircle2
                        className="size-2.5 shrink-0 text-emerald-500"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{label}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
            <span>
              {project.item_count} {project.modality === "video" ? "clips" : "img"} ·{" "}
              {project.tagged_count} captioned · {runCount} runs
            </span>
            {hasTrigger ? (
              <Badge variant="secondary" className="h-4.5 max-w-28 truncate px-1.5 text-[10px]">
                {project.trigger_word}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="h-4.5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
              >
                No trigger
              </Badge>
            )}
          </div>

          {updatedLabel && (
            <div
              className="flex items-center justify-between gap-2 border-t border-border/50 pt-2 text-[10px] text-muted-foreground/80"
              title={project.updated_at}
            >
              <span className="tabular-nums">{project.target_resolution}px</span>
              <span>Updated {updatedLabel}</span>
            </div>
          )}
        </CardContent>
      </ContextMenuTrigger>

      <ContextMenuContent className="w-52">
        {renderMenuItems(ContextMenuItem, ContextMenuSeparator)}
      </ContextMenuContent>
    </ContextMenu>
  );
}
