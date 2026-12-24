from __future__ import annotations

import asyncio
import hashlib
import io
import os
import shutil
import subprocess
import sys
import tarfile
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.db import init_db
from backend.system.auth import (
    generate_host_api_token,
    invalidate_host_api_token_cache,
    revoke_host_api_token,
)
from backend.system.updater import (
    RESTART_EXIT_CODE,
    clear_release_info_cache,
    detect_platform_key,
    headless_update_manager,
    is_newer_version,
    is_restart_requested,
    reset_restart_requested_for_tests,
    safe_extract_tar_gz,
    select_release_asset,
    stage_and_install_release,
    validate_download_url,
    verify_sha256,
)

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _make_tar_gz(tar_path: Path, files: dict[str, bytes]) -> str:
    tar_path.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path, "w:gz") as tf:
        for rel, content in files.items():
            info = tarfile.TarInfo(name=rel)
            info.size = len(content)
            tf.addfile(info, io.BytesIO(content))
    return hashlib.sha256(tar_path.read_bytes()).hexdigest()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.delenv("LORA_STUDIO_DISABLE_SELF_UPDATE", raising=False)
    headless_update_manager.reset_for_tests()
    reset_restart_requested_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    headless_update_manager.reset_for_tests()
    reset_restart_requested_for_tests()


def test_semver_comparison_and_platform_detection() -> None:
    assert is_newer_version("1.5.0", "1.4.0") is True
    assert is_newer_version("v1.4.1", "1.4.0") is True
    assert is_newer_version("1.4.0", "1.4.0") is False
    assert is_newer_version("1.3.9", "1.4.0") is False

    assert detect_platform_key(platform_name="linux", machine="x86_64") == "linux-x86_64"
    assert detect_platform_key(platform_name="linux", machine="aarch64") == "linux-aarch64"
    assert detect_platform_key(platform_name="win32", machine="AMD64") is None


def test_validate_download_url_enforces_https_and_allowed_hosts() -> None:
    from backend.system.updater.core import DEFAULT_MANIFEST_URL

    assert (
        DEFAULT_MANIFEST_URL
        == "https://github.com/lora-studio/lora-studio/releases/latest/download/headless-latest.json"
    )
    ok_url = (
        "https://github.com/lora-studio/lora-studio/releases/download/v1.5.0/"
        "lora-studio-headless-linux-x86_64.tar.gz"
    )
    assert validate_download_url(ok_url) == ok_url

    with pytest.raises(ValueError):
        validate_download_url(
            "http://github.com/lora-studio/lora-studio/releases/download/v1.5.0/app.tar.gz"
        )
    with pytest.raises(ValueError):
        validate_download_url("https://evil.example/payload.tar.gz")


def test_safe_extract_tar_gz_rejects_tar_slip_and_symlinks(tmp_path: Path) -> None:
    bad_rel = tmp_path / "bad_rel.tar.gz"
    _make_tar_gz(bad_rel, {"../../escape.txt": b"boom"})
    with pytest.raises(ValueError):
        safe_extract_tar_gz(bad_rel, tmp_path / "out_rel")
    assert not (tmp_path / "escape.txt").exists()

    bad_abs = tmp_path / "bad_abs.tar.gz"
    _make_tar_gz(bad_abs, {"/tmp/abs.txt": b"boom"})
    with pytest.raises(ValueError):
        safe_extract_tar_gz(bad_abs, tmp_path / "out_abs")

    bad_sym = tmp_path / "bad_sym.tar.gz"
    with tarfile.open(bad_sym, "w:gz") as tf:
        sym = tarfile.TarInfo(name="link")
        sym.type = tarfile.SYMTYPE
        sym.linkname = "/etc/passwd"
        tf.addfile(sym)
    with pytest.raises(ValueError):
        safe_extract_tar_gz(bad_sym, tmp_path / "out_sym")

    good_tar = tmp_path / "good.tar.gz"
    _make_tar_gz(good_tar, {"dist/index.html": b"<h1>ok</h1>"})
    dest = tmp_path / "out_good"
    safe_extract_tar_gz(good_tar, dest)
    assert (dest / "dist" / "index.html").read_bytes() == b"<h1>ok</h1>"


