from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.db import get_conn, init_db


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "lora_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(data_dir))
    return data_dir


def test_legacy_datasets_table_migrates_modality(isolated_env: Path) -> None:
    db_path = isolated_env / "lora_studio.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE datasets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                trigger_word TEXT NOT NULL DEFAULT '',
                target_resolution INTEGER NOT NULL DEFAULT 1024,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO datasets
                (id, name, description, trigger_word, target_resolution, created_at, updated_at)
            VALUES ('legacy1', 'Legacy Project', '', 'ohwx', 1024, '2026-01-01', '2026-01-01')
            """
        )
        conn.commit()
    finally:
        conn.close()

    init_db()

    with get_conn() as conn:
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(datasets)").fetchall()}
        assert "modality" in cols
        row = conn.execute("SELECT modality FROM datasets WHERE id = 'legacy1'").fetchone()
        assert row is not None
        assert row["modality"] == "image"


def test_dataset_modality_validation(isolated_env: Path) -> None:
    init_db()
    client = TestClient(create_app())

    r_default = client.post(
        "/api/datasets",
        json={"name": "Default Image Project", "trigger_word": "ohwx"},
    )
    assert r_default.status_code == 201
    assert r_default.json()["modality"] == "image"

    r_video = client.post(
        "/api/datasets",
        json={"name": "Video Project", "trigger_word": "vtok", "modality": "video"},
    )
    assert r_video.status_code == 201
    assert r_video.json()["modality"] == "video"

    r_invalid = client.post(
        "/api/datasets",
        json={"name": "Audio Project", "trigger_word": "atok", "modality": "audio"},
    )
    assert r_invalid.status_code == 422


def test_project_summary_stats_without_cartesian_product(isolated_env: Path) -> None:
    init_db()
    client = TestClient(create_app())

    r_create = client.post(
        "/api/datasets",
        json={"name": "Stats Project", "trigger_word": "ohwx"},
    )
    assert r_create.status_code == 201
    ds_id = r_create.json()["id"]

    with get_conn() as conn:
        items = [
            ("i1", "a.png", "ohwx portrait", "tagged"),
            ("i2", "b.png", "ohwx candid", "tagged"),
            ("i3", "c.png", "ohwx excluded", "excluded"),
        ]
        for item_id, filename, caption, status in items:
            conn.execute(
                """
                INSERT INTO dataset_items
                    (id, dataset_id, source_path, filename, width, height, aspect_ratio,
                     caption, status, created_at)
                VALUES (?, ?, ?, ?, 1024, 1024, 1.0, ?, ?, '2026-01-01')
                """,
                (item_id, ds_id, f"/tmp/{filename}", filename, caption, status),
            )

        jobs = [
            ("j1", "run-1", "completed", "/tmp/run1.safetensors"),
            ("j2", "run-2", "running", None),
            ("j3", "run-3", "failed", None),
        ]
        for job_id, name, status, output_path in jobs:
            conn.execute(
                """
                INSERT INTO training_jobs
                    (id, dataset_id, name, base_model, status, config_json, output_path, created_at)
                VALUES (?, ?, ?, 'sdxl', ?, '{}', ?, '2026-01-01')
                """,
                (job_id, ds_id, name, status, output_path),
            )

    r_list = client.get("/api/datasets")
    assert r_list.status_code == 200
    listed = next(d for d in r_list.json() if d["id"] == ds_id)

    r_get = client.get(f"/api/datasets/{ds_id}")
    assert r_get.status_code == 200
    fetched = r_get.json()

    for summary in (listed, fetched):
        assert summary["item_count"] == 3
        assert summary["tagged_count"] == 2
        assert summary["excluded_count"] == 1
        assert summary["run_count"] == 3
        assert summary["artifact_count"] == 1
        assert summary["active_run_count"] == 1
