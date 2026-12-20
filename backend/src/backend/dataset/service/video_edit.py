from __future__ import annotations

import re
import shutil
import tempfile
import threading
import time
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path

from backend.config import get_thumbs_dir, get_uploads_dir
from backend.dataset.buckets import assign_bucket
from backend.dataset.schemas import (
    DatasetCreate,
    DatasetItem,
    ExtractedKeyframeInfo,
    KeyframeCommitToDatasetRequest,
    KeyframeCommitToDatasetResponse,
    KeyframeExportFolderRequest,
    KeyframeExportFolderResponse,
    KeyframeExportZipRequest,
    KeyframeExtractPreviewRequest,
    KeyframePreviewResponse,
    VideoTrimApplyRequest,
)
from backend.dataset.service.common import DatasetNotFoundError, _now_iso
from backend.dataset.service.datasets import create_dataset, get_dataset
from backend.dataset.service.ingest import ingest_image_file
from backend.dataset.service.items import get_item
from backend.dataset.service.media import prepare_managed_edit_target
from backend.dataset.thumbnails import get_thumb_path
from backend.dataset.video_media import (
    generate_video_poster,
    generate_video_sprite,
    get_sprite_path,
    probe_video_file,
)
from backend.dataset.video_ops import extract_video_keyframes, trim_video_file
from backend.db import get_conn
from backend.path_safety import resolve_local_user_path, safe_subpath, validate_safe_segment

_KEYFRAME_SESSION_TTL_SEC = 30 * 60
_MAX_KEYFRAME_SESSIONS = 12
_KEYFRAME_DIR_NAME = "_keyframe_sessions"
_SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")


@dataclass
class _KeyframeEntry:
    index: int
    timestamp_sec: float
    width: int
    height: int
    path: Path


@dataclass
class _KeyframeSession:
    session_id: str
    dataset_id: str
    item_id: str
    filename: str
    caption: str
    session_dir: Path
    frames: list[_KeyframeEntry]
    created_at: float


_KEYFRAME_SESSIONS: dict[str, _KeyframeSession] = {}
_KEYFRAME_LOCK = threading.Lock()


def _sanitize_file_stem(name: str, fallback: str = "clip") -> str:
    stem = Path(name).stem
    cleaned = _SAFE_STEM_RE.sub("_", stem).strip("._-")
    return cleaned[:64] if cleaned else fallback


def _prune_keyframe_sessions_locked(now: float) -> list[Path]:
    to_remove: list[Path] = []
    expired_ids = [
        sid
        for sid, sess in _KEYFRAME_SESSIONS.items()
        if (now - sess.created_at) > _KEYFRAME_SESSION_TTL_SEC
    ]
    for sid in expired_ids:
        to_remove.append(_KEYFRAME_SESSIONS.pop(sid).session_dir)

    if len(_KEYFRAME_SESSIONS) > _MAX_KEYFRAME_SESSIONS:
        ordered = sorted(_KEYFRAME_SESSIONS.values(), key=lambda s: s.created_at)
        excess = len(_KEYFRAME_SESSIONS) - _MAX_KEYFRAME_SESSIONS
        for sess in ordered[:excess]:
            _KEYFRAME_SESSIONS.pop(sess.session_id, None)
            to_remove.append(sess.session_dir)
    return to_remove


def shutdown_keyframe_sessions() -> None:
    """Clear active keyframe preview sessions and remove their temporary directories."""
    with _KEYFRAME_LOCK:
        dirs = [sess.session_dir for sess in _KEYFRAME_SESSIONS.values()]
        _KEYFRAME_SESSIONS.clear()
    for session_dir in dirs:
        shutil.rmtree(session_dir, ignore_errors=True)
    root = get_thumbs_dir() / _KEYFRAME_DIR_NAME
    if root.exists():
        shutil.rmtree(root, ignore_errors=True)


