# AGENTS.md

Operational guidelines for AI coding agents working in **LoRA Studio**.

## Project Overview & Language

- **LoRA Studio** is a local-first desktop workspace monorepo:
  - `apps/web` — React 19, TypeScript, Vite, Tailwind CSS v4, shadcn / Base UI
  - `apps/desktop` — Tauri v2 (Rust) desktop shell (`src/`, `capabilities/`, `tauri.conf.json`)
  - `backend` — FastAPI (Python 3.14+, managed with `uv`)
  - `packages/shared-types` — OpenAPI schema & generated TypeScript API types
- **Language**: Write all code, comments, documentation, and commit messages in **English**. Respond to the user in **Russian** unless the user switches languages.

## Repository Layout

- `apps/web/src/components/ui/` — vendored/shadcn UI primitives
- `apps/web/src/components/` — shared cross-feature components
- `apps/web/src/features/{dataset,settings,training}/` — domain feature modules
- `apps/web/src/hooks/` & `apps/web/src/lib/` — reusable hooks and client utilities
- `backend/src/backend/` — domain packages (`dataset/`, `runners/`, `system/`, `workers/`), core modules (`app.py`, `config.py`, `db.py`, `path_safety.py`, `process_utils.py`, `export_openapi.py`)
- `backend/tests/` — `pytest` test suite
- `packages/shared-types/` — `openapi.json` and `src/api.d.ts` (**generated**; never edit by hand — run `pnpm gen:types`)

## Git Workflow (Strict)

1. **Never commit directly to `main`.**
2. **Conventional Branches**: Name every working branch `<type>/<short-kebab-description>`, where `<type>` matches `commitlint.config.js`:
   `feat`, `fix`, `ui`, `refactor`, `perf`, `docs`, `test`, `ci`, `build`, `chore`, `style`, `revert`.
3. **Branch Selection**:
   - When `HEAD` is on `main`, fetch `origin` and branch automatically from fresh `origin/main`:
     `git fetch origin && git checkout -b <type>/<slug> origin/main`
   - When `HEAD` is already on a non-`main` branch, **ask the user** whether to continue on the current branch or create a new branch from `origin/main` before making edits.
4. **Incremental Conventional Commits**:
   - Format: `<type>(<scope>): <concise imperative summary>` (enforced by `commitlint` via `lefthook` and parsed by `release-please`).
   - Use `ui` for UI/UX refinements (grouped under `🎨 UI` in `CHANGELOG.md`).
   - Commit at logical milestones as work stabilizes — e.g., core feature commit first, followed by separate commits for fixes, polish, or tests. Keep pure refactors separate from behavior changes when practical.
   - Never bypass Git hooks (`--no-verify`).
5. **Auto-Push to GitHub**:
   - Push every milestone commit immediately to the remote branch (`git push -u origin <branch>` on first push, then `git push`).
6. **Pull Requests**:
   - The user opens and merges PRs manually. Never run `gh pr create`, `gh pr merge`, or merge branches unless explicitly instructed.

## Task Decomposition

- Break non-trivial tasks into small, reviewable steps before editing.
- If a request mixes unrelated concerns or requires large cross-cutting architectural changes, propose a clear split (sequential milestone commits or separate branches) and confirm with the user before proceeding.
- Finish and verify each sub-unit cleanly before moving to the next.

## Code Structure & Modularity

- **File size discipline**: Target **~300 lines** max per source file (soft guideline) and **~500 lines** hard cap. Never write 1000-line monoliths.
  - **Exceptions**: generated files (`packages/shared-types/src/api.d.ts`, `packages/shared-types/openapi.json`, lockfiles) and vendored UI primitives (`apps/web/src/components/ui/*`).
- **Refactor when touching large files**: If you need to add logic to a file already near or above ~300–500 lines, extract cohesive helpers, subcomponents, or submodules first rather than growing it further.
- **Backend architecture**: Keep FastAPI route handlers thin; place business logic inside domain packages (`dataset/`, `runners/`, `system/`, `workers/`). Reuse existing shared helpers (`path_safety.py`, `process_utils.py`, `db.py`, `config.py`) instead of reimplementing path validation, process management, or DB access.
- **Frontend architecture**: Split complex views into focused feature components, custom hooks (`hooks/`), and pure utilities (`lib/`). Compose existing primitives from `components/ui/` and shared `components/` rather than duplicating UI or state logic.
- **DRY & clarity**: Extract shared helpers when two places need the same logic; prefer small single-purpose functions with early returns and shallow nesting.

## Verification, Testing & Commands

- **API schema sync**: Whenever backend Pydantic schemas or FastAPI routes change, run `pnpm gen:types` and include the updated `packages/shared-types/` files in the commit.
- **Testing bar**:
  - **Backend**: Every new feature, behavioral change, or bug fix requires adding or updating `pytest` tests in `backend/tests/`.
  - **Frontend**: Changes must pass `pnpm run typecheck` and `pnpm run build:web` (and be visually verified in the running app when changing non-trivial UI flows).
- **Check cadence**:
  - **Before each milestone commit**, run targeted checks for the areas touched:
    - Web (`apps/web`, `packages/shared-types`): `pnpm run lint`, `pnpm run fmt:check`, `pnpm run typecheck`, `pnpm run build:web`
    - Backend (`backend`): `pnpm run lint:backend`, `pnpm run fmt:backend:check`, `pnpm run test:backend` (plus `pnpm gen:types` if API changed)
    - Desktop (`apps/desktop`): `pnpm run fmt:desktop:check`, `pnpm run lint:desktop`
  - **Before marking a branch ready / final push**, run the full suite: `pnpm check`.
- Note on Windows PowerShell 5.1: use `;` and check `$LASTEXITCODE` instead of `&&` / `||`.

## Protected Zones (Ask Before Touching)

Do **not** modify or execute the following without explicit user approval:

- **Release, versioning & CI**: `release-please-config.json`, `.release-please-manifest.json`, `CHANGELOG.md`, `.github/workflows/*`, and version fields bumped by `release-please`.
- **Destructive Git & PR actions**: `git push --force`, `git reset --hard`, `git clean -fd`, rebasing or amending already-pushed commits, and creating or merging GitHub PRs.
