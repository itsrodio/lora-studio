import { GITHUB_REPO_URL } from "./settings-helpers";

export type ReleaseCategoryKind = "features" | "ui" | "perf" | "fixes" | "other";

export interface ReleaseNoteEntry {
  scope: string | null;
  text: string;
}

export interface ReleaseNoteSection {
  title: string;
  kind: ReleaseCategoryKind;
  entries: ReleaseNoteEntry[];
}

export type ReleaseBadgeKind = "major" | "feature" | "fix";

export interface ParsedReleaseNotes {
  primarySections: ReleaseNoteSection[];
  secondarySections: ReleaseNoteSection[];
  totalEntries: number;
  secondaryCount: number;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

const SECTION_ORDER: Record<ReleaseCategoryKind, number> = {
  features: 0,
  ui: 1,
  perf: 2,
  fixes: 3,
  other: 4,
};

function normalizeTag(version: string): string {
  const cleaned = version.trim().replace(/^[vV]/, "");
  return `v${cleaned}`;
}

export function getReleaseTagUrl(version: string): string {
  return `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(normalizeTag(version))}`;
}

export function getReleaseCompareUrl(fromVersion: string, toVersion: string): string {
  const fromTag = encodeURIComponent(normalizeTag(fromVersion));
  const toTag = encodeURIComponent(normalizeTag(toVersion));
  return `${GITHUB_REPO_URL}/compare/${fromTag}...${toTag}`;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^[vV]/, "").split("-", 1)[0].split("+", 1)[0];
  const parts = cleaned.split(".");
  if (parts.length < 2) return null;
  const nums = parts.slice(0, 3).map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return {
    major: nums[0] ?? 0,
    minor: nums[1] ?? 0,
    patch: nums[2] ?? 0,
  };
}

export function isMultiVersionJump(currentVersion: string, targetVersion: string): boolean {
  const current = parseSemver(currentVersion);
  const target = parseSemver(targetVersion);
  if (!current || !target) return false;
  if (target.major > current.major) {
    return target.major - current.major > 1 || target.minor > 0;
  }
  if (target.major === current.major && target.minor - current.minor > 1) {
    return true;
  }
  return (
    target.major === current.major &&
    target.minor === current.minor &&
    target.patch - current.patch > 1
  );
}

export function getReleaseBadgeKind(
  currentVersion: string,
  targetVersion: string,
  parsed: ParsedReleaseNotes,
): ReleaseBadgeKind {
  const current = parseSemver(currentVersion);
  const target = parseSemver(targetVersion);
  if (current && target && target.major > current.major) {
    return "major";
  }
  if (
    parsed.primarySections.some((section) => section.kind === "features") ||
    (current && target && target.minor > current.minor)
  ) {
    return "feature";
  }
  return "fix";
}

function classifySection(title: string): ReleaseCategoryKind {
  const lower = title.toLowerCase();
  if (lower.includes("feature")) return "features";
  if (lower === "ui" || lower.includes("user interface")) return "ui";
  if (lower.includes("perf")) return "perf";
  if (lower.includes("bug fix") || lower === "fixes" || lower === "fix") return "fixes";
  return "other";
}

function stripLeadingDecorations(raw: string): string {
  // Keep ASCII letters/digits start to drop release-please emojis and variation selectors cleanly.
  let idx = 0;
  while (idx < raw.length) {
    const ch = raw[idx];
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) {
      break;
    }
    idx += 1;
  }
  const sliced = raw.slice(idx).trim();
  return sliced || raw.trim();
}

function stripTrailingParenthetical(line: string): string {
  let result = line.trim();
  while (result.endsWith(")")) {
    const openIdx = result.lastIndexOf("(");
    if (openIdx <= 0) break;
    const inner = result.slice(openIdx + 1, -1).trim();
    const looksLikeRef =
      /^#?\d+$/.test(inner) ||
      /^[0-9a-f]{7,40}$/i.test(inner) ||
      /^\[#\d+\]\([^)]+\)$/.test(inner) ||
      /^\[[0-9a-f]{7,40}\]\([^)]+\)$/i.test(inner);
    if (!looksLikeRef) break;
    result = result.slice(0, openIdx).trim();
  }
  return result;
}

