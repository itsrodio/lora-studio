"""Training backend registry & Protocol abstracting ai-toolkit (CUDA/ROCm) and mflux (MLX)."""

from __future__ import annotations

from typing import Protocol

from backend.runners.schemas import (
    TrainingConfig,
    TrainingEngineHealth,
    TrainingEngineKind,
    YamlPreviewResponse,
)
from backend.system.schemas import GpuVendor


class TrainingBackend(Protocol):
    kind: TrainingEngineKind
    config_filename: str

    def supports_base_model(self, base_model: str) -> bool: ...

    def inspect_engine(self, custom_path: str | None = None) -> TrainingEngineHealth: ...

    def build_config_preview(
        self,
        config: TrainingConfig,
        dataset_export_dir: str,
        output_dir: str,
    ) -> YamlPreviewResponse: ...


class AiToolkitBackend:
    kind: TrainingEngineKind = "ai-toolkit"
    config_filename: str = "config.yaml"

    def supports_base_model(self, base_model: str) -> bool:
        _ = base_model
        return True

    def inspect_engine(self, custom_path: str | None = None) -> TrainingEngineHealth:
        from backend.runners.engine_installer import inspect_ai_toolkit_engine

        return inspect_ai_toolkit_engine(custom_path)

    def build_config_preview(
        self,
        config: TrainingConfig,
        dataset_export_dir: str,
        output_dir: str,
    ) -> YamlPreviewResponse:
        from backend.runners.ai_toolkit.config_builder import build_ai_toolkit_yaml

        return build_ai_toolkit_yaml(config, dataset_export_dir, output_dir)


class MfluxBackend:
    kind: TrainingEngineKind = "mflux"
    config_filename: str = "train.json"

    def supports_base_model(self, base_model: str) -> bool:
        from backend.runners.mflux import supports_mflux_base_model

        return supports_mflux_base_model(base_model)

    def inspect_engine(self, custom_path: str | None = None) -> TrainingEngineHealth:
        from backend.runners.mflux import inspect_mflux_engine

        return inspect_mflux_engine(custom_path)

    def build_config_preview(
        self,
        config: TrainingConfig,
        dataset_export_dir: str,
        output_dir: str,
    ) -> YamlPreviewResponse:
        from backend.runners.mflux import build_mflux_config

        return build_mflux_config(config, dataset_export_dir, output_dir)


class RemoteBackend:
    kind: TrainingEngineKind = "remote"
    config_filename: str = "config.yaml"

    def supports_base_model(self, base_model: str) -> bool:
        _ = base_model
        return True

    def inspect_engine(self, custom_path: str | None = None) -> TrainingEngineHealth:
        _ = custom_path
        from backend.runners.remote.client import probe_remote_server

        try:
            probe = probe_remote_server()
            if probe.engine_health is not None:
                return probe.engine_health
        except Exception:
            pass
        return TrainingEngineHealth(engine="remote")

    def build_config_preview(
        self,
        config: TrainingConfig,
        dataset_export_dir: str,
        output_dir: str,
    ) -> YamlPreviewResponse:
        from backend.runners.ai_toolkit.config_builder import build_ai_toolkit_yaml

        return build_ai_toolkit_yaml(config, dataset_export_dir, output_dir)


_BACKENDS: dict[TrainingEngineKind, TrainingBackend] = {
    "ai-toolkit": AiToolkitBackend(),
    "mflux": MfluxBackend(),
    "remote": RemoteBackend(),
}


def resolve_training_engine(
    gpu_vendor: GpuVendor,
    requested_engine: TrainingEngineKind | None = None,
) -> TrainingEngineKind:
    """Resolve the active training engine from explicit override or GPU vendor."""
    if requested_engine is not None:
        return requested_engine
    if gpu_vendor == "apple":
        return "mflux"
    return "ai-toolkit"


def get_training_backend(kind: TrainingEngineKind) -> TrainingBackend:
    """Return the TrainingBackend implementation for the requested engine kind."""
    return _BACKENDS[kind]


__all__ = [
    "AiToolkitBackend",
    "MfluxBackend",
    "RemoteBackend",
    "TrainingBackend",
    "get_training_backend",
    "resolve_training_engine",
]
