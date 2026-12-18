from __future__ import annotations

import io
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from starlette.websockets import WebSocketDisconnect

from backend import parse_cli_args
from backend.app import _resolve_webui_dist_dir, create_app
from backend.process_utils import apply_no_color_env, terminate_process_tree
from backend.runners.remote.host_discovery import discover_host_urls
from backend.runners.remote.schemas import RemoteServerProbeResponse
from backend.runners.schemas import TrainingEngineHealth
from backend.system.diagnostics.sanitizer import sanitize_diagnostic_text


def _make_png_bytes(color: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (512, 512), color).save(buf, format="PNG")
    return buf.getvalue()


def _free_tcp_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_for_server_health(
    base_url: str,
    proc: subprocess.Popen[str],
    timeout: float = 15.0,
) -> None:
    deadline = time.monotonic() + timeout
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        rc = proc.poll()
        if rc is not None:
            stderr = proc.stderr.read() if proc.stderr else ""
            raise AssertionError(f"Remote test server exited early with code {rc}: {stderr}")
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            time.sleep(0.15)
    raise AssertionError(f"Remote test server did not become healthy at {base_url}: {last_err}")


def test_api_token_auth_middleware(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("LORA_STUDIO_API_TOKEN", raising=False)
    app = create_app()

    with TestClient(app) as client:
        health_open = client.get("/api/health")
        assert health_open.status_code == 200
        assert health_open.json()["auth_required"] is False
        assert client.get("/api/system/settings").status_code == 200

        monkeypatch.setenv("LORA_STUDIO_API_TOKEN", "top-secret-token")

        health_locked = client.get("/api/health")
        assert health_locked.status_code == 200
        assert health_locked.json()["auth_required"] is True

        unauth = client.get("/api/system/settings")
        assert unauth.status_code == 401
        assert "Bearer" in unauth.headers.get("www-authenticate", "")

        wrong = client.get("/api/system/settings", headers={"Authorization": "Bearer wrong"})
        assert wrong.status_code == 401

        ok = client.get(
            "/api/system/settings",
            headers={"Authorization": "bearer top-secret-token"},
        )
        assert ok.status_code == 200

        with (
            pytest.raises(WebSocketDisconnect) as ws_exc,
            client.websocket_connect("/api/system/ws"),
        ):
            pass
        assert ws_exc.value.code == 4401

        with client.websocket_connect("/api/system/ws?token=top-secret-token") as ws:
            payload = ws.receive_json()
            assert "cpu" in payload


def test_cli_token_flag_parsing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LORA_STUDIO_API_TOKEN", raising=False)
    args = parse_cli_args(["--port", "8421", "--token", "cli-secret-123"])
    assert args.command == "serve"
    assert args.port == 8421
    assert args.token == "cli-secret-123"


def test_sanitizer_redacts_api_tokens() -> None:
    sample = (
        "LORA_STUDIO_API_TOKEN=my_secret_env_value\n"
        "Authorization: Bearer abcdef1234567890\n"
        "GET /api/system/ws?token=ws_token_xyz HTTP/1.1"
    )
    cleaned = sanitize_diagnostic_text(sample)
    assert "my_secret_env_value" not in cleaned
    assert "abcdef1234567890" not in cleaned
    assert "ws_token_xyz" not in cleaned
    assert "<redacted>" in cleaned


def test_remote_config_crud_and_validation(api_client: TestClient) -> None:
    initial = api_client.get("/api/system/remote")
    assert initial.status_code == 200
    assert initial.json() == {
        "enabled": False,
        "url": None,
        "name": None,
        "token_configured": False,
        "token_preview": None,
    }

    for bad_url in (
        "ftp://gpu.example.com:8420",
        "http://user:pass@gpu.example.com:8420",
        "https://gpu.example.com:8420/?token=abc",
        "http://bad host.local",
    ):
        res = api_client.patch("/api/system/remote", json={"url": bad_url})
        assert res.status_code == 422

    saved = api_client.patch(
        "/api/system/remote",
        json={
            "enabled": True,
            "url": "https://runpod.example.com:8420/",
            "name": "RunPod 4090",
            "token": "super-secret-remote-token",
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["enabled"] is True
    assert body["url"] == "https://runpod.example.com:8420"
    assert body["name"] == "RunPod 4090"
    assert body["token_configured"] is True
    assert body["token_preview"] is not None
    assert "super-secret-remote-token" not in str(body["token_preview"])

    cleared = api_client.patch("/api/system/remote", json={"clear_token": True})
    assert cleared.status_code == 200
    assert cleared.json()["token_configured"] is False
    assert cleared.json()["token_preview"] is None


def test_remote_preflight_checks_unconfigured_and_version_skew(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ds_res = api_client.post(
        "/api/datasets", json={"name": "Remote Preflight DS", "trigger_word": "ohwx"}
    )
    assert ds_res.status_code == 201
    ds_id = ds_res.json()["id"]

    up_res = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("sample.png", _make_png_bytes((20, 40, 80)), "image/png"))],
    )
    assert up_res.status_code == 200
    item_id = up_res.json()["items"][0]["id"]
    api_client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "ohwx studio portrait photo"},
    )

    unconfigured = api_client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "remote-check",
            "engine": "remote",
            "dry_run": False,
        },
    )
    assert unconfigured.status_code == 200
    unconf_body = unconfigured.json()
    assert unconf_body["can_start"] is False
    assert any(
        c["id"] == "remote_server"
        and c["status"] == "blocker"
        and c["action"] == "open_remote_settings"
        for c in unconf_body["checks"]
    )

    api_client.patch(
        "/api/system/remote",
        json={"enabled": True, "url": "http://127.0.0.1:9999", "name": "Mock Box"},
    )

    monkeypatch.setattr(
        "backend.runners.remote.preflight.probe_remote_server",
        lambda *_a, **_kw: RemoteServerProbeResponse(
            reachable=True,
            auth_required=False,
            auth_ok=True,
            url="http://127.0.0.1:9999",
            remote_version="9.9.9",
            local_version="0.1.0",
            version_mismatch=True,
            gpus=[],
            engine_health=TrainingEngineHealth(engine="ai-toolkit", installed=True, ready=True),
        ),
    )

    skewed = api_client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "remote-check",
            "engine": "remote",
            "dry_run": False,
        },
    )
    assert skewed.status_code == 200
    skew_body = skewed.json()
    assert skewed.json()["can_start"] is True
    assert any(
        c["id"] == "remote_version"
        and c["status"] == "warning"
        and c["action"] == "open_remote_settings"
        for c in skew_body["checks"]
    )


