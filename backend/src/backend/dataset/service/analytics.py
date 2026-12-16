from __future__ import annotations

import statistics
from collections import Counter

from backend.dataset.analysis import (
    DEFAULT_BLUR_THRESHOLD,
    classify_shot_framing,
    estimate_clip_tokens,
    has_vlm_filler,
)
from backend.dataset.buckets import low_res_threshold
from backend.dataset.schemas import (
    CaptionHealthStats,
    DatasetAnalyticsResponse,
    FramingStat,
    HealthWarning,
    OrientationStat,
    ResolutionHealthStats,
)
from backend.dataset.service.common import DatasetNotFoundError
from backend.dataset.service.datasets import get_dataset
from backend.dataset.service.items import list_items
from backend.dataset.service.quality import _cluster_duplicate_indices


def _build_health_warnings(
    *,
    total_active: int,
    uncaptioned: int,
    trigger_word: str,
    missing_trigger: int,
    filler_count: int,
    min_res: int,
    low_res_ids: list[str],
    blurry_ids: list[str],
    dup_groups_count: int,
    dup_items_count: int,
    high_loss_count: int,
    orientations: list[OrientationStat],
    framing_counts: Counter[str],
) -> list[HealthWarning]:
    warnings: list[HealthWarning] = []
    trigger_low = trigger_word.strip().lower()
    if uncaptioned > 0:
        warnings.append(
            HealthWarning(
                code="uncaptioned",
                severity="error" if uncaptioned == total_active else "warning",
                title=f"{uncaptioned} image(s) missing captions",
                detail="Run VLM Auto-Tag or add captions manually before training.",
                count=uncaptioned,
            )
        )
    if trigger_low and missing_trigger > 0:
        warnings.append(
            HealthWarning(
                code="missing_trigger",
                severity="warning",
                title=f'{missing_trigger} caption(s) missing trigger word "{trigger_word}"',
                detail=(
                    "Use Batch Edit → Prepend Trigger Word so every training sample "
                    "activates the concept."
                ),
                count=missing_trigger,
            )
        )
    if filler_count > 0:
        warnings.append(
            HealthWarning(
                code="vlm_filler",
                severity="warning",
                title=f"{filler_count} caption(s) contain VLM filler phrases",
                detail=(
                    'Phrases like "In this image..." or "cinematic lighting" hurt '
                    "Flux/SDXL generalization. Run Blacklist Cleanup."
                ),
                count=filler_count,
            )
        )
    if low_res_ids:
        warnings.append(
            HealthWarning(
                code="low_res",
                severity="warning",
                title=f"{len(low_res_ids)} image(s) below {min_res}px short side",
                detail=(
                    "Upscale small images or exclude them to avoid blurry textures in your LoRA."
                ),
                count=len(low_res_ids),
            )
        )
    if blurry_ids:
        warnings.append(
            HealthWarning(
                code="blurry",
                severity="warning",
                title=f"{len(blurry_ids)} potentially blurry / soft image(s)",
                detail=(
                    "Inspect low-sharpness shots (especially video frames) and "
                    "exclude out-of-focus ones."
                ),
                count=len(blurry_ids),
            )
        )
    if dup_groups_count > 0:
        warnings.append(
            HealthWarning(
                code="duplicates",
                severity="warning",
                title=(
                    f"{dup_groups_count} duplicate / near-duplicate group(s) "
                    f"({dup_items_count} extra)"
                ),
                detail=(
                    "Repeated frames cause overfitting. Open Duplicate Cleaner to "
                    "keep only the sharpest copy."
                ),
                count=dup_items_count,
            )
        )
    if high_loss_count > 0:
        warnings.append(
            HealthWarning(
                code="high_crop_loss",
                severity="info",
                title=f"{high_loss_count} image(s) with ≥15% bucket crop loss",
                detail=(
                    "Use Smart Auto-Crop or manual Crop frames so heads/subjects aren't cut off."
                ),
                count=high_loss_count,
            )
        )
    if total_active >= 8:
        max_orient = max(orientations, key=lambda o: o.percentage)
        if max_orient.percentage >= 85.0:
            warnings.append(
                HealthWarning(
                    code="orientation_skew",
                    severity="info",
                    title=f"{max_orient.percentage}% of images are {max_orient.label}",
                    detail=(
                        "Consider mixing portrait, square, and landscape shots for "
                        "flexible framing."
                    ),
                    count=max_orient.count,
                )
            )
        classified_framing = total_active - framing_counts["unclassified"]
        if classified_framing >= 6 and framing_counts["full_body"] == 0:
            warnings.append(
                HealthWarning(
                    code="no_full_body",
                    severity="info",
                    title="No full-body shots detected in captions",
                    detail=(
                        "Datasets with only close-ups/portraits often struggle to "
                        "generate full-body poses."
                    ),
                    count=0,
                )
            )
    return warnings


