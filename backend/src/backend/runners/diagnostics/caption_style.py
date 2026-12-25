"""Heuristic caption-style classification (Danbooru tags vs VLM prose) for training preflight."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Literal

from backend.runners.schemas import BaseModelOption, TrainingPreflightCheck

CaptionStyle = Literal["tags", "prose", "unknown"]

_FLEXIBLE_BASE_MODELS = frozenset({"sdxl", "custom"})
_TOKEN_RE = re.compile(r"[A-Za-z0-9_'-]+")
_SENTENCE_PUNCT_RE = re.compile(r"[A-Za-z][.!?](?:\s|$)")

_PROSE_FUNCTION_WORDS = frozenset(
    {
        "a",
        "an",
        "the",
        "is",
        "are",
        "was",
        "were",
        "has",
        "have",
        "had",
        "she",
        "he",
        "they",
        "it",
        "her",
        "his",
        "their",
        "its",
        "this",
        "that",
        "these",
        "those",
        "who",
        "which",
        "while",
        "where",
        "when",
        "into",
        "onto",
        "across",
        "through",
        "between",
        "during",
        "around",
        "beside",
        "toward",
        "towards",
    }
)

_BOORU_MARKERS = frozenset(
    {
        "1girl",
        "1boy",
        "2girls",
        "2boys",
        "solo",
        "looking at viewer",
        "simple background",
        "white background",
        "upper body",
        "full body",
        "cowboy shot",
        "masterpiece",
        "best quality",
        "highres",
        "absurdres",
        "score 9",
        "score 8 up",
        "score 7 up",
        "source anime",
        "rating safe",
    }
)


def _strip_trigger_word(caption: str, trigger_word: str) -> str:
    text = caption.strip()
    tw = trigger_word.strip()
    if not tw or not text:
        return text

    text_low = text.lower()
    tw_low = tw.lower()
    if text_low.startswith(tw_low):
        rest = text[len(tw) :]
        if not rest:
            return ""
        if rest[0] == ",":
            text = rest[1:].lstrip()
        elif rest[0].isspace():
            text = rest.lstrip()

    if text:
        text_low = text.lower()
        suffix = f", {tw_low}"
        if text_low.endswith(suffix):
            text = text[: -len(suffix)].rstrip()
        else:
            comma_idx = text_low.rfind(",")
            if comma_idx != -1 and text_low[comma_idx + 1 :].strip() == tw_low:
                text = text[:comma_idx].rstrip()

    return text


def _has_booru_underscore(token: str) -> bool:
    idx = token.find("_")
    while idx != -1:
        if 0 < idx < len(token) - 1 and token[idx - 1].isalnum() and token[idx + 1].isalnum():
            return True
        idx = token.find("_", idx + 1)
    return False


def classify_caption_style(caption: str, trigger_word: str = "") -> CaptionStyle:
    """Classify a single caption as Danbooru comma tags, natural-language prose, or unknown."""
    text = _strip_trigger_word(caption, trigger_word)
    if not text:
        return "unknown"

    segments = [seg.strip() for seg in text.split(",") if seg.strip()]
    if not segments:
        return "unknown"

    seg_word_counts: list[int] = []
    tokens: list[str] = []
    booru_marker_hits = 0

    for seg in segments:
        seg_tokens = _TOKEN_RE.findall(seg)
        if not seg_tokens:
            continue
        seg_word_counts.append(len(seg_tokens))
        tokens.extend(seg_tokens)
        norm_seg = seg.lower().replace("_", " ")
        if norm_seg in _BOORU_MARKERS:
            booru_marker_hits += 1

    total_words = len(tokens)
    if total_words == 0 or not seg_word_counts:
        return "unknown"

    num_segments = len(seg_word_counts)
    avg_words_per_seg = total_words / num_segments
    max_words_in_seg = max(seg_word_counts)
    has_sentence_punct = _SENTENCE_PUNCT_RE.search(text) is not None

    prose_word_count = sum(1 for tok in tokens if tok.lower() in _PROSE_FUNCTION_WORDS)
    prose_ratio = prose_word_count / total_words
    booru_underscore_count = sum(1 for tok in tokens if _has_booru_underscore(tok))

    if total_words < 5 and not (
        num_segments >= 4 and (booru_marker_hits >= 1 or booru_underscore_count >= 2)
    ):
        return "unknown"

    if not has_sentence_punct and max_words_in_seg <= 5 and prose_ratio <= 0.08:
        if num_segments >= 4 and avg_words_per_seg <= 2.6:
            return "tags"
        if (
            num_segments >= 3
            and avg_words_per_seg <= 2.8
            and (booru_marker_hits >= 1 or booru_underscore_count >= 2)
        ):
            return "tags"

    if total_words >= 7 and (
        (has_sentence_punct and (num_segments <= 3 or avg_words_per_seg >= 4.0))
        or (num_segments <= 2 and total_words >= 8 and prose_word_count >= 1)
        or (avg_words_per_seg >= 4.8 and prose_word_count >= 1)
        or (avg_words_per_seg >= 3.8 and prose_word_count >= 2)
    ):
        return "prose"

    return "unknown"


def build_caption_style_check(
    captions: Sequence[str],
    model_meta: BaseModelOption,
    *,
    trigger_word: str = "",
) -> TrainingPreflightCheck | None:
    """Return a non-blocking warning when dataset caption style mismatches the target model."""
    if not captions or model_meta.id in _FLEXIBLE_BASE_MODELS:
        return None

    tags_count = 0
    prose_count = 0
    for caption in captions:
        style = classify_caption_style(caption, trigger_word=trigger_word)
        if style == "tags":
            tags_count += 1
        elif style == "prose":
            prose_count += 1

    classified = tags_count + prose_count
    if classified == 0 or (classified / len(captions)) < 0.5:
        return None

    if model_meta.recommended_captioner == "wd14" and (prose_count / classified) >= 0.7:
        return TrainingPreflightCheck(
            id="caption_style",
            status="warning",
            title=f"Natural-language captions detected for {model_meta.name}",
            detail=(
                f"{prose_count} of {classified} analyzed captions look like VLM prose, "
                f"whereas {model_meta.name} typically trains best with WD14 Danbooru "
                "comma-separated tags. Re-caption with WD14 Tagger in Prepare if you want "
                "tag-based prompting."
            ),
            action="open_dataset",
            action_label="Open Prepare",
        )

    if model_meta.recommended_captioner == "vlm" and (tags_count / classified) >= 0.7:
        captioner_label = (
            "VLM Video Captioning (Qwen2.5-VL)"
            if model_meta.modality == "video"
            else "a VLM captioner (Qwen2.5-VL / JoyCaption)"
        )
        return TrainingPreflightCheck(
            id="caption_style",
            status="warning",
            title=f"Tag-style captions detected for {model_meta.name}",
            detail=(
                f"{tags_count} of {classified} analyzed captions look like comma-separated "
                f"Danbooru tags, whereas {model_meta.name} trains best with natural-language "
                f"captions. Re-caption with {captioner_label} in Prepare for stronger prompt "
                "adherence."
            ),
            action="open_dataset",
            action_label="Open Prepare",
        )

    return None