function unwrapMarkdownLinks(text: string): string {
  let out = "";
  let pos = 0;
  while (pos < text.length) {
    const openBracket = text.indexOf("[", pos);
    if (openBracket === -1) {
      out += text.slice(pos);
      break;
    }
    const closeBracket = text.indexOf("](", openBracket + 1);
    if (closeBracket === -1) {
      out += text.slice(pos);
      break;
    }
    const closeParen = text.indexOf(")", closeBracket + 2);
    if (closeParen === -1) {
      out += text.slice(pos);
      break;
    }
    out += text.slice(pos, openBracket);
    out += text.slice(openBracket + 1, closeBracket);
    pos = closeParen + 1;
  }
  return out;
}

function cleanEntryLine(rawLine: string): ReleaseNoteEntry | null {
  let body = stripTrailingParenthetical(rawLine);
  let scope: string | null = null;

  if (body.startsWith("**")) {
    const endScope = body.indexOf(":**", 2);
    if (endScope !== -1 && endScope <= 34) {
      scope = body.slice(2, endScope).trim() || null;
      body = body.slice(endScope + 3).trim();
    }
  }

  body = unwrapMarkdownLinks(body).replaceAll("`", "").trim();
  body = stripTrailingParenthetical(body);
  if (!body) return null;

  const normalized = body[0].toUpperCase() + body.slice(1);
  return { scope, text: normalized };
}

export function parseReleaseNotes(markdown: string | undefined): ParsedReleaseNotes {
  if (!markdown || !markdown.trim()) {
    return { primarySections: [], secondarySections: [], totalEntries: 0, secondaryCount: 0 };
  }

  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const sections: ReleaseNoteSection[] = [];
  let currentSection: ReleaseNoteSection | null = null;

  const ensureFallbackSection = () => {
    if (!currentSection) {
      currentSection = { title: "Changes", kind: "other", entries: [] };
      sections.push(currentSection);
    }
    return currentSection;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Skip top-level release headers like `## [1.7.0](...) (2026-12-20)` or `# v1.7.0`.
    if (trimmed.startsWith("# ") || trimmed.startsWith("## ")) {
      continue;
    }

    if (trimmed.startsWith("### ")) {
      const title = stripLeadingDecorations(trimmed.slice(4));
      currentSection = { title, kind: classifySection(title), entries: [] };
      sections.push(currentSection);
      continue;
    }

    if (trimmed.startsWith("* ") || trimmed.startsWith("- ")) {
      const entry = cleanEntryLine(trimmed.slice(2));
      if (entry) {
        ensureFallbackSection().entries.push(entry);
      }
      continue;
    }

    // Keep short prose lines if no structured bullet list exists yet.
    const fallback = cleanEntryLine(trimmed);
    if (fallback && sections.length === 0) {
      ensureFallbackSection().entries.push(fallback);
    }
  }

  const nonEmpty = sections.filter((section) => section.entries.length > 0);
  const primarySections = nonEmpty
    .filter((section) => section.kind !== "other")
    .sort((a, b) => SECTION_ORDER[a.kind] - SECTION_ORDER[b.kind]);
  const secondarySections = nonEmpty.filter((section) => section.kind === "other");

  // If a release uses only unstructured notes without recognized categories, show them directly.
  if (primarySections.length === 0 && secondarySections.length > 0) {
    const totalEntries = secondarySections.reduce((sum, s) => sum + s.entries.length, 0);
    return {
      primarySections: secondarySections,
      secondarySections: [],
      totalEntries,
      secondaryCount: 0,
    };
  }

  const secondaryCount = secondarySections.reduce((sum, s) => sum + s.entries.length, 0);
  const totalEntries =
    primarySections.reduce((sum, s) => sum + s.entries.length, 0) + secondaryCount;

  return { primarySections, secondarySections, totalEntries, secondaryCount };
}
