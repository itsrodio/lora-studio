from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from backend.app import create_app


def _normalize_json_numbers(value: Any) -> Any:
    """Convert whole-number floats to int so output matches Node's JSON.stringify."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: _normalize_json_numbers(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_normalize_json_numbers(v) for v in value]
    return value


def main() -> None:
    output_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("openapi.json")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    app = create_app()
    schema = _normalize_json_numbers(app.openapi())
    output_path.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote OpenAPI schema to {output_path}")


if __name__ == "__main__":
    main()
