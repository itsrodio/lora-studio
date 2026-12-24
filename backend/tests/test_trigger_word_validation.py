from __future__ import annotations

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.dataset.schemas.core import TRIGGER_WORD_MAX_LENGTH

VALID_TRIGGER_WORDS = [
    "",
    "   ",
    "sks portrait, v1ntage_style",
    "cinpan motion, d0lly_zoom",
    "a" * TRIGGER_WORD_MAX_LENGTH,
]

INVALID_TRIGGER_WORDS = [
    "sks\nportrait",
    "sks\tportrait",
    "sks\rportrait",
    "sks\x00portrait",
    "a/b",
    "a\\b",
    "a:b",
    "a*b",
    "a?b",
    'a"b',
    "a<b",
    "a>b",
    "a|b",
    ",sks",
    "sks,",
    "sks,,portrait",
    "sks, , portrait",
    ",",
    "a" * (TRIGGER_WORD_MAX_LENGTH + 1),
]


def _make_png_bytes(size: tuple[int, int] = (512, 512)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=(120, 140, 160)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.parametrize("trigger_word", VALID_TRIGGER_WORDS)
def test_create_dataset_accepts_valid_trigger_word(
    api_client: TestClient, trigger_word: str
) -> None:
    res = api_client.post(
        "/api/datasets",
        json={"name": "Valid Trigger Test", "trigger_word": trigger_word},
    )
    assert res.status_code == 201
    assert res.json()["trigger_word"] == trigger_word.strip()


@pytest.mark.parametrize("trigger_word", INVALID_TRIGGER_WORDS)
def test_create_dataset_rejects_invalid_trigger_word(
    api_client: TestClient, trigger_word: str
) -> None:
    res = api_client.post(
        "/api/datasets",
        json={"name": "Invalid Trigger Test", "trigger_word": trigger_word},
    )
    assert res.status_code == 422


@pytest.mark.parametrize("trigger_word", VALID_TRIGGER_WORDS)
def test_update_dataset_accepts_valid_trigger_word(
    api_client: TestClient, trigger_word: str
) -> None:
    created = api_client.post(
        "/api/datasets",
        json={"name": "Update Trigger Valid", "trigger_word": "initial_tok"},
    )
    assert created.status_code == 201
    ds_id = created.json()["id"]

    res = api_client.patch(f"/api/datasets/{ds_id}", json={"trigger_word": trigger_word})
    assert res.status_code == 200
    assert res.json()["trigger_word"] == trigger_word.strip()


@pytest.mark.parametrize("trigger_word", INVALID_TRIGGER_WORDS)
def test_update_dataset_rejects_invalid_trigger_word(
    api_client: TestClient, trigger_word: str
) -> None:
    created = api_client.post(
        "/api/datasets",
        json={"name": "Update Trigger Invalid", "trigger_word": "initial_tok"},
    )
    assert created.status_code == 201
    ds_id = created.json()["id"]

    res = api_client.patch(f"/api/datasets/{ds_id}", json={"trigger_word": trigger_word})
    assert res.status_code == 422


def test_collection_import_resets_invalid_manifest_trigger(api_client: TestClient) -> None:
    img_bytes = _make_png_bytes()
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("img_01.png", img_bytes)
        zf.writestr(
            "lora_studio_manifest.json",
            json.dumps(
                {
                    "app": "lora-studio",
                    "dataset": {
                        "name": "External Bad Trigger",
                        "trigger_word": "bad/trigger:name",
                        "target_resolution": 1024,
                    },
                }
            ),
        )

    res = api_client.post(
        "/api/datasets/import-collection",
        files=[("files", ("bad_trigger.zip", archive.getvalue(), "application/zip"))],
    )
    assert res.status_code == 201
    body = res.json()
    assert body["from_manifest"] is True
    assert body["needs_metadata_setup"] is True
    assert body["dataset"]["trigger_word"] == ""
