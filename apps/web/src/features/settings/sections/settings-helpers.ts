import { Boxes, HardDrive, KeyRound, RefreshCw, Server, SlidersHorizontal } from "lucide-react";

export type SettingsScope = "general" | "huggingface" | "models" | "remote" | "updates" | "system";

export const AUTO_HIDE_REVEALED_MS = 10_000;
export const AUTO_HIDE_AFTER_COPY_MS = 4_000;
export const HF_TOKEN_PATTERN = /^hf_[A-Za-z0-9_-]{7,}$/;
export const GITHUB_REPO_URL = "https://github.com/lora-studio/lora-studio";
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;

export interface ScopeNavItem {
  id: SettingsScope;
  label: string;
  description: string;
  icon: typeof SlidersHorizontal;
}

export const SETTINGS_SCOPES: readonly ScopeNavItem[] = [
  {
    id: "general",
    label: "General",
    description: "Appearance, layout, and shortcuts",
    icon: SlidersHorizontal,
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description: "Hub authentication and model caching",
    icon: KeyRound,
  },
  {
    id: "models",
    label: "Models & Storage",
    description: "Managed HF cache, ComfyUI/WebUI paths, and local model index",
    icon: Boxes,
  },
  {
    id: "remote",
    label: "Remote GPU",
    description: "Connect to a remote LoRA Studio Headless GPU server",
    icon: Server,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Auto-updates and manual version checks",
    icon: RefreshCw,
  },
  {
    id: "system",
    label: "System & Data",
    description: "Storage paths, local engine, and about",
    icon: HardDrive,
  },
] as const;

export function validateTokenFormat(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/\s/.test(trimmed)) return "Token cannot contain spaces.";
  if (!trimmed.startsWith("hf_")) return 'Hugging Face tokens must start with "hf_".';
  if (trimmed.length < 10) return "Token is too short.";
  if (!HF_TOKEN_PATTERN.test(trimmed)) return "Token contains invalid characters.";
  return null;
}

export function formatMaskedSavedToken(preview: string | null | undefined): string {
  const trimmed = preview?.trim();
  if (!trimmed) {
    return "hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  }
  if (trimmed.includes("…") || trimmed.includes("...")) {
    return trimmed.replace(/…|\.{3}/, "xxxxxxxxxxxxxxxxxxxxxxxx");
  }
  return trimmed;
}

export function formatLastChecked(iso: string | null): string {
  if (!iso) return "Never checked";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never checked";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatReleaseDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}
