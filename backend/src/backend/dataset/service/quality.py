from __future__ import annotations

from collections import Counter
from pathlib import Path

from backend.dataset.analysis import analyze_image_file, extract_caption_terms, hamming_distance
from backend.dataset.buckets import assign_bucket, get_buckets_for_resolution
from backend.dataset.schemas import (
    AnalyzeDatasetResult,
    BucketDistributionResponse,
    BucketStat,
    DatasetItem,
    DuplicateGroup,
    DuplicateItemInfo,
    DuplicatesResponse,
    ItemBucketAssignment,
    TagFrequency,
    TagFrequencyMode,
)
from backend.dataset.service.common import DatasetNotFoundError
from backend.dataset.service.datasets import get_dataset
from backend.dataset.service.items import list_items
from backend.db import get_conn


def get_tag_frequencies(
    dataset_id: str,
    mode: TagFrequencyMode = "tags",
) -> list[TagFrequency]:
    items = [it for it in list_items(dataset_id) if it.status != "excluded"]
    total = len(items)
    if total == 0:
        return []

    counter: Counter[str] = Counter()
    canonical: dict[str, str] = {}
    for item in items:
        terms = item.tags if mode == "tags" else extract_caption_terms(item.caption, mode)
        for term in terms:
            key = term.lower()
            counter[key] += 1
            canonical.setdefault(key, term)

    return [
        TagFrequency(
            tag=canonical[key],
            count=count,
            percentage=round((count / total) * 100.0, 1),
        )
        for key, count in counter.most_common(250)
    ]


def _cluster_duplicate_indices(
    items: list[DatasetItem], threshold: int
) -> tuple[list[list[int]], set[tuple[int, int]]]:
    n = len(items)
    if n < 2:
        return [], set()
    parent = list(range(n))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(a: int, b: int) -> None:
        ra, rb = _find(a), _find(b)
        if ra != rb:
            parent[rb] = ra

    exact_pairs: set[tuple[int, int]] = set()
    for i in range(n):
        it_a = items[i]
        for j in range(i + 1, n):
            it_b = items[j]
            if it_a.sha256 and it_b.sha256 and it_a.sha256 == it_b.sha256:
                _union(i, j)
                exact_pairs.add((i, j))
            elif (
                it_a.dhash and it_b.dhash and hamming_distance(it_a.dhash, it_b.dhash) <= threshold
            ):
                _union(i, j)

    clusters: dict[int, list[int]] = {}
    for idx in range(n):
        clusters.setdefault(_find(idx), []).append(idx)
    return [members for members in clusters.values() if len(members) >= 2], exact_pairs


def analyze_dataset_items(dataset_id: str, force: bool = False) -> AnalyzeDatasetResult:
    """Backfill SHA-256, dHash, and Laplacian blur score without holding SQLite write locks."""
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    items = list_items(dataset_id)
    updates: list[tuple[int, int, float, int, str, str, float, str, str]] = []
    skipped = 0

    for item in items:
        if item.media_type == "video":
            skipped += 1
            continue
        if not force and item.dhash and item.sha256 and item.blur_score is not None:
            skipped += 1
            continue
        source = Path(item.source_path)
        if not source.is_file():
            skipped += 1
            continue
        try:
            width, height, sha256, dhash, blur_score = analyze_image_file(source)
            file_size = source.stat().st_size
        except Exception:
            skipped += 1
            continue
        aspect_ratio = width / max(height, 1)
        updates.append(
            (width, height, aspect_ratio, file_size, sha256, dhash, blur_score, dataset_id, item.id)
        )

    if updates:
        with get_conn(immediate=True) as conn:
            conn.executemany(
                """
                UPDATE dataset_items
                SET width = ?, height = ?, aspect_ratio = ?, file_size = ?,
                    sha256 = ?, dhash = ?, blur_score = ?
                WHERE dataset_id = ? AND id = ?
                """,
                updates,
            )

    return AnalyzeDatasetResult(analyzed_count=len(updates), skipped_count=skipped)


