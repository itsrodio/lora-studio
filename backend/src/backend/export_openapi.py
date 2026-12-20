from __future__ import annotations

import json
import math
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

from backend.app import create_app


def _normalize_json_numbers(value: Any) -> Any:
    """Convert whole-number floats to int so output matches Node's JSON.stringify."""
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e21:
        return int(value)
    if isinstance(value, dict):
        return {k: _normalize_json_numbers(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_normalize_json_numbers(v) for v in value]
    return value


def _format_js_float(value: float) -> str:
    """Format a float like JavaScript's JSON.stringify (ECMAScript Number::toString)."""
    if not math.isfinite(value):
        return "null"
    if value == 0:
        return "0"
    text = repr(value).lower()
    if "e" not in text:
        return text
    mantissa, exponent_text = text.split("e")
    exponent = int(exponent_text)
    # ECMAScript uses fixed notation for 1e-6 <= |value| < 1e21.
    if -6 <= exponent < 21:
        return format(Decimal(text), "f")
    sign = "+" if exponent >= 0 else "-"
    return f"{mantissa}e{sign}{abs(exponent)}"


class _JsNumberEncoder(json.JSONEncoder):
    """JSON encoder whose float output matches Node's JSON.stringify."""

    def iterencode(self, o: Any, _one_shot: bool = False) -> Any:
        markers = {} if self.check_circular else None
        encoder = (
            json.encoder.encode_basestring_ascii
            if self.ensure_ascii
            else json.encoder.encode_basestring
        )
        if self.indent is None or isinstance(self.indent, str):
            indent = self.indent
        else:
            indent = " " * self.indent
        iterencode = json.encoder._make_iterencode(
            markers,
            self.default,
            encoder,
            indent,
            _format_js_float,
            self.key_separator,
            self.item_separator,
            self.sort_keys,
            self.skipkeys,
            False,
        )
        return iterencode(o, 0)


def serialize_schema(schema: dict[str, Any]) -> str:
    normalized = _normalize_json_numbers(schema)
    return json.dumps(normalized, indent=2, cls=_JsNumberEncoder) + "\n"


def main() -> None:
    output_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("openapi.json")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    app = create_app()
    schema = app.openapi()
    output_path.write_text(serialize_schema(schema), encoding="utf-8", newline="\n")
    print(f"Wrote OpenAPI schema to {output_path}")


if __name__ == "__main__":
    main()