def test_remote_end_to_end_dry_run_over_live_http(
    api_client: TestClient,
    tmp_path: Path,
) -> None:
    remote_port = _free_tcp_port()
    remote_url = f"http://127.0.0.1:{remote_port}"
    remote_token = "live-remote-e2e-token"
    remote_data_dir = tmp_path / "remote_data"

    env = apply_no_color_env(os.environ.copy())
    env.pop("LORA_STUDIO_API_TOKEN", None)
    env["LORA_STUDIO_DATA_DIR"] = str(remote_data_dir)
    env["LORA_STUDIO_DISABLE_AUTO_DISCOVERY"] = "1"

    proc = subprocess.Popen(
        [
            sys.executable,
            "-c",
            (
                "from backend import main; "
                f"main(['--host', '127.0.0.1', '--port', '{remote_port}', "
                f"'--token', '{remote_token}'])"
            ),
        ],
        cwd=str(Path(__file__).resolve().parents[1]),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )

    try:
        _wait_for_server_health(remote_url, proc, timeout=20.0)

        # Configure remote server cleanly without saving wrong token first
        probe_wrong = api_client.post(
            "/api/system/remote/probe",
            json={"url": remote_url, "token": "wrong-token"},
        )
        assert probe_wrong.status_code == 200
        assert probe_wrong.json()["reachable"] is True
        assert probe_wrong.json()["auth_required"] is True
        assert probe_wrong.json()["auth_ok"] is False

        cfg_res = api_client.patch(
            "/api/system/remote",
            json={
                "enabled": True,
                "url": remote_url,
                "name": "Local Loopback Headless",
                "token": remote_token,
            },
        )
        assert cfg_res.status_code == 200

        probe_ok = api_client.post("/api/system/remote/probe", json={})
        assert probe_ok.status_code == 200
        assert probe_ok.json()["reachable"] is True
        assert probe_ok.json()["auth_ok"] is True

        # Create local dataset with images & captions
        ds_res = api_client.post(
            "/api/datasets", json={"name": "Remote E2E Dataset", "trigger_word": "ohwx"}
        )
        assert ds_res.status_code == 201
        ds_id = ds_res.json()["id"]

        up_res = api_client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[
                ("files", ("p1.png", _make_png_bytes((220, 40, 40)), "image/png")),
                ("files", ("p2.png", _make_png_bytes((40, 180, 90)), "image/png")),
            ],
        )
        assert up_res.status_code == 200
        for item in up_res.json()["items"]:
            api_client.patch(
                f"/api/datasets/{ds_id}/items/{item['id']}",
                json={"caption": "ohwx editorial portrait photo"},
            )

        preflight = api_client.post(
            "/api/training/preflight",
            json={
                "dataset_id": ds_id,
                "name": "remote-e2e-lora",
                "engine": "remote",
                "dry_run": True,
                "steps": 20,
                "save_every": 10,
                "sample_every": 10,
            },
        )
        assert preflight.status_code == 200
        assert preflight.json()["can_start"] is True

        start_res = api_client.post(
            "/api/training/jobs",
            json={
                "dataset_id": ds_id,
                "name": "remote-e2e-lora",
                "engine": "remote",
                "dry_run": True,
                "steps": 20,
                "save_every": 10,
                "sample_every": 10,
            },
        )
        assert start_res.status_code == 201
        job_id = start_res.json()["id"]
        assert start_res.json()["engine"] == "remote"

        deadline = time.monotonic() + 30.0
        final_job: dict[str, Any] | None = None
        while time.monotonic() < deadline:
            poll = api_client.get(f"/api/training/jobs/{job_id}")
            assert poll.status_code == 200
            data = poll.json()
            if data["status"] in ("completed", "failed", "stopped"):
                final_job = data
                break
            time.sleep(0.25)

        assert final_job is not None, "Timed out waiting for remote E2E dry-run job"
        assert final_job["status"] == "completed", (
            f"Unexpected job error: {final_job.get('error_message')}"
        )
        assert final_job["engine"] == "remote"
        assert final_job["current_step"] == 20
        assert len(final_job["metrics"]) > 0
        assert len(final_job["samples"]) > 0
        assert final_job["has_artifact"] is True

        sample_url = final_job["samples"][0]["url"]
        sample_resp = api_client.get(sample_url)
        assert sample_resp.status_code == 200
        assert len(sample_resp.content) > 0

        export_resp = api_client.get(f"/api/training/jobs/{job_id}/export")
        assert export_resp.status_code == 200
        assert len(export_resp.content) > 0
    finally:
        terminate_process_tree(proc, timeout=5.0)


