<div align="center">

<img src="./apps/desktop/icons/128x128@2x.png" alt="LoRA Studio Logo" width="84" />

# LoRA Studio

**Local-first desktop & headless workspace for preparing image and video datasets, training LoRA models locally or on remote GPUs, and monitoring hardware utilization.**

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

### Projects Hub & 4-Step Studio Workflow

- **Projects Hub:** Manage Image and Video LoRA projects with modality filtering, project pinning, search, status badges, and project-level trigger words.
- **Guided 4-Step Flow:** Move cleanly through **1. Data → 2. Prepare → 3. Train → 4. Test / Export** in a streamlined workspace with modality-accented theming.

### Image & Video Dataset Studio

- **High-Speed Browsing & Unified Detail View:** Virtualized image gallery and hover-scrubbing video gallery, unified photo/video detail view with filmstrip navigation, custom studio video player, before/after comparison, and caption/metadata inspector.
- **Image Preparation Pipeline:** Guided preparation pipeline and background workers for **auto-tagging & captioning** (WD14 v3, Florence-2, Qwen2.5-VL, JoyCaption Beta One — with Apple Silicon MLX acceleration), **smart auto-cropping** (ONNX YOLO face/person detection with framing presets), **batch upscaling & compare studio** (Nomos8k, LSDIR, AnimeSharp, HAT, DAT with shared presets and auto-scale), and **duplicate detection**.
- **Video Preparation Pipeline:** FFmpeg clip ingestion, **clip trim controls**, **scene splitting**, **FPS resampling**, **keyframe extraction**, **video health checks**, and **multi-frame video captioning** (Qwen2.5-VL).
- **Resolution Planning & Flexible I/O:** Interactive aspect-ratio **bucket visualizer**, dataset health diagnostics, import from local folders or archives (`.zip` / `.tar.gz`, plus drag & drop), and ready-to-train dataset export.

### Training Studio & Evaluation

