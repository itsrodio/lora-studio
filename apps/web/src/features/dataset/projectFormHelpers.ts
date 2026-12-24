import type { ProjectModality } from "@/lib/api";

export const TRIGGER_WORD_MAX_LENGTH = 60;
export const TRIGGER_WORD_SOFT_MAX_WORDS = 3;

export interface ProjectFormPlaceholders {
  name: string;
  triggerWord: string;
  description: string;
}

const IMAGE_PLACEHOLDERS: ProjectFormPlaceholders = {
  name: "e.g. Portrait Style v1",
  triggerWord: "e.g. sks portrait, v1ntage_style",
  description: "Subject traits, lighting, curation rules, or dataset source...",
};

const VIDEO_PLACEHOLDERS: ProjectFormPlaceholders = {
  name: "e.g. Cinema Pan Motion v1",
  triggerWord: "e.g. cinpan motion, d0lly_zoom",
  description: "Camera movement, pacing, clip length, or motion intent...",
};

export function getProjectFormPlaceholders(modality: ProjectModality): ProjectFormPlaceholders {
  return modality === "video" ? VIDEO_PLACEHOLDERS : IMAGE_PLACEHOLDERS;
}

export interface TriggerWordValidation {
  error: string | null;
  warnings: string[];
}

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\r\n\t\u0000-\u001f\u007f]/;
const FORBIDDEN_DELIMITERS_RE = /[\\/:*?"<>|]/;
const BAD_COMMA_RE = /^\s*,|,\s*$|,\s*,/;
const UPPERCASE_RE = /[A-Z]/;
const SPECIAL_CHAR_RE = /[^a-zA-Z0-9_\-,\s]/;

export function validateTriggerWord(raw: string): TriggerWordValidation {
  if (CONTROL_CHARS_RE.test(raw)) {
    return {
      error: "Cannot contain line breaks, tabs, or control characters.",
      warnings: [],
    };
  }
  if (FORBIDDEN_DELIMITERS_RE.test(raw)) {
    return {
      error: 'Avoid path or delimiter characters (/ \\ : * ? " < > |).',
      warnings: [],
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: null, warnings: [] };
  }

  if (BAD_COMMA_RE.test(trimmed)) {
    return {
      error: "Remove leading, trailing, or repeated commas.",
      warnings: [],
    };
  }
  if (trimmed.length > TRIGGER_WORD_MAX_LENGTH) {
    return {
      error: `Keep under ${TRIGGER_WORD_MAX_LENGTH} characters (currently ${trimmed.length}).`,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  const words = trimmed.split(/[\s,]+/).filter(Boolean);
  if (words.length > TRIGGER_WORD_SOFT_MAX_WORDS) {
    warnings.push("Keep it short (1–3 words) so it doesn't compete with scene captions.");
  }

  const hasUppercase = UPPERCASE_RE.test(trimmed);
  const hasSpecial = SPECIAL_CHAR_RE.test(trimmed);
  if (hasUppercase && hasSpecial) {
    warnings.push(
      "Prefer lowercase letters, digits, underscores, or hyphens for cleaner tokenization.",
    );
  } else if (hasUppercase) {
    warnings.push("Lowercase tokens are recommended for cleaner tokenization.");
  } else if (hasSpecial) {
    warnings.push("Avoid special symbols — plain lowercase tokens tokenize more reliably.");
  }

  return { error: null, warnings };
}

const RARE_LETTERS = "jqvwxz";
const CONSONANT_POOL = "bcdfghklmnprstvwxz";

function randomInt(maxExclusive: number): number {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0]! % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function buildRareToken(): string {
  const length = 4 + randomInt(2); // 4 or 5 characters
  const chars: string[] = [
    RARE_LETTERS[randomInt(RARE_LETTERS.length)]!,
    RARE_LETTERS[randomInt(RARE_LETTERS.length)]!,
  ];
  while (chars.length < length) {
    chars.push(CONSONANT_POOL[randomInt(CONSONANT_POOL.length)]!);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}

export function generateRareTriggerWord(avoid?: string): string {
  const avoidNormalized = (avoid ?? "").trim().toLowerCase();
  let candidate = buildRareToken();
  for (let attempt = 0; attempt < 8 && candidate === avoidNormalized; attempt += 1) {
    candidate = buildRareToken();
  }
  return candidate;
}
