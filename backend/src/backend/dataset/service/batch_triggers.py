from __future__ import annotations

import json
import re

from backend.dataset.analysis import collapse_repeated_commas
from backend.dataset.schemas import BatchResult, BatchTriggerWordRequest, BatchUndoStatus
from backend.dataset.service.common import (
    _BATCH_UNDO_LOCK,
    _BATCH_UNDO_STORE,
    _CaptionUndoEntry,
    _CaptionUndoSnapshot,
    _now_iso,
    parse_tags_from_caption,
)
from backend.dataset.service.items import list_items
from backend.db import get_conn


def get_batch_undo_status(dataset_id: str) -> BatchUndoStatus:
    with _BATCH_UNDO_LOCK:
        snap = _BATCH_UNDO_STORE.get(dataset_id)
    if snap is None or not snap.entries:
        return BatchUndoStatus(can_undo=False)
    return BatchUndoStatus(
        can_undo=True,
        label=snap.label,
        affected_count=len(snap.entries),
    )


def undo_last_batch_caption(dataset_id: str) -> BatchResult:
    with _BATCH_UNDO_LOCK:
        snap = _BATCH_UNDO_STORE.pop(dataset_id, None)
    if snap is None or not snap.entries:
        return BatchResult(updated_count=0, can_undo=False)

    restored = 0
    with get_conn(immediate=True) as conn:
        for entry in snap.entries:
            cursor = conn.execute(
                """
                UPDATE dataset_items
                SET caption = ?, tags_json = ?, status = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (entry.caption, entry.tags_json, entry.status, dataset_id, entry.item_id),
            )
            restored += int(cursor.rowcount)
        if restored:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
    return BatchResult(updated_count=restored, matched_count=restored, can_undo=False)


def _has_trigger_at_start(caption: str, trigger: str) -> bool:
    escaped = re.escape(trigger)
    suffix = r"(?![a-zA-Z0-9])" if trigger[-1].isalnum() else ""
    return re.match(rf"^{escaped}{suffix}", caption, re.IGNORECASE) is not None


def _has_trigger_at_end(caption: str, trigger: str) -> bool:
    escaped = re.escape(trigger)
    prefix = r"(?<![a-zA-Z0-9])" if trigger[0].isalnum() else ""
    return re.search(rf"{prefix}{escaped}$", caption, re.IGNORECASE) is not None


def _remove_trigger_phrase(caption: str, trigger: str) -> str:
    parts = [p.strip() for p in caption.split(",") if p.strip()]
    filtered = [p for p in parts if p.lower() != trigger.lower()]
    if len(filtered) != len(parts):
        return ", ".join(filtered)
    escaped = re.escape(trigger)
    prefix = r"(?<![a-zA-Z0-9])" if trigger[0].isalnum() else ""
    suffix = r"(?![a-zA-Z0-9])" if trigger[-1].isalnum() else ""
    pattern = re.compile(rf"{prefix}{escaped}{suffix}", re.IGNORECASE)
    cleaned = pattern.sub("", caption)
    cleaned = collapse_repeated_commas(cleaned)
    cleaned = re.sub(r"\s+([,.;!?])", r"\1", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip(" ,;:-")


def apply_trigger_word(dataset_id: str, req: BatchTriggerWordRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    trigger = req.trigger_word.strip()
    sep = req.separator
    updated = 0
    undo_entries: list[_CaptionUndoEntry] = []

    with get_conn(immediate=True) as conn:
        for item in items:
            old_caption = item.caption.strip()
            new_caption = old_caption

            if req.action == "prepend":
                if not old_caption:
                    new_caption = trigger
                elif not _has_trigger_at_start(old_caption, trigger):
                    new_caption = f"{trigger}{sep}{old_caption}"
            elif req.action == "append":
                if not old_caption:
                    new_caption = trigger
                elif not _has_trigger_at_end(old_caption, trigger):
                    new_caption = f"{old_caption}{sep}{trigger}"
            elif req.action == "remove":
                new_caption = _remove_trigger_phrase(old_caption, trigger)

            if new_caption != item.caption:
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
                updated += 1

        if updated:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
            with _BATCH_UNDO_LOCK:
                _BATCH_UNDO_STORE[dataset_id] = _CaptionUndoSnapshot(
                    label=f"Trigger word ({req.action})",
                    entries=undo_entries,
                )

    with _BATCH_UNDO_LOCK:
        can_undo = dataset_id in _BATCH_UNDO_STORE

    return BatchResult(
        updated_count=updated,
        matched_count=updated,
        can_undo=can_undo,
    )
