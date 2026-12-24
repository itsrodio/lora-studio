import { Film, Image, Layers, type LucideIcon } from "lucide-react";
import type { ProjectModality } from "@/lib/api";

/**
 * Single source of truth for LoRA project modality accents.
 *
 * Current assignments:
 * - `image` (Image LoRA)  -> Cyan (`cyan-500` / `cyan-600` / `dark:cyan-400` / `dark:cyan-300`)
 * - `video` (Video LoRA)  -> Violet (`violet-500` / `violet-600` / `dark:violet-400` / `dark:violet-300`)
 *
 * Shared / global UI remains unified:
 * - Brand, primary actions, selection, navigation -> `--primary` (lime)
 * - Semantic statuses -> emerald (done/trained), sky (running/training),
 *   amber (warnings/attention), rose/destructive (errors/blurry/delete), orange (training flame)
 *
 * Reserved hues for future modalities (register here when added to `ProjectModality`):
 * - `llm`   -> Teal / Amber
 * - `audio` -> Pink
 *
 * NOTE: Keep all Tailwind utility strings as static literals so Tailwind v4 scans them cleanly.
 */
export interface ModalityTheme {
  id: ProjectModality;
  label: string;
  shortLabel: string;
  selectorDescription: string;
  itemUnitShort: string;
  itemUnitPlural: string;
  icon: LucideIcon;
  iconClass: string;
  textClass: string;
  badgeClass: string;
  solidBadgeClass: string;
  cardHoverClass: string;
  cardTitleHoverClass: string;
  selectorActiveClass: string;
  cardBorderClass: string;
  chipActiveClass: string;
  progressIndicatorClass: string;
  barFillClass: string;
}

export const MODALITY_THEMES: Record<ProjectModality, ModalityTheme> = {
  image: {
    id: "image",
    label: "Image LoRA",
    shortLabel: "Image",
    selectorDescription: "Photos for SDXL / Flux / SD3.5",
    itemUnitShort: "img",
    itemUnitPlural: "images",
    icon: Image,
    iconClass: "text-cyan-600 dark:text-cyan-400",
    textClass: "text-cyan-700 dark:text-cyan-300",
    badgeClass: "border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
    solidBadgeClass: "border-0 bg-cyan-600/85 text-white",
    cardHoverClass: "focus-within:ring-cyan-500/70 hover:border-cyan-500/50 hover:bg-accent/40",
    cardTitleHoverClass: "group-hover:text-cyan-600 dark:group-hover:text-cyan-400",
    selectorActiveClass: "border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500",
    cardBorderClass: "border-cyan-500/30",
    chipActiveClass: "border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
    progressIndicatorClass: "[&_[data-slot=progress-indicator]]:bg-cyan-500",
    barFillClass: "bg-cyan-500",
  },
  video: {
    id: "video",
    label: "Video LoRA",
    shortLabel: "Video",
    selectorDescription: "Video clips for Wan / LTX / Hunyuan",
    itemUnitShort: "clips",
    itemUnitPlural: "clips",
    icon: Film,
    iconClass: "text-violet-600 dark:text-violet-400",
    textClass: "text-violet-700 dark:text-violet-300",
    badgeClass: "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    solidBadgeClass: "border-0 bg-violet-600/85 text-white",
    cardHoverClass: "focus-within:ring-violet-500/70 hover:border-violet-500/50 hover:bg-accent/40",
    cardTitleHoverClass: "group-hover:text-violet-600 dark:group-hover:text-violet-400",
    selectorActiveClass: "border-violet-500 bg-violet-500/10 ring-1 ring-violet-500",
    cardBorderClass: "border-violet-500/30",
    chipActiveClass: "border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300",
    progressIndicatorClass: "[&_[data-slot=progress-indicator]]:bg-violet-500",
    barFillClass: "bg-violet-500",
  },
};

export const PROJECT_MODALITY_ORDER: readonly ProjectModality[] = ["image", "video"];

export function isKnownModality(value: string): value is ProjectModality {
  return Object.hasOwn(MODALITY_THEMES, value);
}

export interface ModalityFilterMeta {
  id: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  iconClass: string;
  chipActiveClass: string;
}

export function getModalityFilterMeta(modality: string): ModalityFilterMeta {
  if (isKnownModality(modality)) {
    const theme = MODALITY_THEMES[modality];
    return {
      id: theme.id,
      label: theme.label,
      shortLabel: theme.shortLabel,
      icon: theme.icon,
      iconClass: theme.iconClass,
      chipActiveClass: theme.chipActiveClass,
    };
  }
  const normalized = modality.trim();
  const shortLabel =
    normalized.length <= 4
      ? normalized.toUpperCase()
      : normalized.charAt(0).toUpperCase() + normalized.slice(1);
  return {
    id: normalized,
    label: `${shortLabel} LoRA`,
    shortLabel,
    icon: Layers,
    iconClass: "text-teal-600 dark:text-teal-400",
    chipActiveClass: "border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  };
}

export function getModalityTheme(modality?: ProjectModality | string | null): ModalityTheme {
  if (typeof modality === "string" && isKnownModality(modality)) {
    return MODALITY_THEMES[modality];
  }
  return MODALITY_THEMES.image;
}
