from __future__ import annotations

import re
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.dataset import service as dataset_service
from backend.dataset.analysis import collapse_repeated_commas
from backend.path_safety import resolve_local_user_path, safe_relpath, safe_subpath


@pytest.mark.parametrize(
    "sample",
    [
        "",
        "no commas here",
        "single, comma",
        "spaced , comma",
        "two,,commas",
        "spaced , , commas",
        "many  ,   ,  ,  commas",
        "trailing, , ",
        ", , leading",
        "a, ,b , , c, d",
        ",",
        ",,",
        ", , ,",
    ],
)
def test_collapse_repeated_commas_matches_legacy_behavior(sample: str) -> None:
    expected = re.sub(r"\s*,\s*(?:,\s*)+", ", ", sample)
    assert collapse_repeated_commas(sample) == expected


def test_collapse_repeated_commas_linear_on_whitespace_payload() -> None:
    payload = "tag" + (" " * 50_000) + "end"
    start = time.perf_counter()
    assert collapse_repeated_commas(payload) == payload
    elapsed = time.perf_counter() - start
    assert elapsed < 0.25


def test_safe_subpath_and_safe_relpath_block_traversal(tmp_path: Path) -> None:
    base = tmp_path / "base"
    base.mkdir()

    ok = safe_subpath(base, "ds_123", "item_456.webp")
    assert ok.is_relative_to(base.resolve())

    for bad in ("", ".", "..", "../escape", "a/b", r"a\b", "C:evil", "bad\x00name"):
        with pytest.raises(ValueError):
            safe_subpath(base, bad)

    ok_rel = safe_relpath(base, Path("nested/sub/file.png"))
    assert ok_rel.is_relative_to(base.resolve())

    for bad_rel in ("../escape.png", "sub/../../escape.png", "\x00bad"):
        with pytest.raises(ValueError):
            safe_relpath(base, bad_rel)


def test_resolve_local_user_path_validation(tmp_path: Path) -> None:
    target = tmp_path / "folder"
    target.mkdir()
    assert resolve_local_user_path(str(target)) == target.resolve()

    home_resolved = resolve_local_user_path("~")
    assert home_resolved == Path.home().resolve()

    for bad in ("", "   ", f"{target}/../escape", "~otheruser/docs", "bad\x00path", "bad\npath"):
        with pytest.raises(ValueError):
            resolve_local_user_path(bad)


def test_api_rejects_traversal_and_redos_regex(
    api_client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ds_id = api_client.post(
        "/api/datasets",
        json={"name": "Security Test", "trigger_word": "sec", "target_resolution": 1024},
    ).json()["id"]

    # Path traversal rejected on folder import, folder export, and managed model storage
    res_import = api_client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(tmp_path / ".." / "escape")},
    )
    assert res_import.status_code == 400

    res_export = api_client.post(
        f"/api/datasets/{ds_id}/export/folder",
        json={"destination_path": str(tmp_path / ".." / "escape")},
    )
    assert res_export.status_code == 400

    res_models = api_client.patch(
        "/api/system/models/storage",
        json={"managed_models_dir": str(tmp_path / ".." / "escape")},
    )
    assert res_models.status_code == 422

    # Add an image with a long caption to test regex safety & timeout
    src = tmp_path / "imgs"
    src.mkdir()
    img_path = src / "sample.png"
    Image.new("RGB", (64, 64), color=(10, 20, 30)).save(img_path)
    (src / "sample.txt").write_text("a" * 32 + "! (literal)+", encoding="utf-8")
    assert (
        api_client.post(
            f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)}
        ).status_code
        == 200
    )

    # Non-regex find treats metacharacters literally
    res_literal = api_client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": "(literal)+", "replace": "ok", "use_regex": False},
    )
    assert res_literal.status_code == 200
    assert res_literal.json()["updated_count"] == 1

    # Oversized regex is rejected
    res_long = api_client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": "a" * 600, "replace": "", "use_regex": True},
    )
    assert res_long.status_code == 400

    # Backtracking-heavy regex does not hang the server
    start = time.perf_counter()
    res_backtrack = api_client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": r"(a+)+$", "replace": "", "use_regex": True},
    )
    elapsed = time.perf_counter() - start
    assert res_backtrack.status_code in (200, 400)
    assert elapsed < 2.0

    # Regex timeout cleanly surfaces as HTTP 400
    monkeypatch.setattr(dataset_service, "_USER_REGEX_TIMEOUT_SECONDS", 0)
    res_timeout = api_client.post(
        f"/api/datasets/{ds_id}/batch/replace",
        json={"find": r"a+", "replace": "", "use_regex": True},
    )
    assert res_timeout.status_code == 400
    assert "timed out" in res_timeout.json()["detail"].lower()
