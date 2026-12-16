---
name: split-feature
description: >-
  Safely decompose a large legacy component or backend module in LoRA Studio into focused subcomponents, hooks, or domain submodules across small verified commits without changing runtime behavior.
---

# Split Feature

Use this procedure when breaking up oversized files (such as `DatasetStudio.tsx`, `PhotoDetailView.tsx`, `TrainingStudio.tsx`, `SettingsModal.tsx`, or large backend modules).

## 1. Separate Refactors from Behavior Changes

- Keep structural extraction commits strictly behavior-preserving (`refactor(<scope>): ...`).
- Never bundle new features or bug fixes into the same commit as a file split.

## 2. Map Seams Before Editing

Read the target file and classify its responsibilities into discrete extraction seams:

- **Frontend (`apps/web/src/`)**:
  - Pure formatters, validators, and transforms -> local helper module or `apps/web/src/lib/`
  - Stateful side effects, polling, WebSockets, or form/selection orchestration -> custom hook in `apps/web/src/hooks/` or feature-local hook
  - Self-contained dialogs, toolbars, cards, or inspector panels -> feature subcomponents under `apps/web/src/features/<domain>/`
- **Backend (`backend/src/backend/`)**:
  - Domain logic, serialization, filesystem/worker helpers -> cohesive submodule inside `dataset/`, `runners/`, `system/`, or `workers/`
  - Keep FastAPI `router.py` handlers thin.

## 3. Extract One Seam per Commit

Follow a low-risk extraction order:

1. Pure helper functions and types first.
2. Custom hooks / backend domain helpers second.
3. Leaf UI panels / dialogs third, keeping prop interfaces narrow and explicit.

Rules during extraction:

- Preserve existing behavior, keyboard shortcuts, error handling, and cleanup hooks.
- Do not introduce `as any`, `@ts-ignore`, or `# type: ignore` to paper over moved types.
- Target `<= 300` lines per newly extracted file.

## 4. Verify Every Slice Before Committing

Run targeted checks for the touched area before each `refactor(<scope>): ...` commit (PowerShell 5.1):

- **Web**:

  ```powershell
  pnpm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  pnpm run fmt:check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  pnpm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  pnpm run build:web; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```

- **Backend**:

  ```powershell
  pnpm run lint:backend; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  pnpm run fmt:backend:check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  pnpm run test:backend; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```

- If FastAPI routes or Pydantic schemas moved or changed shape, also run `pnpm gen:types` and verify `git diff --exit-code packages/shared-types/` if no API drift was intended.

## 5. Finalize Branch

After all planned slices are committed, run `pnpm check` (and optionally `review-branch`) before pushing.
