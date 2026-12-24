import { cn } from "cn";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type { ActiveTaskInfo } from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import type { AppUpdaterState } from "@/lib/updater";
import {
  getReleaseBadgeKind,
  getReleaseCompareUrl,
  getReleaseTagUrl,
  isMultiVersionJump,
  parseReleaseNotes,
  type ReleaseCategoryKind,
  type ReleaseNoteSection,
} from "./release-notes";
import { formatReleaseDate, GITHUB_RELEASES_URL } from "./settings-helpers";

interface UpdateReleaseCardProps {
  updater: AppUpdaterState;
  activeTasks: ActiveTaskInfo[];
  onInstallClick: () => void;
  onRestartClick: () => void;
}

const CATEGORY_DOT_CLASS: Record<ReleaseCategoryKind, string> = {
  features: "bg-primary",
  ui: "bg-sky-400",
  perf: "bg-emerald-400",
  fixes: "bg-amber-400",
  other: "bg-muted-foreground/60",
};

function ReleaseSectionBlock({ section }: { section: ReleaseNoteSection }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/90">
        <span
          className={cn("size-1.5 shrink-0 rounded-full", CATEGORY_DOT_CLASS[section.kind])}
          aria-hidden="true"
        />
        <span>{section.title}</span>
      </div>
      <ul className="space-y-1.5 pl-3">
        {section.entries.map((entry, idx) => (
          <li
            key={`${section.title}-${entry.scope ?? "all"}-${idx}`}
            className="flex items-baseline gap-2 text-xs leading-relaxed text-muted-foreground"
          >
            {entry.scope && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] leading-none text-foreground/75">
                {entry.scope}
              </span>
            )}
            <span className="min-w-0 text-foreground/85">{entry.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function getFooterExpectation(updater: AppUpdaterState): string {
  if (updater.status === "ready-to-restart") {
    return `Update ready · Restart to apply v${updater.availableUpdate?.version ?? ""}`;
  }
  if (!updater.canInstall) {
    return updater.unsupportedReason ?? "Download manually from GitHub Releases";
  }
  if (updater.mode === "headless") {
    return "Restarts server after install";
  }
  if (updater.installAutoRestarts) {
    return "App will restart to install";
  }
  return "Restart required after download";
}

export function UpdateReleaseCard({
  updater,
  activeTasks,
  onInstallClick,
  onRestartClick,
}: UpdateReleaseCardProps) {
  const [showTechnical, setShowTechnical] = useState(false);
  const update = updater.availableUpdate;

  const parsed = useMemo(() => parseReleaseNotes(update?.body), [update?.body]);

  if (!update) return null;

  const badgeKind = getReleaseBadgeKind(update.currentVersion, update.version, parsed);
  const multiJump = isMultiVersionJump(update.currentVersion, update.version);
  const releaseHref = multiJump
    ? getReleaseCompareUrl(update.currentVersion, update.version)
    : (update.releaseUrl ?? getReleaseTagUrl(update.version));
  const releaseLinkLabel = multiJump ? "Compare" : "View on GitHub";
  const formattedDate = formatReleaseDate(update.date);
  const sizeLabel =
    update.downloadSizeBytes && update.downloadSizeBytes > 0
      ? `~${formatFileSize(update.downloadSizeBytes)}`
      : null;

  const badgeLabel =
    badgeKind === "major"
      ? "Major release"
      : badgeKind === "feature"
        ? "Feature release"
        : "Bug fix";

  const firstTask = activeTasks[0] ?? null;
  const activeTaskSummary =
    activeTasks.length === 1 && firstTask
      ? `Active task: ${firstTask.label}${firstTask.detail ? ` · ${firstTask.detail}` : ""}`
      : `${activeTasks.length} active tasks running`;

  const activeTaskNote =
    updater.status === "ready-to-restart"
      ? "Restarting now will stop active work to finish applying the update."
      : updater.installAutoRestarts
        ? "Installing will restart LoRA Studio and interrupt active work."
        : "Downloading is safe in the background; you'll choose when to restart.";

  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      {/* Zone 1: Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <Sparkles className="size-3.5 shrink-0 text-primary" />
          <span>
            v{update.currentVersion} → v{update.version}
          </span>
          <Badge
            variant={badgeKind === "fix" ? "secondary" : "outline"}
            className={cn(
              "h-4 px-1.5 text-[10px] font-medium",
              badgeKind !== "fix" && "border-primary/25 bg-primary/15 text-primary",
            )}
          >
            {badgeLabel}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {formattedDate && (
            <>
              <span>{formattedDate}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <a
            href={releaseHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
          >
            {releaseLinkLabel}
            <ExternalLink className="size-3" />
          </a>
        </div>
      </div>

      {/* Zone 2: Structured Changelog */}
      {update.releaseInfoLoading && !update.body?.trim() ? (
        <div className="space-y-2 border-y border-border/60 py-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ) : parsed.totalEntries > 0 ? (
        <div className="changelog-scroller max-h-[190px] space-y-3 border-y border-border/60 py-2.5 pr-1">
          {parsed.primarySections.map((section) => (
            <ReleaseSectionBlock key={section.title} section={section} />
          ))}

          {parsed.secondarySections.length > 0 && (
            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => setShowTechnical((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {showTechnical ? (
                  <ChevronDown className="size-3" />
                ) : (
                  <ChevronRight className="size-3" />
                )}
                <span>
                  {showTechnical
                    ? "Hide technical changes"
                    : `+ ${parsed.secondaryCount} technical ${parsed.secondaryCount === 1 ? "change" : "changes"}`}
                </span>
              </button>
              {showTechnical && (
                <div className="mt-2 space-y-3">
                  {parsed.secondarySections.map((section) => (
                    <ReleaseSectionBlock key={section.title} section={section} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 border-y border-border/60 py-2.5 text-xs text-muted-foreground">
          <span>Release notes unavailable.</span>
          <a
            href={releaseHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-foreground/85 transition-colors hover:text-foreground"
          >
            View on GitHub
            <ExternalLink className="size-3" />
          </a>
        </div>
      )}

      {/* Zone 3: Active Tasks Warning */}
      {activeTasks.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 space-y-0.5">
            <div className="truncate font-medium">{activeTaskSummary}</div>
            <div className="text-[11px] text-amber-700/90 dark:text-amber-300/90">
              {activeTaskNote}
            </div>
          </div>
        </div>
      )}

      {/* Zone 4: Progress & Action Footer */}
      {updater.status === "downloading" && updater.downloadProgress && (
        <div className="space-y-1">
          <Progress value={updater.downloadProgress.percent ?? 0} />
          <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
            <span>
              {formatFileSize(updater.downloadProgress.downloaded)}
              {updater.downloadProgress.total
                ? ` / ${formatFileSize(updater.downloadProgress.total)}`
                : ""}
            </span>
            {updater.downloadProgress.percent !== null && (
              <span>{updater.downloadProgress.percent}%</span>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-[11px] text-muted-foreground">
          {updater.status !== "ready-to-restart" && sizeLabel && (
            <>
              <span className="tabular-nums text-foreground/85">{sizeLabel}</span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
            </>
          )}
          <span>{getFooterExpectation(updater)}</span>
        </div>

        <div className="ml-auto flex shrink-0 justify-end gap-2">
          {updater.status === "ready-to-restart" ? (
            <Button type="button" size="sm" onClick={onRestartClick}>
              <RefreshCw className="size-3.5" />
              Restart to Apply
            </Button>
          ) : updater.canInstall ? (
            <Button
              type="button"
              size="sm"
              disabled={updater.status === "downloading"}
              onClick={onInstallClick}
            >
              {updater.status === "downloading" ? (
                <Spinner className="size-3.5" />
              ) : (
                <Download className="size-3.5" />
              )}
              {updater.status === "downloading" ? "Installing..." : "Download & Install"}
            </Button>
          ) : (
            <a
              href={releaseHref || GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              GitHub Releases
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
