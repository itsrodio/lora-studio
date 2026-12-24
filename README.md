<div align="center">

<img src="./apps/desktop/icons/128x128@2x.png" alt="LoRA Studio Logo" width="84" />

# LoRA Studio

**Local-first desktop workspace for preparing image datasets, configuring LoRA training runs, and monitoring hardware utilization.**

[![GitHub Release](https://img.shields.io/github/v/release/lora-studio/lora-studio?style=flat-square&color=blue)](https://github.com/lora-studio/lora-studio/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/lora-studio/lora-studio/ci.yml?style=flat-square&label=build)](https://github.com/lora-studio/lora-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)

[Download Latest Release](https://github.com/lora-studio/lora-studio/releases) · [Report a Bug](https://github.com/lora-studio/lora-studio/issues/new?template=bug_report.yml) · [Request a Feature](https://github.com/lora-studio/lora-studio/issues/new?template=feature_request.yml)

</div>

<p align="center">
  <img src="./docs/dataset-studio.gif" alt="LoRA Studio: Projects Hub, Dataset Studio with Before/After compare, guided Prepare pipeline with duplicate cleaner, two-column Training Studio with loss monitor, and live hardware telemetry" width="900" />
</p>

---

## Key Features

### Dataset Studio

- **High-Speed Browsing:** Virtualized gallery, photo viewer with filmstrip navigation, before/after comparison, and detailed image/caption inspector.
- **Automated Pipelines:** Background workers for **auto-tagging & captioning** (WD14 v3, JoyCaption Beta One), **smart auto-cropping** (ONNX YOLO face/person detection with framing presets), **upscaling** (Nomos8k, LSDIR, AnimeSharp, HAT, DAT with multi-upscaler preview), and **duplicate detection**.
- **Hardware-Aware Presets:** Speed/Quality profiles and automatic filtering of unsupported models or quantizations based on detected VRAM (with an optional **Advanced Mode** toggle in Settings).
- **Resolution Planning:** Interactive aspect-ratio **bucket visualizer** to inspect dataset distribution before training.
- **Flexible I/O:** Import from local folders or archives and export clean, ready-to-train datasets.

### Training Studio

- **One-Click Engine Setup:** Managed installation and health verification of [ostris/ai-toolkit](https://github.com/ostris/ai-toolkit) inside its own isolated `uv` Python environment (`engines/ai-toolkit/.venv`).
- **Base Model Catalog:** Declarative model registry with SDXL finetunes, FP8 Flux, and a **Custom Model** mode for local checkpoints or Hugging Face repos.
- **Pre-Flight Checks & Presets:** Hardware-aware VRAM profiles, local model cache detection, gated Hugging Face repo checks, and validated YAML generation (plus a **dry-run** verification mode).
- **Live Monitoring & Lifecycle:** Persistent `train.log` files, live SSE log streaming, intermediate sample previews, interactive loss charts, graceful stop/resume, and `.safetensors` artifact export.
- **Actionable Troubleshooting:** Automatic failure classification (CUDA OOM, gated HF repos, rate limits, disk space, missing dependencies) with guided recovery actions.

### System Dashboard & Diagnostics

- **Real-Time Telemetry:** Live monitoring for GPU (VRAM usage, compute utilization, temperature, power), CPU, RAM, and ML engine readiness.
- **Diagnostic Bundle & GitHub Issue Prefill:** Export an anonymized `.zip` diagnostic bundle or open a pre-filled GitHub Bug Report with tokens, user paths, IPs, and prompts automatically redacted.

### Native Desktop Architecture

- **Lightweight & Fast:** Built with **Tauri v2** (Rust) featuring thin installers and built-in auto-updates.
- **Managed Python Runtime:** Isolated local FastAPI backend and ML workers orchestrated via `uv`.

---

## Installation

Pre-built desktop installers are published on the [GitHub Releases](https://github.com/lora-studio/lora-studio/releases) page:

| Platform                  | Packages                                                       |
| :------------------------ | :------------------------------------------------------------- |
| **Windows**               | `.exe` (NSIS) · `.msi`                                         |
| **Linux (Desktop)**       | `.deb` · `.AppImage`                                           |
| **Linux (Headless)**      | `x86_64` · `aarch64` (incl. NVIDIA DGX Spark) via `install.sh` |
| **macOS (Apple Silicon)** | `.dmg` (ad-hoc signed; Dataset Studio + MLX FLUX training)     |

> **macOS Gatekeeper note:** The `.dmg` is ad-hoc signed (`codesign -s -`, not Apple-notarized). After dragging **LoRA Studio** into `/Applications`, open it using either method:
>
> - **Option 1 — Terminal (fastest):**
>   `xattr -rd com.apple.quarantine "/Applications/LoRA Studio.app"`
> - **Option 2 — System Settings (macOS Sequoia 15+, no terminal):**
>   1. Try opening **LoRA Studio** once, then click **Done** / **Cancel** on the Gatekeeper dialog (do **not** choose _Move to Trash_).
>   2. Open **System Settings → Privacy & Security**, scroll down to **Security**, click **Open Anyway**, and confirm with your password or Touch ID.

### Headless Linux & Cloud GPUs

Install and run LoRA Studio on a remote Linux server or cloud GPU pod (RunPod, Vast.ai, Lambda, DGX Spark) with a single command:

```bash
curl -fsSL https://github.com/lora-studio/lora-studio/releases/latest/download/install.sh | bash
```

When run as `root` (common in cloud pods) or when `/usr/local/bin` is writable, the `lora-studio` launcher is placed in `/usr/local/bin/lora-studio` so it is immediately available on `PATH`.

- **Persistent `/workspace` storage (RunPod / Vast.ai):** Container root filesystems (`/` and `/root`) are often small or ephemeral across pod restarts. Store releases, the SQLite database, datasets, and ML engines on `/workspace`:

  ```bash
  curl -fsSL https://github.com/lora-studio/lora-studio/releases/latest/download/install.sh | LORA_STUDIO_DIR=/workspace/lora-studio bash

  # Optional: keep Hugging Face and uv caches on the persistent volume too
  export HF_HOME=/workspace/.cache/huggingface
  export UV_CACHE_DIR=/workspace/.cache/uv
  ```

> [!IMPORTANT]
> **Expose HTTP/TCP port `8420` in your cloud provider's pod/instance settings** (for example, on RunPod: _Edit Pod → Expose HTTP Ports → `8420`_; on Vast.ai: expose port `8420`). Listening on `--host 0.0.0.0` inside a container is not reachable from outside until the cloud proxy or firewall forwards port `8420`.

- **Start for remote access & self-update:**

  ```bash
  lora-studio --host 0.0.0.0 --port 8420   # expose headless API/UI (auto-detects RunPod/Vast.ai URLs)
  lora-studio update                       # atomic self-update to the latest release
  ```

- **Private SSH tunnel (no public ports):** Forward port `8420` over SSH and connect your local Desktop client to `http://127.0.0.1:8420`:

  ```bash
  ssh -L 8420:127.0.0.1:8420 <user>@<host>
  ```

### System Requirements

- **OS:** Windows 10/11 (64-bit), Linux (`x86_64` / `aarch64` headless), or macOS 14+ (Apple Silicon M1–M4+)
- **GPU:** NVIDIA (CUDA) or AMD (ROCm) with **8 GB+ VRAM** recommended for LoRA training (12 GB+ for larger models and higher resolutions); Apple Silicon (Metal MPS / MLX) accelerates Dataset Studio and supports local FLUX LoRA training via `mflux` (≥24 GB Unified Memory, 32–64 GB recommended)
- **Memory & Storage:** 16 GB+ system RAM and 20 GB+ free SSD space for base models, caches, and isolated Python environments
- **Verified Hardware:** Tested end-to-end on **NVIDIA GeForce RTX 3070 (8 GB)** and **AMD Radeon RX 6700 XT (12 GB)**

### Try It With the Demo Dataset

No dataset of your own yet? Download [`examples/lora_studio_demo_dataset.zip`](./examples/lora_studio_demo_dataset.zip) (14 synthetic images, ~240 KB) and import it on the **Datasets** tab via **Import Collection → Archive (.zip / .tar.gz)**.

The archive mixes clean images across several aspect-ratio buckets with intentionally problematic ones (`*_bad_*`: low resolution, exact and near duplicates, blur, off-center subject), so the gallery, inspector, bucket visualizer, and **Health** checks have something to show right away.

---

## Architecture

This repository is a monorepo managed with `pnpm` workspaces and `uv`:

```text
lora-studio/
├── apps/
│   ├── desktop/          # Tauri v2 (Rust) shell, backend lifecycle & auto-updater
│   └── web/              # React 19 + TypeScript + Vite + Tailwind CSS v4 UI
├── backend/              # FastAPI (Python 3.14) server, dataset workers & runners
└── packages/
    └── shared-types/     # TypeScript API types generated from backend OpenAPI schema
```

---

## Local Development

### Prerequisites

- **Node.js** `26` (`.node-version`) & **pnpm** `12` (`corepack enable`)
- **Python** `3.14+` & **[uv](https://docs.astral.sh/uv/)**
- **Rust** toolchain (for building and running the Tauri desktop shell)

### Quick Start

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Run FastAPI backend + Vite web frontend
pnpm dev

# Or launch the full Tauri desktop app
pnpm dev:app
```

### Workspace Scripts

| Command              | Description                                                          |
| :------------------- | :------------------------------------------------------------------- |
| `pnpm dev`           | Start FastAPI backend and Vite dev server concurrently               |
| `pnpm dev:app`       | Start FastAPI backend alongside the Tauri desktop window             |
| `pnpm gen:types`     | Export backend OpenAPI schema and regenerate `shared-types`          |
| `pnpm check`         | Run `oxlint`, `oxfmt`, TypeScript, Ruff, Clippy, and `pytest` checks |
| `pnpm test:backend`  | Run the Python `pytest` test suite                                   |
| `pnpm build:desktop` | Compile production desktop installers                                |

---

## Roadmap

- [x] End-to-end live training workflows with managed `ostris/ai-toolkit` setup, pre-flight checks, and troubleshooting
- [x] Hardware capability engine with Speed/Quality profiles and Advanced Mode filtering
- [x] Sanitized diagnostic bundle export and pre-filled GitHub Issue reporting
- [x] AMD (ROCm) GPU telemetry and training support
- [x] Expanded base model catalog (SDXL finetunes, FP8 Flux, custom model mode)
- [x] Video LoRA training workflows
- [ ] Multi-language interface support (i18n)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

## License

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.
