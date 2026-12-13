# LoRA Studio Backend

Local FastAPI server powering LoRA Studio's dataset pipelines, hardware telemetry, and training runners.

## Development

Run the API server locally with auto-reload (via [uv](https://docs.astral.sh/uv/)):

```bash
uv run uvicorn backend:app --reload
```

Export the OpenAPI schema (or run `pnpm gen:types` from the repository root to also regenerate TypeScript types):

```bash
uv run python -m backend.export_openapi ../packages/shared-types/openapi.json
```

Run tests and linters:

```bash
uv run pytest
uv run ruff check .
uv run ruff format --check .
```