def test_remote_stop_job_propagates(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ds_res = api_client.post(
        "/api/datasets", json={"name": "Remote Stop DS", "trigger_word": "ohwx"}
    )
    ds_id = ds_res.json()["id"]
    up_res = api_client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[("files", ("p1.png", _make_png_bytes((30, 30, 200)), "image/png"))],
    )
    item_id = up_res.json()["items"][0]["id"]
    api_client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "ohwx portrait"},
    )

    api_client.patch(
        "/api/system/remote",
        json={"enabled": True, "url": "http://127.0.0.1:9998", "token": "tok"},
    )

    stopped_remote_ids: list[str] = []

    monkeypatch.setattr(
        "backend.runners.remote.runner.upload_dataset_zip",
        lambda *_a, **_kw: "remote-ds-1",
    )
    monkeypatch.setattr(
        "backend.runners.remote.runner.start_remote_training_job",
        lambda *_a, **_kw: {"id": "remote-job-99", "engine": "ai-toolkit"},
    )

    def _fake_iter_sse(_url: str, _tok: str | None, _path: str, stop_check: Any) -> Any:
        yield {"type": "log", "line": "Remote step started"}
        while not stop_check():
            time.sleep(0.05)

    monkeypatch.setattr("backend.runners.remote.runner.iter_remote_sse", _fake_iter_sse)
    monkeypatch.setattr(
        "backend.runners.remote.client.stop_remote_training_job",
        lambda _u, _t, jid: stopped_remote_ids.append(jid),
    )
    monkeypatch.setattr(
        "backend.runners.remote.runner.stop_remote_training_job",
        lambda _u, _t, jid: stopped_remote_ids.append(jid),
    )
    monkeypatch.setattr(
        "backend.runners.remote.runner.get_remote_training_job",
        lambda *_a, **_kw: {
            "id": "remote-job-99",
            "status": "stopped",
            "current_step": 1,
            "samples": [],
        },
    )

    start_res = api_client.post(
        "/api/training/jobs",
        json={"dataset_id": ds_id, "name": "remote-stop-test", "engine": "remote", "dry_run": True},
    )
    assert start_res.status_code == 201
    job_id = start_res.json()["id"]

    # Wait briefly until remote job id is registered on active job
    time.sleep(0.25)

    stop_res = api_client.post(f"/api/training/jobs/{job_id}/stop")
    assert stop_res.status_code == 200
    assert stop_res.json()["status"] == "stopped"
    assert "remote-job-99" in stopped_remote_ids


