import type { TagFrequency } from "@/lib/api";

export const SEPARATOR_OPTIONS = [
  { value: ", ", label: "Comma (, )" },
  { value: ". ", label: "Period (. )" },
  { value: " ", label: "Space ( )" },
];

export function parseCustomPhrases(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function filterTags(tags: TagFrequency[], query: string): TagFrequency[] {
  const q = query.trim().toLowerCase();
  if (!q) return tags;
  return tags.filter((t) => t.tag.toLowerCase().includes(q));
}
