"""Pre-flight readiness checks for training on a Remote Headless GPU server."""

from __future__ import annotations

from pathlib import Path

from backend.config import APP_VERSION
from backend.runners.diagnostics.common import _free_disk_gb_for_path
from backend.runners.remote.client import probe_remote_server
from backend.runners.remote.config import get_remote_server_credentials
from backend.runners.schemas import (
    BaseModelCacheStatus,
    TrainingConfig,
    TrainingPreflightCheck,
    TrainingPreflightResponse,
)


def build_remote_preflight_response(
    config: TrainingConfig,
    checks: list[TrainingPreflightCheck],
    model_status: BaseModelCacheStatus,
    *,
    active_images: int,
    captioned_images: int,
    jobs_dir: Path,
) -> TrainingPreflightResponse:
    """Evaluate connectivity, auth, version skew, engine, and GPU readiness on the remote host."""
    enabled, base_url, _token, server_name = get_remote_server_credentials()
    free_disk_gb = _free_disk_gb_for_path(jobs_dir)

    if not enabled or not base_url:
        checks.append(
            TrainingPreflightCheck(
                id="remote_server",
                status="blocker",
                title="Remote GPU server is not enabled or configured",
                detail=(
                    "Enable a remote LoRA Studio Headless server and save its URL in "
                    "Settings → Remote GPU before starting remote training."
                ),
                action="open_remote_settings",
                action_label="Configure Remote GPU",
            )
        )
        return TrainingPreflightResponse(
            can_start=False,
            model_status=model_status,
            active_dataset_images=active_images,
            captioned_dataset_images=captioned_images,
            free_disk_gb=free_disk_gb,
            checks=checks,
        )

    target_label = server_name or base_url
    probe = probe_remote_server()

    if not probe.reachable:
        checks.append(
            TrainingPreflightCheck(
                id="remote_server",
                status="blocker",
                title=f"Cannot reach remote server ({target_label})",
                detail=probe.error or f"Connection to {base_url} failed.",
                action="open_remote_settings",
                action_label="Remote Settings",
            )
        )
    elif not probe.auth_ok:
        checks.append(
            TrainingPreflightCheck(
                id="remote_auth",
                status="blocker",
                title="Remote server authentication failed",
                detail=probe.error or "The remote server rejected your API Bearer token.",
                action="open_remote_settings",
                action_label="Update Token",
            )
        )
    else:
        ver_str = f" (v{probe.remote_version})" if probe.remote_version else ""
        checks.append(
            TrainingPreflightCheck(
                id="remote_server",
                status="ok",
                title=f"Connected to {target_label}{ver_str}",
                detail=f"Authenticated against remote headless server at {probe.url}.",
            )
        )

        if probe.version_mismatch:
            checks.append(
                TrainingPreflightCheck(
                    id="remote_version",
                    status="warning",
                    title=(
                        f"Version mismatch: Local v{APP_VERSION} vs Remote v{probe.remote_version}"
                    ),
                    detail=(
                        "Updating both instances to matching versions is recommended. "
                        "You can update the remote server from Settings → Remote GPU."
                    ),
                    action="open_remote_settings",
                    action_label="Manage Update",
                )
            )

        if config.dry_run:
            checks.append(
                TrainingPreflightCheck(
                    id="engine",
                    status="ok",
                    title="Remote Dry-Run Verification mode",
                    detail=(
                        "Uploads the exported dataset to the remote server and runs end-to-end "
                        "dry-run telemetry & artifact download without GPU training."
                    ),
                )
            )
        else:
            eh = probe.engine_health
            if eh is None or not eh.ready:
                engine_name = eh.engine if eh else "training"
                checks.append(
                    TrainingPreflightCheck(
                        id="engine",
                        status="blocker",
                        title=f"Remote {engine_name} engine is not ready",
                        detail=(
                            f"Install or repair the training engine on {target_label} "
                            "(via its Web UI or CLI) before starting a real run."
                        ),
                    )
                )
            else:
                checks.append(
                    TrainingPreflightCheck(
                        id="engine",
                        status="ok",
                        title=f"Remote {eh.engine} engine ready",
                        detail=(
                            f"PyTorch {eh.torch_version}"
                            if eh.torch_version
                            else f"Remote {eh.engine} runtime verified."
                        ),
                    )
                )

            if not probe.gpus:
                checks.append(
                    TrainingPreflightCheck(
                        id="remote_gpu",
                        status="warning",
                        title="No GPU detected on remote server",
                        detail=(
                            f"{target_label} reported no discrete GPU; "
                            "training may be slow or unsupported."
                        ),
                    )
                )
            else:
                primary = probe.gpus[0]
                vram_gb = primary.vram_total_mb / 1024.0
                checks.append(
                    TrainingPreflightCheck(
                        id="remote_gpu",
                        status="ok",
                        title=f"Remote GPU: {primary.name} ({vram_gb:.1f} GB VRAM)",
                        detail=(
                            f"Vendor: {primary.vendor.upper()} · {len(probe.gpus)} GPU(s) visible."
                        ),
                    )
                )

    can_start = not any(c.status == "blocker" for c in checks)
    return TrainingPreflightResponse(
        can_start=can_start,
        model_status=model_status,
        active_dataset_images=active_images,
        captioned_dataset_images=captioned_images,
        free_disk_gb=free_disk_gb,
        checks=checks,
    )