def find_duplicates(dataset_id: str, threshold: int = 8) -> DuplicatesResponse:
    """Cluster exact (SHA-256) and near-duplicate (dHash Hamming distance) images."""
    if get_dataset(dataset_id) is None:
        raise DatasetNotFoundError("Dataset not found")

    # Backfill missing hashes only if needed (I/O happens outside SQLite write lock)
    items = list_items(dataset_id)
    if any(not (it.dhash and it.sha256 and it.blur_score is not None) for it in items):
        analyze_dataset_items(dataset_id, force=False)
        items = list_items(dataset_id)

    if len(items) < 2:
        return DuplicatesResponse(
            threshold=threshold,
            total_groups=0,
            total_duplicate_items=0,
            groups=[],
        )

    cluster_list, exact_pairs = _cluster_duplicate_indices(items, threshold)

    groups: list[DuplicateGroup] = []
    total_dup_items = 0

    for g_idx, member_indices in enumerate(cluster_list, start=1):
        # Choose the best representative to keep: active > highest pixels > sharpest > largest file
        def _keep_rank(idx: int) -> tuple[int, int, float, int]:
            it = items[idx]
            return (
                1 if it.status != "excluded" else 0,
                it.width * it.height,
                it.blur_score or 0.0,
                it.file_size,
            )

        member_indices.sort(key=_keep_rank, reverse=True)
        keep_idx = member_indices[0]
        keep_item = items[keep_idx]

        all_exact = True
        group_items: list[DuplicateItemInfo] = []
        for idx in member_indices:
            it = items[idx]
            is_exact = (
                idx == keep_idx
                or (min(idx, keep_idx), max(idx, keep_idx)) in exact_pairs
                or (bool(it.sha256) and it.sha256 == keep_item.sha256)
            )
            if not is_exact:
                all_exact = False
            dist = (
                0
                if is_exact
                else (
                    hamming_distance(keep_item.dhash, it.dhash)
                    if keep_item.dhash and it.dhash
                    else 0
                )
            )
            group_items.append(
                DuplicateItemInfo(
                    item_id=it.id,
                    filename=it.filename,
                    width=it.width,
                    height=it.height,
                    blur_score=it.blur_score,
                    file_size=it.file_size,
                    status=it.status,
                    thumb_url=it.thumb_url,
                    distance=dist,
                    is_exact=is_exact,
                )
            )

        total_dup_items += len(group_items) - 1
        groups.append(
            DuplicateGroup(
                group_id=f"dup_{g_idx}",
                match_type="exact" if all_exact else "similar",
                recommended_keep_id=keep_item.id,
                items=group_items,
            )
        )

    groups.sort(key=lambda g: (0 if g.match_type == "exact" else 1, -len(g.items)))

    return DuplicatesResponse(
        threshold=threshold,
        total_groups=len(groups),
        total_duplicate_items=total_dup_items,
        groups=groups,
    )


def get_bucket_distribution(dataset_id: str) -> BucketDistributionResponse:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    items = [it for it in list_items(dataset_id) if it.status != "excluded"]
    buckets = get_buckets_for_resolution(ds.target_resolution)
    bucket_losses: dict[str, list[float]] = {b.label: [] for b in buckets}
    assignments: list[ItemBucketAssignment] = []
    high_loss = 0

    for item in items:
        bucket, loss = assign_bucket(item.width, item.height, ds.target_resolution, item.crop)
        bucket_losses.setdefault(bucket.label, []).append(loss)
        if loss >= 15.0:
            high_loss += 1
        assignments.append(
            ItemBucketAssignment(
                item_id=item.id,
                filename=item.filename,
                bucket_label=bucket.label,
                bucket_width=bucket.width,
                bucket_height=bucket.height,
                crop_loss_pct=loss,
            )
        )

    stats: list[BucketStat] = []
    for bucket in buckets:
        losses = bucket_losses.get(bucket.label, [])
        if not losses:
            continue
        stats.append(
            BucketStat(
                label=bucket.label,
                width=bucket.width,
                height=bucket.height,
                aspect_ratio=round(bucket.aspect_ratio, 3),
                count=len(losses),
                avg_crop_loss_pct=round(sum(losses) / len(losses), 1),
            )
        )
    stats.sort(key=lambda s: s.count, reverse=True)

    return BucketDistributionResponse(
        target_resolution=ds.target_resolution,
        total_items=len(items),
        high_crop_loss_count=high_loss,
        buckets=stats,
        assignments=assignments,
    )