def _get_keyframe_session(dataset_id: str, item_id: str, session_id: str) -> _KeyframeSession:
    safe_sid = validate_safe_segment(session_id, "session_id")
    now = time.monotonic()
    with _KEYFRAME_LOCK:
        stale_dirs = _prune_keyframe_sessions_locked(now)
        session = _KEYFRAME_SESSIONS.get(safe_sid)
    for stale_dir in stale_dirs:
        shutil.rmtree(stale_dir, ignore_errors=True)
    if session is None or session.dataset_id != dataset_id or session.item_id != item_id:
        raise LookupError("Keyframe preview session expired or not found")
    return session


def _select_session_frames(
    session: _KeyframeSession,
    selected_indices: list[int] | None,
) -> list[_KeyframeEntry]:
    if not selected_indices:
        return [f for f in session.frames if f.path.is_file()]
    wanted = set(selected_indices)
    chosen = [f for f in session.frames if f.index in wanted and f.path.is_file()]
    if not chosen:
        raise ValueError("No valid keyframes selected.")
    return chosen


def _commit_modified_video_item(
    dataset_id: str,
    item_id: str,
    new_source_path: Path,
    original_backup_path: Path | None,
) -> DatasetItem | None:
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    probe = probe_video_file(new_source_path)
    thumb_path = get_thumb_path(dataset_id, item_id)
    sprite_path = get_sprite_path(dataset_id, item_id)
    generate_video_poster(new_source_path, thumb_path, probe.duration_sec)
    generate_video_sprite(new_source_path, sprite_path, probe.duration_sec)

    file_size = new_source_path.stat().st_size if new_source_path.exists() else 0
    aspect_ratio = probe.width / max(probe.height, 1)
    bucket, _ = assign_bucket(probe.width, probe.height, ds.target_resolution, None)
    now = _now_iso()

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE dataset_items
            SET source_path = ?, original_path = ?, width = ?, height = ?, aspect_ratio = ?,
                bucket_label = ?, file_size = ?, sha256 = ?,
                duration_sec = ?, fps = ?, frame_count = ?,
                trim_start_sec = 0.0, trim_end_sec = ?
            WHERE dataset_id = ? AND id = ?
            """,
            (
                str(new_source_path.resolve()),
                str(original_backup_path.resolve()) if original_backup_path else None,
                probe.width,
                probe.height,
                aspect_ratio,
                bucket.label,
                file_size,
                probe.sha256,
                probe.duration_sec,
                probe.fps,
                probe.frame_count,
                probe.duration_sec,
                dataset_id,
                item_id,
            ),
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    return get_item(dataset_id, item_id)


def apply_video_trim(
    dataset_id: str,
    item_id: str,
    req: VideoTrimApplyRequest,
) -> DatasetItem | None:
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    existing = get_item(dataset_id, item_id)
    if existing is None:
        return None
    if existing.media_type != "video":
        raise ValueError("Video trim is only supported for video clips.")

    source = Path(existing.source_path)
    if not source.is_file():
        raise FileNotFoundError(f"Source video missing: {source}")

    dur = existing.duration_sec or 0.0
    if dur <= 0.0:
        raise ValueError("Video clip has no valid duration to trim.")

    start_sec = (
        req.trim_start_sec if req.trim_start_sec is not None else (existing.trim_start_sec or 0.0)
    )
    end_sec = (
        req.trim_end_sec
        if req.trim_end_sec is not None
        else (existing.trim_end_sec if existing.trim_end_sec is not None else dur)
    )
    if start_sec < 0.0:
        raise ValueError("Trim start must be non-negative.")
    if end_sec > dur + 0.05:
        raise ValueError(f"Trim end ({end_sec:.2f}s) exceeds clip duration ({dur:.2f}s).")
    end_sec = min(end_sec, dur)
    if end_sec - start_sec < 0.1:
        raise ValueError("Trim range must be at least 0.1s long.")

    target_path, backup_path = prepare_managed_edit_target(existing.dataset_id, existing)
    trim_video_file(source, target_path, start_sec, end_sec)
    return _commit_modified_video_item(existing.dataset_id, existing.id, target_path, backup_path)


def revert_video_original(dataset_id: str, item_id: str) -> DatasetItem | None:
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    existing = get_item(dataset_id, item_id)
    if existing is None:
        return None
    if existing.media_type != "video":
        raise ValueError("Video revert is only supported for video clips.")
    if not existing.original_path or not Path(existing.original_path).is_file():
        raise ValueError("No original video backup available to revert")

    orig = Path(existing.original_path).resolve()
    cur = Path(existing.source_path).resolve()
    uploads_root = get_uploads_dir().resolve()
    cleanup_after_commit: Path | None = None
    if orig.is_relative_to(uploads_root) and cur.is_relative_to(uploads_root) and cur != orig:
        tmp_restore = cur.with_name(f".{cur.stem}.{uuid.uuid4().hex[:8]}.tmp{cur.suffix}")
        try:
            shutil.copy2(orig, tmp_restore)
            tmp_restore.replace(cur)
        except Exception:
            tmp_restore.unlink(missing_ok=True)
            raise
        restored_path = cur
        cleanup_after_commit = orig
    else:
        restored_path = orig
        if cur.is_relative_to(uploads_root) and cur != orig:
            cleanup_after_commit = cur

    result = _commit_modified_video_item(existing.dataset_id, existing.id, restored_path, None)
    if cleanup_after_commit is not None:
        cleanup_after_commit.unlink(missing_ok=True)
    return result


def create_keyframe_preview(
    dataset_id: str,
    item_id: str,
    req: KeyframeExtractPreviewRequest,
) -> KeyframePreviewResponse:
    existing = get_item(dataset_id, item_id)
    if existing is None:
        raise LookupError("Dataset item not found")
    if existing.media_type != "video":
        raise ValueError("Keyframe extraction is only supported for video clips.")
    source = Path(existing.source_path)
    if not source.is_file():
        raise FileNotFoundError(f"Source video missing: {source}")

    dur = existing.duration_sec or 0.0
    if dur <= 0.0:
        raise ValueError("Video clip has no valid duration.")

    if req.use_trim_range:
        start_sec = max(0.0, existing.trim_start_sec or 0.0)
        end_sec = (
            min(dur, existing.trim_end_sec)
            if existing.trim_end_sec is not None and existing.trim_end_sec > start_sec
            else dur
        )
    else:
        start_sec = 0.0
        end_sec = dur

    session_id = uuid.uuid4().hex[:16]
    session_dir = safe_subpath(get_thumbs_dir(), _KEYFRAME_DIR_NAME, session_id)
    try:
        extracted = extract_video_keyframes(
            source,
            session_dir,
            count=req.count,
            strategy=req.strategy,
            start_sec=start_sec,
            end_sec=end_sec,
        )
    except Exception:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise

    entries = [
        _KeyframeEntry(index=idx, timestamp_sec=ts, width=w, height=h, path=png_path)
        for idx, (png_path, ts, w, h) in enumerate(extracted, start=1)
    ]
    session = _KeyframeSession(
        session_id=session_id,
        dataset_id=dataset_id,
        item_id=item_id,
        filename=existing.filename,
        caption=existing.caption,
        session_dir=session_dir,
        frames=entries,
        created_at=time.monotonic(),
    )

    with _KEYFRAME_LOCK:
        _KEYFRAME_SESSIONS[session_id] = session
        stale_dirs = _prune_keyframe_sessions_locked(session.created_at)
    for stale_dir in stale_dirs:
        shutil.rmtree(stale_dir, ignore_errors=True)

    return KeyframePreviewResponse(
        session_id=session_id,
        item_id=item_id,
        strategy=req.strategy,
        trim_start_sec=round(start_sec, 3),
        trim_end_sec=round(end_sec, 3),
        frames=[
            ExtractedKeyframeInfo(
                index=e.index,
                timestamp_sec=e.timestamp_sec,
                width=e.width,
                height=e.height,
                preview_url=(
                    f"/api/datasets/{dataset_id}/items/{item_id}/keyframes/preview/"
                    f"{session_id}/{e.index}"
                ),
            )
            for e in entries
        ],
    )


def resolve_keyframe_preview_file(
    dataset_id: str,
    item_id: str,
    session_id: str,
    frame_index: int,
) -> Path:
    session = _get_keyframe_session(dataset_id, item_id, session_id)
    for entry in session.frames:
        if entry.index == frame_index:
            if not entry.path.is_file():
                raise FileNotFoundError("Keyframe image missing")
            return entry.path
    raise LookupError("Keyframe index not found")


def _export_filename(clip_filename: str, entry: _KeyframeEntry) -> str:
    stem = _sanitize_file_stem(clip_filename)
    ms = int(round(entry.timestamp_sec * 1000))
    return f"{stem}_kf{entry.index:03d}_{ms}ms.png"


def commit_keyframes_to_dataset(
    dataset_id: str,
    item_id: str,
    req: KeyframeCommitToDatasetRequest,
) -> KeyframeCommitToDatasetResponse:
    session = _get_keyframe_session(dataset_id, item_id, req.session_id)
    chosen = _select_session_frames(session, req.selected_indices)

    if req.target_dataset_id:
        target_ds = get_dataset(req.target_dataset_id)
        if target_ds is None:
            raise DatasetNotFoundError("Target dataset not found")
        if target_ds.modality != "image":
            raise ValueError("Target project must be an Image LoRA project.")
    else:
        default_name = f"{Path(session.filename).stem} Keyframes"[:120]
        name = (req.new_dataset_name or "").strip() or default_name
        target_ds = create_dataset(
            DatasetCreate(
                name=name,
                trigger_word=req.trigger_word.strip(),
                target_resolution=req.target_resolution,
                modality="image",
            )
        )

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (target_ds.id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    dest_dir = safe_subpath(get_uploads_dir(), target_ds.id, f"keyframes_{session.session_id}")
    dest_dir.mkdir(parents=True, exist_ok=True)

    imported = 0
    skipped = 0
    copy_caption = req.copy_clip_caption and bool(session.caption.strip())
    for entry in chosen:
        dst_png = safe_subpath(dest_dir, _export_filename(session.filename, entry))
        if not dst_png.exists():
            shutil.copy2(entry.path, dst_png)
        if copy_caption:
            sidecar = dst_png.with_suffix(".txt")
            if not sidecar.exists():
                sidecar.write_text(session.caption.strip(), encoding="utf-8")
        item, err = ingest_image_file(
            target_ds.id, target_ds.target_resolution, dst_png, existing_paths
        )
        if err or item is None:
            skipped += 1
        else:
            imported += 1

    refreshed = get_dataset(target_ds.id) or target_ds
    return KeyframeCommitToDatasetResponse(
        dataset=refreshed,
        imported_count=imported,
        skipped_count=skipped,
    )


def export_keyframes_to_folder(
    dataset_id: str,
    item_id: str,
    req: KeyframeExportFolderRequest,
) -> KeyframeExportFolderResponse:
    session = _get_keyframe_session(dataset_id, item_id, req.session_id)
    chosen = _select_session_frames(session, req.selected_indices)
    dest_dir = resolve_local_user_path(req.destination_path)
    dest_dir.mkdir(parents=True, exist_ok=True)
    for entry in chosen:
        dst_png = safe_subpath(dest_dir, _export_filename(session.filename, entry))
        shutil.copy2(entry.path, dst_png)
    return KeyframeExportFolderResponse(output_path=str(dest_dir), exported_count=len(chosen))


def export_keyframes_to_zip(
    dataset_id: str,
    item_id: str,
    req: KeyframeExportZipRequest,
) -> tuple[Path, str]:
    session = _get_keyframe_session(dataset_id, item_id, req.session_id)
    chosen = _select_session_frames(session, req.selected_indices)

    raw_name = (req.filename or "").strip()
    if raw_name:
        safe_base = _sanitize_file_stem(raw_name, fallback="keyframes")
        download_name = f"{safe_base}.zip"
    else:
        download_name = f"{_sanitize_file_stem(session.filename)}_keyframes.zip"

    with tempfile.NamedTemporaryFile(prefix="lora_keyframes_", suffix=".zip", delete=False) as tmp:
        zip_path = Path(tmp.name)
    try:
        with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for entry in chosen:
                zf.write(entry.path, arcname=_export_filename(session.filename, entry))
    except Exception:
        zip_path.unlink(missing_ok=True)
        raise
    return zip_path, download_name
