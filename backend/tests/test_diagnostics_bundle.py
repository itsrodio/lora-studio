from __future__ import annotations

import io
import json
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
import yaml
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.system.diagnostics import sanitize_diagnostic_text, sanitize_training_yaml


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_sanitize_diagnostic_text_and_yaml(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))

    raw = (
        "(Request ID: Root=1-abcd-1234) Failed downloading with token hf_SecretToken987654321 "
        "and header Bearer super_secret_bearer_token_99 from 84.12.33.44 (local 127.0.0.1) "
        r"at C:\Users\alice\Documents\secret_photos and /home/bob/data and /Users/charlie/img"
    )
    cleaned = sanitize_diagnostic_text(raw)
    assert "hf_SecretToken987654321" not in cleaned
    assert "hf_<redacted>" in cleaned
    assert "super_secret_bearer_token_99" not in cleaned
    assert "Bearer <redacted>" in cleaned
    assert "Request ID" not in cleaned
    assert "84.12.33.44" not in cleaned
    assert "<redacted-ip>" in cleaned
    assert "127.0.0.1" in cleaned
    assert "alice" not in cleaned
    assert "bob" not in cleaned
    assert "charlie" not in cleaned
    assert r"C:\Users\<user>" in cleaned
    assert "/home/<user>" in cleaned
    assert "/Users/<user>" in cleaned

    sample_yaml = yaml.safe_dump(
        {
            "job": "extension",
            "config": {
                "name": "portrait_run",
                "process": [
                    {
                        "type": "sd_trainer",
                        "training_folder": r"C:\Users\alice\AppData\Roaming\lora-studio\jobs\123",
                        "trigger_word": "john_doe_personal",
                        "network": {"type": "lora", "linear": 16, "linear_alpha": 16},
                        "sample": {
                            "prompts": [
                                "john_doe_personal sitting in private office",
                                "john_doe_personal at home",
                            ],
                            "neg": "blurry john_doe_personal",
                        },
                    }
                ],
            },
        },
        sort_keys=False,
    )
    cleaned_yaml = sanitize_training_yaml(sample_yaml)
    assert "john_doe_personal" not in cleaned_yaml
    assert "private office" not in cleaned_yaml
    assert "alice" not in cleaned_yaml
    assert "<2 prompt(s) redacted>" in cleaned_yaml
    assert "linear: 16" in cleaned_yaml


def _create_completed_job_with_sensitive_log(
    client: TestClient,
    tmp_path: Path,
    *,
    extra_log_lines: int = 0,
) -> str:
    # Configure a secret HF token to verify it NEVER leaks into diagnostics
    patch = client.patch(
        "/api/system/settings",
        json={"hf_token": "hf_VerySecretDiagnosticTestToken12345"},
    )
    assert patch.status_code == 200

    ds_id = client.post(
        "/api/datasets",
        json={
            "name": "Diag DS",
            "trigger_word": "secret_person_trigger",
            "target_resolution": 1024,
        },
    ).json()["id"]

    img_path = tmp_path / "img.png"
    Image.new("RGB", (512, 512), color=(40, 90, 140)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", ("img.png", fh, "image/png"))],
        )
    assert up.status_code == 200
    item_id = up.json()["items"][0]["id"]
    patch_cap = client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "secret_person_trigger, studio portrait"},
    )
    assert patch_cap.status_code == 200

    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "diag-test-run",
            "base_model": "sdxl",
            "trigger_word": "secret_person_trigger",
            "sample_prompts": ["photo of secret_person_trigger in berlin"],
            "steps": 40,
            "dry_run": True,
        },
    )
    assert started.status_code == 201
    job_id = str(started.json()["id"])

    for _ in range(80):
        job = client.get(f"/api/training/jobs/{job_id}").json()
        if job["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    log_file = Path(job["work_dir"]) / "train.log"
    lines = [
        "[Error] CUDA out of memory at C:\\Users\\secretuser\\models\\flux",
        "429 error for IP 203.0.113.55 using hf_VerySecretDiagnosticTestToken12345",
    ]
    for i in range(extra_log_lines):
        lines.append(
            f"step {i:04d}/1000 warning detail line with verbose diagnostic context "
            f"for truncation testing ({i})"
        )
    log_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return job_id


def test_diagnostic_report_and_github_issue_url_truncation(
    client: TestClient,
    tmp_path: Path,
) -> None:
    job_id = _create_completed_job_with_sensitive_log(client, tmp_path, extra_log_lines=150)

    res = client.post(
        "/api/system/diagnostics/report",
        json={
            "job_id": job_id,
            "title": "Training crashed with OOM",
            "description": (
                "Ran on C:\\Users\\secretuser with token hf_VerySecretDiagnosticTestToken12345"
            ),
            "include_job_logs": True,
        },
    )
    assert res.status_code == 200
    body = res.json()

    assert body["suggested_title"] == "bug: Training crashed with OOM"
    assert body["included_job_id"] == job_id
    assert body["os_label"] in {
        "Windows 11",
        "Windows 10",
        "Linux (Ubuntu / Debian)",
        "Linux (Other)",
    }
    assert body["url_logs_truncated"] is True

    issue_url = str(body["github_issue_url"])
    assert len(issue_url) <= 6200
    parsed = urlparse(issue_url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "github.com"
    assert parsed.path == "/lora-studio/lora-studio/issues/new"
    qs = parse_qs(parsed.query)
    assert qs["template"] == ["bug_report.yml"]
    assert qs["labels"] == ["bug"]
    assert qs["title"] == ["bug: Training crashed with OOM"]
    assert qs["os"] == [body["os_label"]]
    assert qs["version"] == [f"v{body['app_version']}"]

    # Ensure zero secrets/PII leaked in either markdown or URL
    combined = f"{body['summary_markdown']}\n{issue_url}"
    assert "hf_VerySecretDiagnosticTestToken12345" not in combined
    assert "secretuser" not in combined
    assert "203.0.113.55" not in combined
    assert "secret_person_trigger" not in combined


def test_diagnostic_bundle_zip_contents_and_redaction(
    client: TestClient,
    tmp_path: Path,
) -> None:
    job_id = _create_completed_job_with_sensitive_log(client, tmp_path, extra_log_lines=5)

    res = client.post(
        "/api/system/diagnostics/bundle",
        json={"job_id": job_id, "include_job_logs": True},
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    assert res.headers.get("cache-control") == "no-store"
    assert "lora-studio-diagnostics-" in res.headers.get("content-disposition", "")

    with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
        names = set(zf.namelist())
        assert "summary.md" in names
        assert "report.json" in names
        assert f"logs/training_{job_id}.log" in names
        assert f"logs/training_{job_id}_config.yaml" in names

        report_data = json.loads(zf.read("report.json").decode("utf-8"))
        assert report_data["settings"]["hf_token_configured"] is True
        assert "hf_token_preview" not in report_data["settings"]

        for name in names:
            content = zf.read(name).decode("utf-8")
            assert "hf_VerySecretDiagnosticTestToken12345" not in content
            assert "secretuser" not in content
            assert "203.0.113.55" not in content
            assert "secret_person_trigger" not in content
            assert "in berlin" not in content