def get_dataset_analytics(dataset_id: str) -> DatasetAnalyticsResponse:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    all_items = list_items(dataset_id)
    active = [it for it in all_items if it.status != "excluded"]
    excluded_count = len(all_items) - len(active)
    total_active = len(active)
    min_res = low_res_threshold(ds.target_resolution)

    orient_counts: Counter[str] = Counter()
    framing_counts: Counter[str] = Counter()
    short_sides: list[int] = []
    low_res_ids: list[str] = []
    blurry_ids: list[str] = []
    high_loss_count = 0

    captioned = 0
    missing_trigger = 0
    filler_count = 0
    over_clip_limit = 0
    word_counts: list[int] = []
    token_counts: list[int] = []
    trigger_low = ds.trigger_word.strip().lower()

    for it in active:
        eff_ar = it.effective_width / max(it.effective_height, 1)
        if 0.92 <= eff_ar <= 1.08:
            orient_counts["square"] += 1
        elif eff_ar < 0.92:
            orient_counts["portrait"] += 1
        else:
            orient_counts["landscape"] += 1

        short_side = min(it.effective_width, it.effective_height)
        short_sides.append(short_side)
        if it.is_low_res:
            low_res_ids.append(it.id)
        if it.is_blurry:
            blurry_ids.append(it.id)
        if it.crop_loss_pct >= 15.0:
            high_loss_count += 1

        cap = it.caption.strip()
        if cap:
            captioned += 1
            words = len(cap.split())
            tokens = estimate_clip_tokens(cap)
            word_counts.append(words)
            token_counts.append(tokens)
            if tokens > 75:
                over_clip_limit += 1
            if has_vlm_filler(cap):
                filler_count += 1
            framing_counts[classify_shot_framing(cap)] += 1
        else:
            framing_counts["unclassified"] += 1

        if trigger_low and trigger_low not in cap.lower():
            missing_trigger += 1

    # Count duplicates only among already-hashed items (fast, no forced re-read)
    hashed_active = [it for it in active if it.dhash or it.sha256]
    dup_clusters, _ = _cluster_duplicate_indices(hashed_active, threshold=8)
    dup_groups_count = len(dup_clusters)
    dup_items_count = sum(len(cluster) - 1 for cluster in dup_clusters)

    def _pct(val: int) -> float:
        return round((val / total_active) * 100.0, 1) if total_active > 0 else 0.0

    orientations = [
        OrientationStat(
            label="portrait",
            count=orient_counts["portrait"],
            percentage=_pct(orient_counts["portrait"]),
        ),
        OrientationStat(
            label="square", count=orient_counts["square"], percentage=_pct(orient_counts["square"])
        ),
        OrientationStat(
            label="landscape",
            count=orient_counts["landscape"],
            percentage=_pct(orient_counts["landscape"]),
        ),
    ]
    framings = [
        FramingStat(
            label="close_up",
            count=framing_counts["close_up"],
            percentage=_pct(framing_counts["close_up"]),
        ),
        FramingStat(
            label="portrait",
            count=framing_counts["portrait"],
            percentage=_pct(framing_counts["portrait"]),
        ),
        FramingStat(
            label="upper_body",
            count=framing_counts["upper_body"],
            percentage=_pct(framing_counts["upper_body"]),
        ),
        FramingStat(
            label="full_body",
            count=framing_counts["full_body"],
            percentage=_pct(framing_counts["full_body"]),
        ),
        FramingStat(
            label="unclassified",
            count=framing_counts["unclassified"],
            percentage=_pct(framing_counts["unclassified"]),
        ),
    ]

    uncaptioned = total_active - captioned
    caption_stats = CaptionHealthStats(
        captioned_count=captioned,
        uncaptioned_count=uncaptioned,
        missing_trigger_count=missing_trigger,
        filler_phrase_count=filler_count,
        over_clip_limit_count=over_clip_limit,
        avg_words=round(sum(word_counts) / len(word_counts), 1) if word_counts else 0.0,
        min_words=min(word_counts) if word_counts else 0,
        max_words=max(word_counts) if word_counts else 0,
        avg_clip_tokens=round(sum(token_counts) / len(token_counts), 1) if token_counts else 0.0,
    )

    res_stats = ResolutionHealthStats(
        target_resolution=ds.target_resolution,
        low_res_threshold=min_res,
        low_res_count=len(low_res_ids),
        min_short_side=min(short_sides) if short_sides else 0,
        median_short_side=int(round(statistics.median(short_sides))) if short_sides else 0,
        max_short_side=max(short_sides) if short_sides else 0,
        low_res_item_ids=low_res_ids,
    )

    warnings = _build_health_warnings(
        total_active=total_active,
        uncaptioned=uncaptioned,
        trigger_word=ds.trigger_word,
        missing_trigger=missing_trigger,
        filler_count=filler_count,
        min_res=min_res,
        low_res_ids=low_res_ids,
        blurry_ids=blurry_ids,
        dup_groups_count=dup_groups_count,
        dup_items_count=dup_items_count,
        high_loss_count=high_loss_count,
        orientations=orientations,
        framing_counts=framing_counts,
    )

    return DatasetAnalyticsResponse(
        dataset_id=dataset_id,
        total_items=len(all_items),
        active_items=total_active,
        excluded_items=excluded_count,
        blur_threshold=DEFAULT_BLUR_THRESHOLD,
        blurry_count=len(blurry_ids),
        blurry_item_ids=blurry_ids,
        high_crop_loss_count=high_loss_count,
        duplicate_groups_count=dup_groups_count,
        duplicate_items_count=dup_items_count,
        orientations=orientations,
        framings=framings,
        captions=caption_stats,
        resolution=res_stats,
        warnings=warnings,
    )
