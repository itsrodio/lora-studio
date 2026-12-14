"""Fast local image quality, hashing, caption cleanup, and analytics helpers."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat

# Common VLM filler prefixes & quality buzzwords that degrade Flux / SDXL / Qwen LoRA training
DEFAULT_VLM_BLACKLIST: tuple[str, ...] = (
    "in this image,",
    "in this image",
    "in this photo,",
    "in this photo",
    "in this photograph,",
    "in this photograph",
    "this image shows",
    "this image depicts",
    "this image features",
    "this photo shows",
    "this photograph shows",
    "the image shows",
    "the image depicts",
    "the image features",
    "the photo shows",
    "the photograph shows",
    "a photograph of",
    "a photo of",
    "a digital illustration of",
    "an image of",
    "a picture of",
    "cinematic lighting",
    "masterpiece",
    "best quality",
    "ultra detailed",
    "highly detailed",
    "8k resolution",
    "8k",
    "4k",
    "photorealistic",
    "hyperrealistic",
    "award winning",
)

# Below this high-pass RMS^2 score on a normalized 256px grayscale frame, images are likely blurry
DEFAULT_BLUR_THRESHOLD = 18.0

_WORD_RE = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9'_-]*")
_STOPWORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "the",
        "and",
        "or",
        "of",
        "in",
        "on",
        "at",
        "to",
        "for",
        "with",
        "by",
        "from",
        "is",
        "are",
        "was",
        "were",
        "be",
        "been",
        "being",
        "as",
        "that",
        "this",
        "these",
        "those",
        "it",
        "its",
        "into",
        "over",
        "under",
        "near",
        "while",
        "has",
        "have",
        "had",
        "her",
        "his",
        "their",
        "they",
        "she",
        "he",
        "who",
        "which",
        "wearing",
        "looking",
    }
)

_FRAMING_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "close_up",
        (
            "close-up",
            "close up",
            "closeup",
            "extreme close",
            "macro",
            "headshot",
            "head shot",
            "face shot",
        ),
    ),
    (
        "full_body",
        (
            "full body",
            "full-body",
            "full length",
            "full-length",
            "head to toe",
            "head-to-toe",
            "standing full",
            "wide shot",
            "long shot",
            "feet visible",
            "shoes",
        ),
    ),
    (
        "upper_body",
        (
            "upper body",
            "upper-body",
            "medium shot",
            "mid shot",
            "waist up",
            "waist-up",
            "cowboy shot",
            "half body",
            "half-body",
            "three-quarter",
            "torso",
        ),
    ),
    (
        "portrait",
        (
            "portrait",
            "bust shot",
            "chest up",
            "chest-up",
            "shoulders up",
            "head and shoulders",
        ),
    ),
)

_CYRILLIC_MAP: dict[str, str] = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "g",
    "д": "d",
    "е": "e",
    "ё": "yo",
    "ж": "zh",
    "з": "z",
    "и": "i",
    "й": "y",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "kh",
    "ц": "ts",
    "ч": "ch",
    "ш": "sh",
    "щ": "shch",
    "ъ": "",
    "ы": "y",
    "ь": "",
    "э": "e",
    "ю": "yu",
    "я": "ya",
    "і": "i",
    "ї": "yi",
    "є": "ye",
    "ґ": "g",
}


def transliterate_text(text: str) -> str:
    """Transliterate Cyrillic characters to clean ASCII so archive/folder slugs stay readable."""
    out: list[str] = []
    for ch in text:
        low = ch.lower()
        if low in _CYRILLIC_MAP:
            mapped = _CYRILLIC_MAP[low]
            out.append(mapped.capitalize() if ch.isupper() and mapped else mapped)
        else:
            out.append(ch)
    return "".join(out)


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def compute_dhash(img: Image.Image, hash_size: int = 8) -> str:
    """Compute a 64-bit difference hash (dHash) as a 16-char lowercase hex string."""
    gray = img.convert("L").resize((hash_size + 1, hash_size), Image.Resampling.LANCZOS)
    get_flat = getattr(gray, "get_flattened_data", gray.getdata)
    pixels = list(get_flat())
    bits = 0
    for row in range(hash_size):
        row_offset = row * (hash_size + 1)
        for col in range(hash_size):
            bits = (bits << 1) | (
                1 if pixels[row_offset + col] > pixels[row_offset + col + 1] else 0
            )
    return f"{bits:0{(hash_size * hash_size) // 4}x}"


def hamming_distance(hex_a: str, hex_b: str) -> int:
    try:
        return (int(hex_a, 16) ^ int(hex_b, 16)).bit_count()
    except ValueError:
        return 64


def compute_blur_score(img: Image.Image) -> float:
    """Estimate sharpness via high-pass Gaussian difference energy (higher = sharper)."""
    work = img.convert("L")
    work.thumbnail((256, 256), Image.Resampling.LANCZOS)
    blurred = work.filter(ImageFilter.GaussianBlur(radius=1.0))
    diff = ImageChops.difference(work, blurred)
    rms = float(ImageStat.Stat(diff).rms[0])
    return round(rms * rms, 2)


def analyze_image_file(path: Path) -> tuple[int, int, str, str, float]:
    """Open image once and return (width, height, sha256, dhash, blur_score)."""
    sha = compute_sha256(path)
    with Image.open(path) as raw:
        img = ImageOps.exif_transpose(raw)
        w, h = int(img.width), int(img.height)
        dhash = compute_dhash(img)
        blur = compute_blur_score(img)
    return w, h, sha, dhash, blur


def _compile_phrase_pattern(phrase: str) -> re.Pattern[str]:
    escaped = re.escape(phrase)
    prefix_boundary = r"(?<![a-zA-Z0-9])" if phrase[0].isalnum() else ""
    suffix_boundary = r"(?![a-zA-Z0-9])" if phrase[-1].isalnum() else ""
    return re.compile(f"{prefix_boundary}{escaped}{suffix_boundary}", re.IGNORECASE)


_DEFAULT_VLM_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    _compile_phrase_pattern(p) for p in DEFAULT_VLM_BLACKLIST
)


def collapse_repeated_commas(text: str) -> str:
    """Collapse runs of two or more commas (with optional surrounding whitespace) into ', '."""
    if "," not in text:
        return text
    parts = text.split(",")
    out: list[str] = [parts[0]]
    i = 1
    n = len(parts)
    while i < n:
        if i < n - 1 and not parts[i].strip():
            j = i + 1
            while j < n - 1 and not parts[j].strip():
                j += 1
            out[-1] = out[-1].rstrip()
            out.append(", ")
            out.append(parts[j].lstrip())
            i = j + 1
        else:
            out.append(",")
            out.append(parts[i])
            i += 1
    return "".join(out)


def clean_caption_text(
    caption: str,
    phrases: list[str],
    *,
    deduplicate_tags: bool = False,
    normalize_whitespace: bool = True,
) -> str:
    """Strip blacklisted phrases/VLM filler and tidy punctuation/whitespace."""
    text = caption
    # Sort longest first so "in this image," matches before "in this image"
    cleaned_phrases = sorted(
        {p.strip() for p in phrases if p.strip()},
        key=len,
        reverse=True,
    )
    for phrase in cleaned_phrases:
        pattern = _compile_phrase_pattern(phrase)
        text = pattern.sub("", text)

    if normalize_whitespace:
        text = collapse_repeated_commas(text)
        text = re.sub(r"\s+\.", ".", text)
        text = re.sub(r"\s+,", ",", text)
        text = re.sub(r"\s{2,}", " ", text)
        text = text.strip(" ,;:-")

    if deduplicate_tags and "," in text:
        parts = [p.strip() for p in text.split(",") if p.strip()]
        seen: set[str] = set()
        deduped: list[str] = []
        for part in parts:
            key = part.lower()
            if key not in seen:
                seen.add(key)
                deduped.append(part)
        text = ", ".join(deduped)

    return text


def has_vlm_filler(caption: str) -> bool:
    if not caption.strip():
        return False
    return any(pattern.search(caption) is not None for pattern in _DEFAULT_VLM_PATTERNS)


def classify_shot_framing(caption: str) -> str:
    low = caption.lower()
    if not low.strip():
        return "unclassified"
    for label, keywords in _FRAMING_RULES:
        if any(kw in low for kw in keywords):
            return label
    return "unclassified"


def estimate_clip_tokens(caption: str) -> int:
    """Rough CLIP BPE token estimate (~1.25 tokens per whitespace-separated word + punctuation)."""
    trimmed = caption.strip()
    if not trimmed:
        return 0
    words = trimmed.split()
    punct = sum(trimmed.count(ch) for ch in (",", ".", ";", ":", "!", "?"))
    return max(len(words), int(round(len(words) * 1.2 + punct * 0.35)))


def extract_caption_terms(caption: str, mode: str) -> list[str]:
    """Extract unique per-caption terms for Tag Frequency analysis (tags, words, or bigrams)."""
    if not caption.strip():
        return []
    if mode == "tags":
        seen: set[str] = set()
        out: list[str] = []
        for part in caption.split(","):
            t = part.strip()
            k = t.lower()
            if t and k not in seen:
                seen.add(k)
                out.append(t)
        return out

    tokens = [
        tok.lower()
        for tok in _WORD_RE.findall(caption)
        if len(tok) > 2 and tok.lower() not in _STOPWORDS and not tok.isdigit()
    ]
    if mode == "words":
        return list(dict.fromkeys(tokens))

    if mode == "bigrams":
        # Extract meaningful adjacent 2-word phrases within each clause
        seen_bi: set[str] = set()
        bigrams: list[str] = []
        for clause in re.split(r"[,.;!?\n]+", caption):
            words = [w.lower() for w in _WORD_RE.findall(clause) if len(w) > 1 and not w.isdigit()]
            for a, b in zip(words, words[1:], strict=False):
                if a in _STOPWORDS or b in _STOPWORDS:
                    continue
                phrase = f"{a} {b}"
                if phrase not in seen_bi:
                    seen_bi.add(phrase)
                    bigrams.append(phrase)
        return bigrams

    return []
