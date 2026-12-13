<div align="center">

<img src="./apps/desktop/icons/128x128@2x.png" alt="LoRA Studio Logo" width="84" />

# LoRA Studio

**Local-first desktop workspace for preparing image datasets, configuring LoRA training runs, and monitoring hardware utilization.**

[![GitHub Release](https://img.shields.io/github/v/release/itsrodio/lora-studio?style=flat-square&color=blue)](https://github.com/itsrodio/lora-studio/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/itsrodio/lora-studio/ci.yml?style=flat-square&label=build)](https://github.com/itsrodio/lora-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)

[Download Latest Release](https://github.com/itsrodio/lora-studio/releases) · [Report a Bug](https://github.com/itsrodio/lora-studio/issues/new?template=bug_report.yml) · [Request a Feature](https://github.com/itsrodio/lora-studio/issues/new?template=feature_request.yml)

</div>

<!-- Add a screenshot of Dataset Studio when ready:
![LoRA Studio Preview](./docs/preview.png)
-->

> [!IMPORTANT]
> **Early Preview Notice:** **Dataset Studio** and **System Dashboard** are ready for everyday use. **Training Studio** is currently in **Experimental / Preview** — it includes preset-driven YAML generation, live [AI-Toolkit](https://github.com/ostris/ai-toolkit) runner integration, and a built-in **dry-run simulation** mode for validating pipelines without a GPU, and is actively being hardened.

---

## Key Features

### Dataset Studio

- **High-Speed Browsing:** Virtualized gallery, filmstrip navigation, and detailed image/caption inspector.
- **Automated Pipelines:** Background workers for **auto-tagging**, **smart auto-cropping**, **upscaling**, and **duplicate detection**.
- **Resolution Planning:** Interactive aspect-ratio **bucket visualizer** to inspect dataset distribution before training.
- **Flexible I/O:** Import from local folders or archives and export clean, ready-to-train datasets.

### System Dashboard

- **Real-Time Telemetry:** Live monitoring for GPU (VRAM usage, compute utilization, temperature), CPU, RAM, and disk storage.

### Training Studio _(Experimental / Preview)_

- **Preset-Driven Configs:** Structured training configuration and validated YAML export for [AI-Toolkit](https://github.com/ostris/ai-toolkit) workflows.
- **Runner & Simulation:** Supports launching local `ostris/ai-toolkit` runs as well as a built-in **dry-run** mode to test dataset export and telemetry without a GPU.
- **Run Monitoring:** Live log streaming, sample previews, and interactive loss charts.

### Native Desktop Architecture

- **Lightweight & Fast:** Built with **Tauri v2** (Rust) featuring thin installers and built-in auto-updates.
- **Managed Python Runtime:** Isolated local FastAPI backend and ML workers orchestrated via `uv`.

---

## Installation

Pre-built desktop installers are published on the [GitHub Releases](https://github.com/itsrodio/lora-studio/releases) page:

| Platform    | Packages               |
| :---------- | :--------------------- |
| **Windows** | `.exe` (NSIS) · `.msi` |
| **Linux**   | `.deb` · `.AppImage`   |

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

- [ ] Harden end-to-end live training workflows with `ostris/ai-toolkit`
- [ ] Improve auto-detection heuristics and dataset pipeline throughput
- [ ] Multi-language interface support (i18n)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

## License

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.
