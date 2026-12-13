from __future__ import annotations

import json
import sys
from pathlib import Path

from backend.app import create_app


def main() -> None:
    output_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("openapi.json")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    app = create_app()
    schema = app.openapi()
    output_path.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote OpenAPI schema to {output_path}")


if __name__ == "__main__":
    main()