def test_sha256_verification_and_atomic_stage_install(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tar_path = tmp_path / "bundle.tar.gz"
    digest = _make_tar_gz(
        tar_path,
        {
            "dist/index.html": b"<h1>v9.9.0</h1>",
            "backend/pyproject.toml": b"[project]\nname='backend'\nversion='9.9.0'\n",
            "bin/uv": b"#!/bin/sh\nexit 0\n",
        },
    )
    with pytest.raises(ValueError):
        verify_sha256(tar_path, "0" * 64)
    verify_sha256(tar_path, digest)

    install_dir = tmp_path / "install"
    releases_dir = install_dir / "releases"
    (releases_dir / "v1.0.0").mkdir(parents=True)
    (releases_dir / "v1.2.0").mkdir(parents=True)
    os.utime(releases_dir / "v1.0.0", (1_000_000, 1_000_000))
    os.utime(releases_dir / "v1.2.0", (2_000_000, 2_000_000))

    import backend.system.updater.core as updater_core

    def _fake_download(
        _url: str,
        dest_file: Path,
        progress_cb: object = None,
    ) -> int:
        data = tar_path.read_bytes()
        dest_file.write_bytes(data)
        if callable(progress_cb):
            progress_cb(len(data), len(data))
        return len(data)

    sync_calls: list[list[str]] = []

    def _fake_uv_sync(uv_bin: Path, backend_dir: Path, _log_cb: object = None) -> None:
        sync_calls.append([str(uv_bin), str(backend_dir)])

    monkeypatch.setattr(updater_core, "download_archive_with_progress", _fake_download)
    monkeypatch.setattr(updater_core, "run_uv_sync_for_release", _fake_uv_sync)

    installed_dir = stage_and_install_release(
        install_dir=install_dir,
        tag="v9.9.0",
        download_url="https://github.com/lora-studio/lora-studio/releases/download/v9.9.0/app.tar.gz",
        expected_sha256=digest,
        keep_previous=1,
    )
    assert installed_dir == releases_dir / "v9.9.0"
    assert (installed_dir / "dist" / "index.html").read_bytes() == b"<h1>v9.9.0</h1>"
    assert len(sync_calls) == 1

    current_path = install_dir / "current"
    if current_path.is_symlink():
        assert current_path.resolve() == installed_dir.resolve()
    else:
        assert (install_dir / ".current-release").read_text(encoding="utf-8").strip() == "v9.9.0"

    # Oldest release v1.0.0 should be pruned while keeping current (v9.9.0) + 1 previous (v1.2.0)
    assert not (releases_dir / "v1.0.0").exists()
    assert (releases_dir / "v1.2.0").exists()
    assert (releases_dir / "v9.9.0").exists()


def test_headless_update_api_endpoints_and_restart_flag(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import backend.system.updater.core as updater_core
    import backend.system.updater.manager as mgr_mod

    install_dir = tmp_path / "install"
    install_dir.mkdir(parents=True)
    monkeypatch.setenv("LORA_STUDIO_INSTALL_DIR", str(install_dir))
    monkeypatch.setattr(updater_core, "detect_platform_key", lambda: "linux-x86_64")
    monkeypatch.setattr(mgr_mod, "detect_platform_key", lambda: "linux-x86_64")

    manifest = {
        "version": "9.9.0",
        "tag": "v9.9.0",
        "published_at": "2026-12-18T18:00:00Z",
        "release_notes": "Headless self-update support",
        "platforms": {
            "linux-x86_64": {
                "url": "https://github.com/lora-studio/lora-studio/releases/download/v9.9.0/lora-studio-headless-linux-x86_64.tar.gz",
                "sha256": "a" * 64,
                "size_bytes": 18_326_306,
            }
        },
    }
    monkeypatch.setattr(mgr_mod, "fetch_headless_manifest", lambda _url=None: manifest)

    status_resp = client.get("/api/system/update/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["supported"] is True
    assert status_resp.json()["can_install"] is True

    check_resp = client.post("/api/system/update/check")
    assert check_resp.status_code == 200
    check_body = check_resp.json()
    assert check_body["status"] == "available"
    assert check_body["available_version"] == "9.9.0"
    assert check_body["download_size_bytes"] == 18_326_306

    def _fake_stage(**_kwargs: object) -> Path:
        target = install_dir / "releases" / "v9.9.0"
        target.mkdir(parents=True, exist_ok=True)
        return target

    monkeypatch.setattr(mgr_mod, "stage_and_install_release", _fake_stage)

    install_resp = client.post("/api/system/update/install")
    assert install_resp.status_code == 200

    final_status = install_resp.json()
    for _ in range(40):
        final_status = client.get("/api/system/update/status").json()
        if final_status["status"] in ("ready-to-restart", "error"):
            break
        time.sleep(0.05)

    assert final_status["status"] == "ready-to-restart"

    signals_sent: list[tuple[int, int]] = []
    monkeypatch.setattr(os, "kill", lambda pid, sig: signals_sent.append((pid, sig)))
    monkeypatch.setattr(mgr_mod, "_RESTART_SIGNAL_DELAY_SECONDS", 0.01)

    restart_resp = client.post("/api/system/update/restart")
    assert restart_resp.status_code == 200
    assert restart_resp.json()["restarting"] is True
    assert is_restart_requested() is True
    assert RESTART_EXIT_CODE == 42

    for _ in range(20):
        if signals_sent:
            break
        time.sleep(0.02)
    assert len(signals_sent) == 1


def test_cli_update_subcommand(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import backend

    serve_defaults = backend.parse_cli_args([])
    assert serve_defaults.command == "serve"
    assert serve_defaults.port == 8420

    serve_override = backend.parse_cli_args(["--port", "8421"])
    assert serve_override.command == "serve"
    assert serve_override.port == 8421

    update_args = backend.parse_cli_args(["update", "--check"])
    assert update_args.command == "update"
    assert update_args.check_only is True

    monkeypatch.setattr(
        backend,
        "run_cli_update",
        lambda *, check_only: SimpleNamespace(exit_code=0, message=f"checked={check_only}"),
    )
    with pytest.raises(SystemExit) as exit_exc:
        backend.main(["update", "--check"])
    assert exit_exc.value.code == 0
    assert "checked=True" in capsys.readouterr().out


def test_install_script_and_release_workflow_support_headless_self_update() -> None:
    install_sh = _REPO_ROOT / "scripts" / "install.sh"
    raw = install_sh.read_bytes()
    assert b"\r\n" not in raw
    text = raw.decode("utf-8")
    assert "releases/" in text or "releases/" in text or "${INSTALL_DIR}/releases" in text
    assert "current" in text
    assert "LORA_STUDIO_INSTALL_DIR" in text
    assert "42" in text

    release_yml = _REPO_ROOT / ".github" / "workflows" / "release.yml"
    workflow = yaml.safe_load(release_yml.read_text(encoding="utf-8"))
    desktop_job = workflow["jobs"]["build-desktop"]
    desktop_build_step = next(
        step
        for step in desktop_job["steps"]
        if step.get("name") == "Build & upload Tauri installers"
    )
    assert "releaseBody" in desktop_build_step["with"]
    headless_job = workflow["jobs"]["build-headless"]
    steps_text = "\n".join(str(step.get("run", "")) for step in headless_job["steps"])
    assert "headless-latest.json" in steps_text
    assert "sha256" in steps_text
    assert "size_bytes" in steps_text
    assert "release_notes" in steps_text


def test_install_script_cli_ui_and_no_color_support() -> None:
    install_sh = _REPO_ROOT / "scripts" / "install.sh"
    raw = install_sh.read_bytes()
    assert b"\r\n" not in raw

    text = raw.decode("utf-8")
    assert "NO_COLOR" in text
    assert "FORCE_COLOR" in text
    assert "TERM:-" in text
    assert "-t 1" in text
    assert "print_banner" in text
    assert "Headless Linux Installer" in text
    assert "step 1 4" in text
    assert "step 4 4" in text

    if sys.platform.startswith("linux"):
        subprocess.run(["bash", "-n", str(install_sh)], check=True)


def test_install_script_cloud_hardening() -> None:
    install_sh = _REPO_ROOT / "scripts" / "install.sh"
    raw = install_sh.read_bytes()
    assert b"\r\n" not in raw

    text = raw.decode("utf-8")
    assert "/usr/local/bin" in text
    assert "$(id -u)" in text
    assert "wget" in text
    assert "ca-certificates" in text
    assert "unset VIRTUAL_ENV CONDA_PREFIX" in text
    assert "LORA_STUDIO_UV_BIN" in text
    assert "LORA_STUDIO_DATA_DIR" in text
    assert "8420" in text
    assert "ssh -L 8420:127.0.0.1:8420" in text


def test_find_uv_discovers_bundled_headless_binary(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.system.ml_runtime.venv import find_uv

    bin_name = "uv.exe" if sys.platform == "win32" else "uv"
    install_dir = tmp_path / "headless-install"
    expected_uv = install_dir / "current" / "bin" / bin_name
    expected_uv.parent.mkdir(parents=True)
    expected_uv.write_text("#!/bin/sh\n", encoding="utf-8")

    empty_home = tmp_path / "empty-home"
    empty_home.mkdir()

    monkeypatch.delenv("LORA_STUDIO_UV_BIN", raising=False)
    monkeypatch.setenv("LORA_STUDIO_INSTALL_DIR", str(install_dir))
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    monkeypatch.setattr(Path, "home", classmethod(lambda _cls: empty_home))

    assert find_uv() == str(expected_uv)


def test_uv_and_installer_subprocesses_strip_inherited_python_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.runners.engine_installer.manager import TrainingEngineManager
    from backend.system.ml_runtime.manager import MlRuntimeManager
    from backend.system.updater.core import run_uv_sync_for_release

    inherited_keys = (
        "VIRTUAL_ENV",
        "CONDA_PREFIX",
        "CONDA_DEFAULT_ENV",
        "PYTHONHOME",
        "PYTHONPATH",
    )
    for key in inherited_keys:
        monkeypatch.setenv(key, f"/foreign/{key.lower()}")

    captured_envs: list[dict[str, str]] = []

    class _FakeProc:
        def __init__(self) -> None:
            self.pid = 12345
            self.stdout = io.StringIO("")

        def poll(self) -> int:
            return 0

        def wait(self, timeout: float | None = None) -> int:
            _ = timeout
            return 0

    def _fake_popen(*_args: object, **kwargs: object) -> _FakeProc:
        env = kwargs.get("env")
        assert isinstance(env, dict)
        captured_envs.append(dict(env))
        return _FakeProc()

    monkeypatch.setattr(subprocess, "Popen", _fake_popen)

    run_uv_sync_for_release(tmp_path / "uv", tmp_path / "backend")

    loop = asyncio.new_event_loop()
    try:
        ml_mgr = MlRuntimeManager()
        ml_mgr._run_cmd(loop, ["uv", "--version"], "Checking uv...", 0, 10)

        engine_mgr = TrainingEngineManager()
        engine_mgr._run_cmd(
            loop,
            ["uv", "--version"],
            stage="preparing",
            step_msg="Checking uv...",
            start_pct=0,
            end_pct=10,
        )
    finally:
        loop.close()

    assert len(captured_envs) == 3
    for env in captured_envs:
        for key in inherited_keys:
            assert key not in env


def test_cli_main_suppresses_no_token_warning_when_db_token_configured(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    import backend

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("LORA_STUDIO_API_TOKEN", raising=False)
    invalidate_host_api_token_cache()
    init_db()
    generate_host_api_token()

    monkeypatch.setattr(backend.uvicorn, "run", lambda *_a, **_kw: None)
    monkeypatch.setattr(backend, "is_restart_requested", lambda: False)

    backend.main(["--host", "0.0.0.0", "--port", "8420"])
    assert "without --token" not in capsys.readouterr().err

    revoke_host_api_token()
    backend.main(["--host", "0.0.0.0", "--port", "8420"])
    assert "without --token" in capsys.readouterr().err
    invalidate_host_api_token_cache()


def test_select_release_asset_by_mode_and_platform() -> None:
    assets = [
        {"name": "latest.json", "size": 5369},
        {"name": "LoRA.Studio_1.7.0_x64-setup.exe.sig", "size": 440},
        {"name": "LoRA.Studio_1.7.0_x64-setup.exe", "size": 15_432_891},
        {"name": "LoRA.Studio_1.7.0_x64_en-US.msi", "size": 21_368_127},
        {"name": "LoRA.Studio_1.7.0_aarch64.app.tar.gz", "size": 21_114_054},
        {"name": "LoRA.Studio_1.7.0_aarch64.dmg", "size": 20_537_833},
        {"name": "LoRA.Studio_1.7.0_amd64.AppImage", "size": 101_108_216},
        {"name": "LoRA.Studio_1.7.0_amd64.deb", "size": 24_982_956},
        {"name": "lora-studio-headless-linux-x86_64.tar.gz", "size": 18_326_306},
        {"name": "lora-studio-headless-linux-aarch64.tar.gz", "size": 17_410_881},
    ]

    assert select_release_asset(assets, mode="desktop", platform_name="win32", machine="AMD64") == (
        "LoRA.Studio_1.7.0_x64-setup.exe",
        15_432_891,
    )
    assert select_release_asset(
        assets, mode="desktop", platform_name="darwin", machine="arm64"
    ) == ("LoRA.Studio_1.7.0_aarch64.app.tar.gz", 21_114_054)
    assert select_release_asset(
        assets, mode="desktop", platform_name="linux", machine="x86_64"
    ) == ("LoRA.Studio_1.7.0_amd64.AppImage", 101_108_216)
    assert select_release_asset(
        assets, mode="headless", platform_name="linux", machine="x86_64"
    ) == ("lora-studio-headless-linux-x86_64.tar.gz", 18_326_306)
    assert select_release_asset(
        assets, mode="headless", platform_name="linux", machine="aarch64"
    ) == ("lora-studio-headless-linux-aarch64.tar.gz", 17_410_881)


def test_release_info_endpoint_caches_validates_and_handles_errors(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json as json_mod
    import urllib.error
    import urllib.request

    clear_release_info_cache()
    calls: list[str] = []

    class _FakeResponse:
        def __init__(self, payload: dict[str, object]) -> None:
            self._data = json_mod.dumps(payload).encode("utf-8")

        def read(self) -> bytes:
            return self._data

        def __enter__(self) -> _FakeResponse:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    def _fake_urlopen(req: urllib.request.Request, timeout: int = 10) -> _FakeResponse:
        _ = timeout
        calls.append(req.full_url)
        return _FakeResponse(
            {
                "html_url": "https://github.com/lora-studio/lora-studio/releases/tag/v1.7.0",
                "published_at": "2026-12-20T20:36:32Z",
                "body": "### 🚀 Features\n\n* **video:** add Video LoRA support",
                "assets": [
                    {"name": "LoRA.Studio_1.7.0_x64-setup.exe", "size": 15_432_891},
                    {"name": "LoRA.Studio_1.7.0_x64-setup.exe.sig", "size": 440},
                ],
            }
        )

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)

    resp1 = client.get("/api/system/update/release-info?tag=v1.7.0&mode=desktop")
    assert resp1.status_code == 200
    body1 = resp1.json()
    assert body1["tag"] == "v1.7.0"
    assert body1["version"] == "1.7.0"
    assert body1["html_url"] == "https://github.com/lora-studio/lora-studio/releases/tag/v1.7.0"
    assert "Video LoRA support" in body1["body"]
    if sys.platform.startswith("win"):
        assert body1["asset_name"] == "LoRA.Studio_1.7.0_x64-setup.exe"
        assert body1["asset_size_bytes"] == 15_432_891

    # Second call should be served from TTL cache without a second network request
    resp2 = client.get("/api/system/update/release-info?tag=1.7.0&mode=desktop")
    assert resp2.status_code == 200
    assert calls == ["https://api.github.com/repos/lora-studio/lora-studio/releases/tags/v1.7.0"]

    # Invalid tags must return 400
    for bad_tag in ("../etc/passwd", "bad/tag", "v1.2"):
        bad_resp = client.get("/api/system/update/release-info", params={"tag": bad_tag})
        assert bad_resp.status_code == 400

    # Upstream network errors must return 502
    clear_release_info_cache()

    def _failing_urlopen(_req: object, timeout: int = 10) -> object:
        _ = timeout
        raise urllib.error.URLError("network down")

    monkeypatch.setattr(urllib.request, "urlopen", _failing_urlopen)
    err_resp = client.get("/api/system/update/release-info?tag=v1.7.0&mode=desktop")
    assert err_resp.status_code == 502
    clear_release_info_cache()
