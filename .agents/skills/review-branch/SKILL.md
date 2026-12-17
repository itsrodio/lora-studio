---
name: review-branch
description: >-
  Audit the current branch diff against origin/main for LoRA Studio-specific bugs, security hazards, OpenAPI drift, process leaks, and missing regression proofs before pushing or opening a pull request.
---

# Review Branch

Run a fresh-eyes pre-PR audit on the current working branch before final push.

## 1. Gather Branch Context

In PowerShell 5.1 (use `;` and check `$LASTEXITCODE`):

```powershell
git fetch origin
git status --short
git log origin/main..HEAD --oneline
git diff --stat origin/main...HEAD
git diff origin/main...HEAD
```

## 2. Audit LoRA Studio Hazards

Check every changed file against these project-specific failure modes:

- **Path safety & Windows edge cases**: Any new path handling in `backend/` must route through `backend/src/backend/path_safety.py` (`validate_safe_segment`, `safe_subpath`, `safe_relpath`, `resolve_local_user_path`). Reject `..`, drive-relative paths (`C:foo`), NTFS ADS (`:`), and reserved Windows names (`CON`, `NUL`).
- **Worker & subprocess cleanup**: New subprocess or ML worker lifecycle code must use `terminate_process_tree()`, `clean_subprocess_line()`, and `apply_no_color_env()` from `backend/src/backend/process_utils.py` — never bare `proc.terminate()` or `proc.kill()`.
- **ReDoS-safe regexes**: User-supplied patterns (caption find/replace, filters) must not execute unbounded stdlib `re` backtracking.
- **OpenAPI / TypeScript drift**: If any FastAPI route or Pydantic schema changed, verify `packages/shared-types/openapi.json` and `packages/shared-types/src/api.d.ts` were regenerated via `pnpm gen:types` and committed.
- **Tauri capabilities sync**: If Rust commands, plugins, or FS/URL scopes changed in `apps/desktop/`, verify `apps/desktop/capabilities/default.json` was updated in the same commit.
- **Type suppressions**: Reject any newly introduced `as any`, `@ts-ignore`, `@ts-expect-error`, or `# type: ignore`.
- **UI lifecycle races**: Check `useEffect` cleanups, WebSocket/SSE teardown, and stale async callbacks in `apps/web/` (especially when modifying `DatasetStudio.tsx`, `PhotoDetailView.tsx`, `TrainingStudio.tsx`, or `SettingsModal.tsx`).
- **Scope & legacy files**: Confirm no unrelated rewrites crept into legacy large files.
- **PR scope & changelog hygiene**: Inspect `git log origin/main..HEAD --oneline` and the proposed PR title. Because PRs are squash-merged for `release-please`, flag as **Should fix** if the branch mixes unrelated `feat`/`fix`/`ui` changes or if the PR title `type(scope)` misclassifies the main user-facing change (e.g., a new feature under `fix(...)`), and recommend splitting into separate PRs or correcting the PR type.
- **Regression test proof**: For bug fixes, verify a `pytest` regression test exists and would fail if the fix were reverted.
- **Protected zones**: Confirm no unapproved edits to `release-please-config.json`, `.release-please-manifest.json`, `CHANGELOG.md`, or `.github/workflows/*`.

## 3. Run Full Verification

Ensure `apps/web/dist/` exists for Tauri context macros, then run the full suite:

```powershell
pnpm run build:web; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

## 4. Report Findings

Group findings by severity with clickable `file://` links to exact lines:

- **Blocker**: Must fix before pushing / opening PR.
- **Should fix**: Real risk or missing verification.
- **Nit**: Optional polish.

If clean, confirm `pnpm check` passed and the branch is ready to push.
