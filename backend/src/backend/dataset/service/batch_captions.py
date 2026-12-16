from __future__ import annotations

import json
import re

import regex

from backend.dataset.analysis import (
    DEFAULT_VLM_BLACKLIST,
    clean_caption_text,
    collapse_repeated_commas,
)
from backend.dataset.schemas import (
    BatchCleanRequest,
    BatchPreviewSample,
    BatchReplaceRequest,
    BatchResult,
    DatasetItem,
)
from backend.dataset.service.common import (
    _BATCH_UNDO_LOCK,
    _BATCH_UNDO_STORE,
    _MAX_USER_REGEX_LENGTH,
    _CaptionUndoEntry,
    _CaptionUndoSnapshot,
    _now_iso,
    parse_tags_from_caption,
)
from backend.dataset.service.items import list_items
from backend.db import get_conn


def _apply_caption_changes(
    dataset_id: str,
    changes: list[tuple[DatasetItem, str]],
    *,
    dry_run: bool,
    undo_label: str,
) -> BatchResult:
    preview = [
        BatchPreviewSample(
            item_id=item.id,
            filename=item.filename,
            before=item.caption,
            after=new_caption,
        )
        for item, new_caption in changes[:6]
    ]

    if dry_run:
        with _BATCH_UNDO_LOCK:
            can_undo = dataset_id in _BATCH_UNDO_STORE
        return BatchResult(
            updated_count=0,
            matched_count=len(changes),
            can_undo=can_undo,
            preview_samples=preview,
        )

    undo_entries: list[_CaptionUndoEntry] = []
    with get_conn(immediate=True) as conn:
        for item, new_caption in changes:
            undo_entries.append(
                _CaptionUndoEntry(
                    item_id=item.id,
                    caption=item.caption,
                    tags_json=json.dumps(item.tags),
                    status=item.status,
                )
            )
            tags = parse_tags_from_caption(new_caption)
            status = (
                item.status
                if item.status == "excluded"
                else ("tagged" if new_caption.strip() else "ready")
            )
            conn.execute(
                """
                UPDATE dataset_items
                SET caption = ?, tags_json = ?, status = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (new_caption, json.dumps(tags), status, dataset_id, item.id),
            )

        if changes:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
            with _BATCH_UNDO_LOCK:
                _BATCH_UNDO_STORE[dataset_id] = _CaptionUndoSnapshot(
                    label=undo_label,
                    entries=undo_entries,
                )

    with _BATCH_UNDO_LOCK:
        can_undo = dataset_id in _BATCH_UNDO_STORE

    return BatchResult(
        updated_count=len(changes),
        matched_count=len(changes),
        can_undo=can_undo,
        preview_samples=preview,
    )


def batch_find_replace(dataset_id: str, req: BatchReplaceRequest) -> BatchResult:
    from backend.dataset import service as _service_pkg

    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    flags = 0 if req.case_sensitive else re.IGNORECASE
    literal_pattern: re.Pattern[str] | None = None
    user_regex: regex.Pattern[str] | None = None
    if req.use_regex:
        if len(req.find) > _MAX_USER_REGEX_LENGTH:
            raise ValueError(
                f"Regular expression exceeds maximum allowed length ({_MAX_USER_REGEX_LENGTH})."
            )
        regex_flags = 0 if req.case_sensitive else regex.IGNORECASE
        try:
            user_regex = regex.compile(req.find, regex_flags)
        except regex.error as exc:
            raise ValueError(f"Invalid regular expression: {exc}") from exc
    else:
        literal_pattern = re.compile(re.escape(req.find), flags)

    regex_timeout = _service_pkg._USER_REGEX_TIMEOUT_SECONDS
    changes: list[tuple[DatasetItem, str]] = []
    for item in items:
        try:
            if user_regex is not None:
                new_caption, match_count = user_regex.subn(
                    req.replace,
                    item.caption,
                    timeout=regex_timeout,
                )
            else:
                assert literal_pattern is not None
                new_caption, match_count = literal_pattern.subn(req.replace, item.caption)
        except TimeoutError as exc:
            raise ValueError(
                "Regular expression timed out while matching captions (pattern too complex)."
            ) from exc
        except (re.error, regex.error) as exc:
            raise ValueError(f"Invalid replacement template: {exc}") from exc
        if match_count == 0:
            continue
        new_caption = collapse_repeated_commas(new_caption)
        new_caption = re.sub(r"\s{2,}", " ", new_caption).strip(" ,")
        if new_caption != item.caption:
            changes.append((item, new_caption))

    return _apply_caption_changes(
        dataset_id,
        changes,
        dry_run=req.dry_run,
        undo_label=f"Find & Replace ({'Regex' if req.use_regex else 'Text'})",
    )


def batch_clean_captions(dataset_id: str, req: BatchCleanRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    phrases: list[str] = []
    if req.use_default_blacklist:
        phrases.extend(DEFAULT_VLM_BLACKLIST)
    phrases.extend(p.strip() for p in req.custom_phrases if p.strip())

    changes: list[tuple[DatasetItem, str]] = []
    for item in items:
        if not item.caption.strip():
            continue
        new_caption = clean_caption_text(
            item.caption,
            phrases,
            deduplicate_tags=req.deduplicate_tags,
            normalize_whitespace=req.normalize_whitespace,
        )
        if new_caption != item.caption:
            changes.append((item, new_caption))

    return _apply_caption_changes(
        dataset_id,
        changes,
        dry_run=req.dry_run,
        undo_label="Blacklist / VLM cleanup",
    )
