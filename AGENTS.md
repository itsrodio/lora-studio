# AGENTS.md

> [!WARNING]
> Never accept a major tradeoff or start an unsolicited massive refactor just to follow a rule in this file blindly. If a rule conflicts with keeping a change small, safe, and focused, explain the conflict and ask the user first.

## Meta & Language

- Keep this file lean: add rules only for recurring agent mistakes, non-obvious repo invariants, or hazards that linters and CI cannot catch.
- Write all code, comments, documentation, and commit messages in **English**. Respond to the user in **Russian** unless the user switches languages.

## Git Workflow

1. **Never commit directly to `main`.** Never bypass Git hooks (`--no-verify`).
2. **Conventional Branches**: Name working branches `<type>/<short-kebab-description>`, where `<type>` is from `commitlint.config.js` (`feat`, `fix`, `ui`, `refactor`, `perf`, `docs`, `test`, `ci`, `build`, `chore`, `style`, `revert`).
3. **Branch Selection**:
   - If `HEAD` is on `main`, fetch `origin` and branch automatically: `git fetch origin; git checkout -b <type>/<slug> origin/main`.
   - If `HEAD` is already on a non-`main` branch, **ask the user** whether to continue on it or branch off `origin/main` before editing.
4. **Incremental Conventional Commits**:
   - Format: `<type>(<scope>): <concise imperative summary>` (use `ui` for UI/UX refinements grouped under `🎨 UI` in changelog).
   - Commit locally at logical milestones as work stabilizes (core change first, follow-up fixes to it separately; keep pure refactors separate from behavior changes).
5. **Pushing**:
   - Push verified milestone commits to the remote feature branch (`git push -u origin <branch>`, then `git push`), and always push after full `pnpm check` when ready for review.
   - Avoid pushing unverified WIP commits, especially when a PR is already open.
6. **Pull Requests**:
   - **One concern per PR (`squash` + `release-please`)**: PRs are squash-merged, so the PR title becomes the single commit on `main` and the single changelog entry. Do not combine unrelated `feat`, `fix`, or `ui` changes in the same branch/PR, and do not hide a new feature under a `fix(...)` PR title. If a task turns out to span unrelated concerns, stop and propose splitting into separate branches/PRs before editing; reserve multiple commits on one branch for milestones of the same PR concern.
   - **Auto-create PR (`gh pr create`)**: For pure refactors, tests, documentation, CI/build updates, and backend fixes fully verifiable via `pnpm check` that do not alter UI/UX or real-hardware runtime behavior. After full `pnpm check` and `git push`, create the PR automatically with a valid Conventional PR title (`gh pr create --title "<type>(<scope>): <summary>" --body "..."`). Never merge PRs (`gh pr merge` remains forbidden).
   - **Manual Verification Gate (no auto-PR)**: For changes affecting UI/UX, Tauri/desktop behavior, model downloads, hardware preflight, or training pipelines that require manual visual or hardware verification. Push the branch, do **not** run `gh pr create`, and in the final reply provide:
     - a ready-to-copy valid Conventional PR title and brief description;
     - a short manual verification checklist of what to launch and verify in the app before opening the PR.

## Project Gotchas & Invariants

- **Generated API types**: Never edit `packages/shared-types/openapi.json` or `packages/shared-types/src/api.d.ts` by hand. Whenever FastAPI routes or Pydantic schemas change, run `pnpm gen:types` and commit the updated files (CI enforces `git diff --exit-code packages/shared-types/`).
- **Path safety & Windows hazards**: Never pass raw user or request paths to `Path`, `os.path`, or `subprocess`. Always validate and contain them via `backend/src/backend/path_safety.py` (`validate_safe_segment`, `safe_subpath`, `safe_relpath`, `resolve_local_user_path`) — watch for drive-relative paths (`C:foo`), NTFS ADS (`:`), and reserved Windows names (`CON`, `NUL`).
- **Subprocess & ML worker cleanup**: Never kill worker or training subprocesses with bare `proc.terminate()` or `proc.kill()` (leaks child processes on Windows). Always use `terminate_process_tree()`, `clean_subprocess_line()`, and `apply_no_color_env()` from `backend/src/backend/process_utils.py`.
- **ReDoS-safe regexes**: Never run backtracking stdlib `re` on untrusted user regex patterns (e.g., caption find/replace); use linear-time helpers or `regex` with a timeout.
- **Tauri capabilities & desktop lint**: When adding Tauri plugins, FS/URL scopes, or Rust commands, update `apps/desktop/capabilities/default.json` in the same commit. On a clean checkout, `tauri::generate_context!()` requires `apps/web/dist/` before `pnpm run lint:desktop` (run `pnpm run build:web` first).
- **No type suppressions**: Never use `as any`, `@ts-ignore`, `@ts-expect-error`, or `# type: ignore` to silence type errors. Fix the underlying types or regenerate OpenAPI types.
- **Windows PowerShell 5.1**: Terminal commands run in PowerShell 5.1 — use `;` and check `$LASTEXITCODE` instead of `&&` / `||`.

## Modularity

- Target **~300 lines** for new source files (**~500 lines** hard ceiling), excluding generated files (`packages/shared-types/*`, lockfiles) and vendored `apps/web/src/components/ui/*`.
- When modifying an existing large file, extract **only** the new self-contained subcomponent, hook, or helper you are adding — never rewrite unrelated parts of the file unless asked.
- If a task mixes unrelated concerns or requires broad architectural changes, propose a split (separate branches/PRs for unrelated concerns; sequential commits only for slices of one concern) before editing.

## Testing & Verification

- **Prove regression tests fail without the fix**: Every backend bug fix requires a `pytest` regression test that fails when the fix is absent/reverted and passes with it. Verify that failure explicitly so no-op tests are never committed.
- Backend features and behavioral changes require `pytest` coverage in `backend/tests/`. Frontend changes require `pnpm run typecheck` and `pnpm run build:web`.
- Run targeted checks before each milestone commit (`lint`, `fmt:check`, `typecheck`, `build:web` for web; `lint:backend`, `fmt:backend:check`, `test:backend` + `gen:types` if API changed for backend; `fmt:desktop:check`, `lint:desktop` for desktop), and run full `pnpm check` before marking a branch ready.

## Workspace Skills

- Use `.agents/skills/review-branch/SKILL.md` (`review-branch`) before final push / PR readiness to audit `git diff origin/main...HEAD`.
- Use `.agents/skills/split-feature/SKILL.md` (`split-feature`) when refactoring or decomposing oversized frontend components or backend modules.

## Protected Zones (Ask Before Touching)

- **Release, versioning & CI**: `release-please-config.json`, `.release-please-manifest.json`, `CHANGELOG.md`, `.github/workflows/*`, and version fields bumped by `release-please`.
- **Destructive Git & PR actions**: `git push --force`, `git reset --hard`, `git clean -fd`, rebasing or amending already-pushed commits, merging PRs (`gh pr merge`) or branches, and running `gh pr create` for Manual Verification Gate tasks.
