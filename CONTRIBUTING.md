# Contributing to LoRA Studio

Thank you for your interest in contributing to **LoRA Studio**!

## Prerequisites

- **Node.js** `26` (see `.node-version`) & **pnpm** `12` (`corepack enable`)
- **Python** `3.14+` & **[uv](https://docs.astral.sh/uv/)**
- **Rust** toolchain (`1.92+` for the Tauri v2 desktop app)

## Getting Started

1. Fork and clone the repository.
2. Install workspace dependencies and Git hooks (`lefthook` is installed automatically via `prepare`):

   ```bash
   pnpm install
   ```

3. Start the development servers:

   ```bash
   # FastAPI backend + Vite web UI
   pnpm dev

   # Or FastAPI backend + Tauri desktop shell
   pnpm dev:app
   ```

## Code Style & Quality Checks

This repository uses strict automated checks enforced by `lefthook` and CI:

- **Frontend / TypeScript:** `oxlint` and `oxfmt`
- **Backend / Python:** `ruff` (lint + format) and `pytest`
- **Desktop / Rust:** `cargo fmt` and `cargo clippy --all-targets -- -D warnings`

If you modify backend Pydantic schemas or FastAPI routes, regenerate the OpenAPI schema and shared TypeScript types:

```bash
pnpm gen:types
```

Before opening a pull request, run the full check suite:

```bash
pnpm check
```

## Commit Messages

Commits are validated by `commitlint` using [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: ...` — new features (triggers minor version bump)
- `fix: ...` — bug fixes (triggers patch version bump)
- `ui: ...` — UI and UX refinements (shown under 🎨 UI in the changelog)
- `docs: ...` — documentation updates
- `refactor: ...` — code refactoring without behavior changes
- `perf: ...` — performance improvements
- `test: ...` — adding or updating tests
- `chore: ...` / `ci: ...` / `build: ...` — maintenance and tooling

## Pull Requests

1. Create a focused branch from `main`.
2. Ensure `pnpm check` passes locally.
3. Open a pull request with a clear description of the change and screenshots for UI updates.
