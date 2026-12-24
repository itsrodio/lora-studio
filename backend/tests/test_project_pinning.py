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


def test_legacy_datasets_table_migrates_pinned_columns(isolated_env: Path) -> None:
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
                modality TEXT NOT NULL DEFAULT 'image',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO datasets
                (id, name, description, trigger_word, target_resolution, modality,
                 created_at, updated_at)
            VALUES ('legacy1', 'Legacy Project', '', 'ohwx', 1024, 'image',
                    '2026-01-01', '2026-01-01')
            """
        )
        conn.commit()
    finally:
        conn.close()

    init_db()

    with get_conn() as conn:
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(datasets)").fetchall()}
        assert "pinned" in cols
        assert "pinned_at" in cols
        row = conn.execute("SELECT pinned, pinned_at FROM datasets WHERE id = 'legacy1'").fetchone()
        assert row is not None
        assert row["pinned"] == 0
        assert row["pinned_at"] is None


def test_pin_and_unpin_dataset_preserves_updated_at_and_orders_pinned_first(
    isolated_env: Path,
) -> None:
    init_db()
    client = TestClient(create_app())

    r_a = client.post("/api/datasets", json={"name": "Project A", "trigger_word": "toka"})
    r_b = client.post("/api/datasets", json={"name": "Project B", "trigger_word": "tokb"})
    assert r_a.status_code == 201
    assert r_b.status_code == 201
    id_a = r_a.json()["id"]
    id_b = r_b.json()["id"]

    old_ts = "2025-01-01T00:00:00+00:00"
    new_ts = "2026-01-01T00:00:00+00:00"
    with get_conn() as conn:
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (old_ts, id_a))
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (new_ts, id_b))

    initial_order = [d["id"] for d in client.get("/api/datasets").json()]
    assert initial_order == [id_b, id_a]

    # Pin A: should not bump updated_at and should move A ahead of B.
    r_pin = client.patch(f"/api/datasets/{id_a}", json={"pinned": True})
    assert r_pin.status_code == 200
    pinned_a = r_pin.json()
    assert pinned_a["pinned"] is True
    assert pinned_a["pinned_at"]
    assert pinned_a["updated_at"] == old_ts

    pinned_order = [d["id"] for d in client.get("/api/datasets").json()]
    assert pinned_order == [id_a, id_b]

    # Re-pinning A is idempotent (keeps pinned_at and updated_at).
    r_repin = client.patch(f"/api/datasets/{id_a}", json={"pinned": True})
    assert r_repin.status_code == 200
    assert r_repin.json()["pinned_at"] == pinned_a["pinned_at"]
    assert r_repin.json()["updated_at"] == old_ts

    # Updating content without pinned preserves pinned state and bumps updated_at.
    r_rename = client.patch(f"/api/datasets/{id_a}", json={"name": "Project A Renamed"})
    assert r_rename.status_code == 200
    renamed_a = r_rename.json()
    assert renamed_a["pinned"] is True
    assert renamed_a["pinned_at"] == pinned_a["pinned_at"]
    assert renamed_a["updated_at"] != old_ts

    # Reset updated_at back to old_ts to prove unpinning restores natural ordering.
    with get_conn() as conn:
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (old_ts, id_a))

    r_unpin = client.patch(f"/api/datasets/{id_a}", json={"pinned": False})
    assert r_unpin.status_code == 200
    unpinned_a = r_unpin.json()
    assert unpinned_a["pinned"] is False
    assert unpinned_a["pinned_at"] is None
    assert unpinned_a["updated_at"] == old_ts

    final_order = [d["id"] for d in client.get("/api/datasets").json()]
    assert final_order == [id_b, id_a]
