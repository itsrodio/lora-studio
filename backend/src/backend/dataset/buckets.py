from __future__ import annotations

from dataclasses import dataclass

from backend.dataset.schemas import CropBox


@dataclass(frozen=True)
class ResolutionBucket:
    label: str
    width: int
    height: int

    @property
    def aspect_ratio(self) -> float:
        return self.width / self.height


# Standard SDXL / Flux aspect-ratio buckets centered on 1024x1024 (~1.05 MP)
BASE_1024_BUCKETS: list[tuple[str, int, int]] = [
    ("1:1", 1024, 1024),
    ("4:5", 896, 1088),
    ("5:4", 1088, 896),
    ("3:4", 896, 1152),
    ("4:3", 1152, 896),
    ("2:3", 832, 1216),
    ("3:2", 1216, 832),
    ("9:16", 768, 1344),
    ("16:9", 1344, 768),
    ("21:9", 1536, 640),
]


def low_res_threshold(target_resolution: int) -> int:
    """Minimum recommended short-side pixel dimension for a given target resolution."""
    return max(384, min(768, int(round(target_resolution * 0.75))))


def bucket_low_res_threshold(bucket: ResolutionBucket, threshold: int) -> int:
    """Cap a short-side threshold at the bucket's own short side.

    Wide/tall buckets (e.g. 21:9 at 1536x640) have a native short side below the
    dataset-wide threshold; an image that already fills its bucket must not be
    reported as low resolution or queued for upscaling.
    """
    return min(threshold, bucket.width, bucket.height)


def get_buckets_for_resolution(target_resolution: int) -> list[ResolutionBucket]:
    scale = target_resolution / 1024.0
    seen: set[tuple[int, int]] = set()
    buckets: list[ResolutionBucket] = []

    for label, w, h in BASE_1024_BUCKETS:
        sw = max(256, int(round((w * scale) / 64.0)) * 64)
        sh = max(256, int(round((h * scale) / 64.0)) * 64)
        if (sw, sh) in seen:
            continue
        seen.add((sw, sh))
        buckets.append(ResolutionBucket(label=f"{label} ({sw}×{sh})", width=sw, height=sh))

    return buckets


def effective_dimensions(width: int, height: int, crop: CropBox | None) -> tuple[float, float]:
    if crop is None:
        return float(max(width, 1)), float(max(height, 1))
    return max(width * crop.width, 1.0), max(height * crop.height, 1.0)


def assign_bucket(
    width: int,
    height: int,
    target_resolution: int,
    crop: CropBox | None = None,
) -> tuple[ResolutionBucket, float]:
    """Assign an image to the closest aspect-ratio bucket and return (bucket, crop_loss_pct)."""
    eff_w, eff_h = effective_dimensions(width, height, crop)
    img_ar = eff_w / eff_h

    buckets = get_buckets_for_resolution(target_resolution)
    best_bucket = buckets[0]
    best_loss = 100.0

    for bucket in buckets:
        bucket_ar = bucket.aspect_ratio
        # When center-cropping an image of aspect img_ar to bucket_ar:
        # retained area fraction is min(img_ar / bucket_ar, bucket_ar / img_ar).
        retained = min(img_ar / bucket_ar, bucket_ar / img_ar)
        loss_pct = max(0.0, (1.0 - retained) * 100.0)
        if loss_pct < best_loss:
            best_loss = loss_pct
            best_bucket = bucket

    return best_bucket, round(best_loss, 1)
