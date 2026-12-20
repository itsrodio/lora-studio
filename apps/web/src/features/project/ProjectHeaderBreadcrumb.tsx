import { Check, ChevronDown, ChevronRight, Film, FolderKanban, Image } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DatasetSummary } from "@/lib/api";

interface ProjectHeaderBreadcrumbProps {
  activeProjectId: string;
  activeProject: DatasetSummary | null;
  projects: DatasetSummary[];
  onBackToProjects: () => void;
  onSelectProject: (projectId: string) => void;
}

export function ProjectHeaderBreadcrumb({
  activeProjectId,
  activeProject,
  projects,
  onBackToProjects,
  onSelectProject,
}: ProjectHeaderBreadcrumbProps) {
  const displayName = activeProject?.name ?? "Project";

  return (
    <nav
      aria-label="Project navigation"
      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
    >
      <button
        type="button"
        onClick={onBackToProjects}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <FolderKanban className="size-3.5 text-primary sm:hidden" aria-hidden="true" />
        <span className="hidden sm:inline">Projects</span>
      </button>

      <ChevronRight className="size-3.5 shrink-0 opacity-50" aria-hidden="true" />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="inline-flex min-w-0 max-w-36 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:max-w-48 xl:max-w-64"
              aria-label="Switch project"
              title={displayName}
            />
          }
        >
          {activeProject?.modality === "video" ? (
            <Film className="size-3.5 shrink-0 text-violet-500" aria-hidden="true" />
          ) : (
            <Image className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          )}
          <span className="truncate">{displayName}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-[11px]">Switch Project</DropdownMenuLabel>
            {projects.map((project) => {
              const active = project.id === activeProjectId;
              return (
                <DropdownMenuItem
                  key={project.id}
                  onClick={() => onSelectProject(project.id)}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    {project.modality === "video" ? (
                      <Film className="size-3 shrink-0 text-violet-500" aria-hidden="true" />
                    ) : (
                      <Image className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className={`min-w-0 truncate ${active ? "font-semibold" : ""}`}>
                      {project.name}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {project.item_count}
                    </span>
                    {active && <Check className="size-3.5 text-primary" />}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onBackToProjects} className="text-xs">
            <FolderKanban className="size-3.5 text-muted-foreground" />
            <span>All Projects</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