- **Multi-Backend Training Engines:** One-click managed installation and health verification of [ostris/ai-toolkit](https://github.com/ostris/ai-toolkit) (NVIDIA CUDA & AMD ROCm inside an isolated `uv` Python environment at `engines/ai-toolkit/.venv`), native **Apple Silicon MLX** FLUX training via `mflux`, and **Remote Headless GPU** offloading with 1-click pairing.
- **3-Layer Declarative Model Catalog:** Bundled image models (**FLUX.1-dev / FP8 / schnell**, **SDXL** & finetunes — Pony Diffusion V6 XL, Illustrious XL, Juggernaut XL v9, RealVisXL V5.0 — **SD 3.5 Medium / Large**, **SD 1.5**) and video models (**Wan 2.1 T2V 1.3B / 14B**, **LTX-Video 2B**, **HunyuanVideo 13B**), optional remote catalog sync from [`lora-studio-registry`](https://github.com/lora-studio/lora-studio-registry), local custom JSON model packs, plus a **Custom Model** mode for local `.safetensors` checkpoints, Diffusers folders, or Hugging Face repos.
- **Model-Aware Presets & Pre-Flight Checks:** Task presets for image (_Quick Test_, _Character / Object_, _Style / Aesthetic_, _Max Quality_) and video (_Fast Draft_, _Balanced Motion_, _High Coherence_) adapted to model memory profiles and detected VRAM (with an optional **Advanced Mode** toggle in Settings), caption-style mismatch warnings, gated Hugging Face repo checks, local cache detection, and validated YAML generation (plus a **dry-run** verification mode).
- **Live Monitoring & Checkpoint Comparison:** Persistent `train.log` files, live SSE log streaming, interactive loss charts, configurable in-training sample previews, **post-training checkpoint comparison grids**, graceful stop/resume, and `.safetensors` artifact export.
- **Actionable Troubleshooting:** Automatic failure classification (CUDA/RAM OOM, gated HF repos, rate limits, disk space, missing dependencies) with guided recovery actions.

### Hardware Telemetry, Remote GPUs & Diagnostics

- **Live Hardware Bar & Diagnostics Drawer:** Real-time GPU telemetry (VRAM usage, compute utilization, temperature, power) for NVIDIA, AMD (Windows & Linux), Apple Silicon, and paired Remote GPUs, alongside CPU, RAM, and ML engine readiness.
- **Diagnostic Bundles & Opt-In Compatibility Matrix:** Export an anonymized `.zip` diagnostic bundle, open pre-filled GitHub Bug Reports with tokens, user paths, IPs, and prompts automatically redacted, or share an opt-in anonymized training run report to the community [Hardware Compatibility Matrix](https://github.com/lora-studio/lora-studio-registry) (`lora-studio-registry`).

### Native Desktop & Headless Architecture

- **Lightweight Desktop App:** Built with **Tauri v2** (Rust) featuring thin installers and structured in-app auto-updates (changelog, download size, and active-task guard).
- **Managed Python Runtime & Remote Pairing:** Isolated local FastAPI backend and ML workers orchestrated via `uv`, or pair the desktop client with a token-authenticated headless Linux server (`HttpOnly` cookie unlock in WebUI).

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
  lora-studio --host 0.0.0.0 --port 8420   # expose headless API/UI (auto-detects RunPod, Vast.ai, HF Spaces, Tailscale URLs)
  lora-studio update                       # atomic self-update to the latest release
  ```

- **1-click Remote GPU pairing:** Connect your local desktop client directly from **Settings → Remote GPU** using the pairing token from the headless host (in addition to direct token-protected WebUI access).

- **Private SSH tunnel (no public ports):** Forward port `8420` over SSH and connect your local Desktop client to `http://127.0.0.1:8420`:

  ```bash
  ssh -L 8420:127.0.0.1:8420 <user>@<host>
  ```

### System Requirements

- **OS:** Windows 10/11 (64-bit), Linux (`x86_64` / `aarch64` headless), or macOS 14+ (Apple Silicon M1–M4+)
- **GPU:** NVIDIA (CUDA) or AMD (ROCm) with **8 GB+ VRAM** for SD 1.5 / SDXL, **12 GB+ VRAM** for FLUX / SD 3.5 Large / Wan 2.1 1.3B / LTX-Video 2B, and **24 GB+ VRAM** for Wan 2.1 14B / HunyuanVideo 13B; Apple Silicon (Metal MPS / MLX) accelerates Dataset Studio and supports local FLUX LoRA training via `mflux` (≥24 GB Unified Memory, 32–64 GB recommended)
- **Memory & Storage:** 16 GB+ system RAM and 20 GB+ free SSD space for base models, caches, and isolated Python environments
- **Verified Hardware:** Tested end-to-end on **NVIDIA GeForce RTX 3070 (8 GB)** and **AMD Radeon RX 6700 XT (12 GB)**

### Try It With the Demo Dataset

No dataset of your own yet? Download [`examples/lora_studio_demo_dataset.zip`](./examples/lora_studio_demo_dataset.zip) (14 synthetic images, ~240 KB) and import it on the **Projects** screen via **Import Collection → Archive (.zip / .tar.gz)** (or drag and drop the `.zip` onto the window).

The archive mixes clean images across several aspect-ratio buckets with intentionally problematic ones (`*_bad_*`: low resolution, exact and near duplicates, blur, off-center subject), so the gallery, inspector, bucket visualizer, guided **Prepare** pipeline, and **Health** checks have something to show right away.

---

## Architecture

This repository is a monorepo managed with `pnpm` workspaces and `uv`:

```text
lora-studio/
├── apps/
│   ├── desktop/          # Tauri v2 (Rust) shell, backend lifecycle & auto-updater
│   └── web/              # React 19 + TypeScript + Vite + Tailwind CSS v4 UI
├── backend/              # FastAPI (Python 3.14) server, dataset workers & training runners
├── packages/
│   └── shared-types/     # TypeScript API types generated from backend OpenAPI schema
└── scripts/              # Headless Linux installer (install.sh)
```

---

## Local Development

### Prerequisites

- **Node.js** `26` (`.node-version`) & **pnpm** `12` (`corepack enable`)
- **Python** `3.14+` & **[uv](https://docs.astral.sh/uv/)**
- **Rust** `1.92+` toolchain (for building and running the Tauri desktop shell)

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

- [x] Multi-backend training workflows: managed `ostris/ai-toolkit`, Apple Silicon `mflux`, and Remote Headless GPU runner with 1-click pairing
- [x] Model-aware training presets and 3-layer declarative model catalog with optional remote sync (`lora-studio-registry`)
- [x] Video LoRA preparation (FFmpeg ingestion, scene split, FPS resample, keyframe extraction, captioning) and training for Wan 2.1, LTX-Video, and HunyuanVideo
- [x] Post-training checkpoint comparison grids and configurable in-training preview modes
- [x] AMD (ROCm) and Apple Silicon (Metal MPS / MLX) telemetry and training support
- [x] Sanitized diagnostic bundles, pre-filled GitHub Issue reporting, and opt-in Hardware Compatibility Matrix reports
- [ ] Multi-language interface support (i18n)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

## License

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.