def test_host_access_token_lifecycle_and_env_override(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_STUDIO_API_TOKEN", raising=False)

    status0 = api_client.get("/api/system/remote/host")
    assert status0.status_code == 200
    assert status0.json()["token_configured"] is False
    assert status0.json()["token_source"] == "none"

    gen1 = api_client.post("/api/system/remote/host/token")
    assert gen1.status_code == 200
    assert gen1.headers.get("cache-control") == "no-store"
    tok1 = gen1.json()["token"]
    assert tok1.startswith("lsr_")
    assert gen1.json()["status"]["token_configured"] is True
    assert gen1.json()["status"]["token_source"] == "settings"

    health = api_client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["auth_required"] is True

    assert api_client.get("/api/system/remote/host").status_code == 401
    auth1 = {"Authorization": f"Bearer {tok1}"}

    reveal = api_client.get("/api/system/remote/host/reveal", headers=auth1)
    assert reveal.status_code == 200
    assert reveal.headers.get("cache-control") == "no-store"
    assert reveal.json()["token"] == tok1

    gen2 = api_client.post("/api/system/remote/host/token", headers=auth1)
    assert gen2.status_code == 200
    tok2 = gen2.json()["token"]
    assert tok2 != tok1
    assert api_client.get("/api/system/remote/host", headers=auth1).status_code == 401

    auth2 = {"Authorization": f"Bearer {tok2}"}
    revoked = api_client.delete("/api/system/remote/host/token", headers=auth2)
    assert revoked.status_code == 200
    assert revoked.json()["token_configured"] is False
    assert api_client.get("/api/health").json()["auth_required"] is False

    # Env var pins token and forbids WebUI rotation/revocation (409 Conflict)
    monkeypatch.setenv("LORA_STUDIO_API_TOKEN", "env-pinned-secret")
    env_auth = {"Authorization": "Bearer env-pinned-secret"}
    assert api_client.post("/api/system/remote/host/token", headers=env_auth).status_code == 409
    assert api_client.delete("/api/system/remote/host/token", headers=env_auth).status_code == 409


def test_client_remote_token_reveal_and_sanitizer(api_client: TestClient) -> None:
    api_client.patch(
        "/api/system/remote",
        json={"enabled": True, "url": "https://gpu.example.com:8420", "token": "lsr_client123456"},
    )
    res = api_client.get("/api/system/remote/token")
    assert res.status_code == 200
    assert res.headers.get("cache-control") == "no-store"
    assert res.json()["token"] == "lsr_client123456"

    dirty = (
        "key=lsr_supersecret12345678\n"
        "pair=lorastudio-remote:v1:eyJ1cmwiOiJodHRwOi8vMTI3LjAuMC4xOjg0MjAifQ=="
    )
    cleaned = sanitize_diagnostic_text(dirty)
    assert "lsr_supersecret12345678" not in cleaned
    assert "eyJ1cmwiOi" not in cleaned
    assert "lsr_<redacted>" in cleaned
    assert "lorastudio-remote:v1:<redacted>" in cleaned


def test_resolve_webui_dist_dir_prefers_env_and_falls_back_to_repo_dist(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    custom_dist = tmp_path / "custom_dist"
    custom_dist.mkdir()
    monkeypatch.setenv("LORA_STUDIO_DIST", str(custom_dist))
    assert _resolve_webui_dist_dir() == custom_dist.resolve()

    monkeypatch.delenv("LORA_STUDIO_DIST", raising=False)
    repo_dist = Path(__file__).resolve().parents[2] / "apps" / "web" / "dist"
    if (repo_dist / "index.html").is_file():
        assert _resolve_webui_dist_dir() == repo_dist.resolve()
    else:
        assert _resolve_webui_dist_dir() is None


def test_host_access_suggested_url_runpod_and_active_port(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LORA_STUDIO_ACTIVE_PORT", "8421")
    monkeypatch.delenv("LORA_STUDIO_PUBLIC_URL", raising=False)
    monkeypatch.setenv("RUNPOD_POD_ID", "pod123abc")

    res = api_client.get("/api/system/remote/host")
    assert res.status_code == 200
    body = res.json()
    assert body["default_port"] == 8421
    assert body["suggested_url"] == "https://pod123abc-8421.proxy.runpod.net"
    assert body["suggested_url_source"] == "runpod"

    monkeypatch.delenv("RUNPOD_POD_ID", raising=False)
    res_local = api_client.get("/api/system/remote/host")
    assert res_local.status_code == 200
    local_url = res_local.json()["suggested_url"]
    assert local_url.startswith("http://")
    assert local_url.endswith(":8421")


def test_host_discovery_public_url_override_takes_priority(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RUNPOD_POD_ID", "pod123abc")
    monkeypatch.setenv("LORA_STUDIO_PUBLIC_URL", "https://gpu.mydomain.com/")
    monkeypatch.setattr(
        "backend.runners.remote.host_discovery._detect_tailscale_endpoints", lambda _p: []
    )

    urls = discover_host_urls(8420)
    assert urls[0].url == "https://gpu.mydomain.com"
    assert urls[0].source == "env"
    assert any(u.source == "runpod" for u in urls)

    # Invalid URL in LORA_STUDIO_PUBLIC_URL is ignored safely without crashing
    monkeypatch.setenv("LORA_STUDIO_PUBLIC_URL", "ftp://not valid url")
    fallback_urls = discover_host_urls(8420)
    assert fallback_urls[0].source == "runpod"


def test_host_discovery_vastai_and_hf_spaces(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LORA_STUDIO_PUBLIC_URL", raising=False)
    monkeypatch.delenv("RUNPOD_POD_ID", raising=False)
    monkeypatch.setattr(
        "backend.runners.remote.host_discovery._detect_tailscale_endpoints", lambda _p: []
    )
    monkeypatch.setattr("backend.runners.remote.host_discovery._detect_lan_ipv4", lambda: None)

    monkeypatch.setenv("PUBLIC_IPADDR", "198.51.100.42")
    monkeypatch.setenv("VAST_TCP_PORT_8420", "41923")
    monkeypatch.setenv("SPACE_HOST", "user-lora-studio.hf.space")

    urls = discover_host_urls(8420)
    assert [(u.source, u.url) for u in urls] == [
        ("vastai", "http://198.51.100.42:41923"),
        ("hf_spaces", "https://user-lora-studio.hf.space"),
    ]

    # Invalid mapped port is skipped cleanly
    monkeypatch.setenv("VAST_TCP_PORT_8420", "99999")
    urls_no_vast = discover_host_urls(8420)
    assert [(u.source, u.url) for u in urls_no_vast] == [
        ("hf_spaces", "https://user-lora-studio.hf.space"),
    ]


def test_host_discovery_tailscale_cli_and_cgnat_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_STUDIO_PUBLIC_URL", raising=False)
    monkeypatch.delenv("RUNPOD_POD_ID", raising=False)
    monkeypatch.delenv("PUBLIC_IPADDR", raising=False)
    monkeypatch.delenv("SPACE_HOST", raising=False)
    monkeypatch.setattr(
        "backend.runners.remote.host_discovery._detect_lan_ipv4", lambda: "192.168.1.50"
    )

    class _FakeProc:
        returncode = 0
        stdout = (
            '{"Self": {"DNSName": "gpu-rig.tail1234.ts.net.", "TailscaleIPs": ["100.64.10.5"]}}'
        )

    monkeypatch.setattr(
        "backend.runners.remote.host_discovery.shutil.which", lambda _n: "tailscale"
    )
    monkeypatch.setattr(
        "backend.runners.remote.host_discovery.subprocess.run", lambda *_a, **_kw: _FakeProc()
    )
    monkeypatch.setattr("backend.runners.remote.host_discovery.psutil.net_if_addrs", dict)

    urls = discover_host_urls(8420)
    assert urls[0].source == "tailscale"
    assert urls[0].url == "http://gpu-rig.tail1234.ts.net:8420"
    assert any(u.url == "http://100.64.10.5:8420" and u.source == "tailscale" for u in urls)
    assert any(u.url == "http://192.168.1.50:8420" and u.source == "lan" for u in urls)

    # CGNAT interface fallback when tailscale CLI is missing
    class _FakeAddr:
        family = socket.AF_INET
        address = "100.88.1.2"

    monkeypatch.setattr("backend.runners.remote.host_discovery.shutil.which", lambda _n: None)
    monkeypatch.setattr(
        "backend.runners.remote.host_discovery.psutil.net_if_addrs",
        lambda: {"tailscale0": [_FakeAddr()]},
    )

    cgnat_urls = discover_host_urls(8420)
    assert cgnat_urls[0].source == "tailscale"
    assert cgnat_urls[0].url == "http://100.88.1.2:8420"
    assert cgnat_urls[1].source == "lan"


def test_cli_public_url_flag_parsing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LORA_STUDIO_PUBLIC_URL", raising=False)
    args = parse_cli_args(["--public-url", "https://gpu.example.com"])
    assert args.public_url == "https://gpu.example.com"


def test_headless_session_cookie_auth_for_sse_media_and_csrf_protection(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("LORA_STUDIO_API_TOKEN", "secret-cloud-token")

    app = create_app()
    with TestClient(app) as client:
        sess0 = client.get("/api/auth/session")
        assert sess0.status_code == 200
        assert sess0.json() == {
            "auth_required": True,
            "authenticated": False,
            "cookie_active": False,
        }

        bad_login = client.post("/api/auth/session", json={"token": "wrong"})
        assert bad_login.status_code == 401

        login = client.post("/api/auth/session", json={"token": "secret-cloud-token"})
        assert login.status_code == 200
        assert login.json() == {
            "auth_required": True,
            "authenticated": True,
            "cookie_active": True,
        }
        set_cookie = login.headers.get("set-cookie", "")
        set_cookie_lower = set_cookie.lower()
        assert "lora_studio_session=" in set_cookie_lower
        assert "httponly" in set_cookie_lower
        assert "samesite=lax" in set_cookie_lower
        assert "path=/api" in set_cookie_lower
        assert "secret-cloud-token" not in set_cookie

        assert client.get("/api/system/info").status_code == 200

        with client.stream("GET", "/api/system/update/stream") as sse_resp:
            assert sse_resp.status_code == 200
            assert "text/event-stream" in sse_resp.headers.get("content-type", "")

        with client.websocket_connect("/api/system/ws") as ws:
            payload = ws.receive_json()
            assert "cpu" in payload
            assert "gpus" in payload

        csrf_post = client.post(
            "/api/datasets",
            headers={"Origin": "https://evil.example"},
            json={"name": "csrf-test"},
        )
        assert csrf_post.status_code == 401

        same_origin_post = client.post(
            "/api/datasets",
            headers={"Origin": "http://testserver"},
            json={"name": "same-origin-test"},
        )
        assert same_origin_post.status_code in (200, 201)

        # Explicit invalid Bearer header must never fall back to the session cookie
        explicit_wrong_bearer = client.get(
            "/api/system/info",
            headers={"Authorization": "Bearer wrong-token"},
        )
        assert explicit_wrong_bearer.status_code == 401

        # Rotating the server token invalidates existing HMAC session cookies immediately
        monkeypatch.setenv("LORA_STUDIO_API_TOKEN", "rotated-cloud-token")
        assert client.get("/api/system/info").status_code == 401
        sess_after_rotate = client.get("/api/auth/session")
        assert sess_after_rotate.status_code == 200
        assert sess_after_rotate.json() == {
            "auth_required": True,
            "authenticated": False,
            "cookie_active": False,
        }

        https_login = client.post(
            "/api/auth/session",
            headers={"X-Forwarded-Proto": "https"},
            json={"token": "rotated-cloud-token"},
        )
        assert https_login.status_code == 200
        assert "secure" in https_login.headers.get("set-cookie", "").lower()

        logout = client.delete("/api/auth/session")
        assert logout.status_code == 200
        assert logout.json() == {
            "auth_required": True,
            "authenticated": False,
            "cookie_active": False,
        }
        assert client.get("/api/system/info").status_code == 401
