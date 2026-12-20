from __future__ import annotations

import json

import pytest

from backend.export_openapi import serialize_schema


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (1e-5, "0.00001"),
        (1e-6, "0.000001"),
        (1e-7, "1e-7"),
        (1.5e-7, "1.5e-7"),
        (1e-4, "0.0001"),
        (1e20, "100000000000000000000"),
        (1e21, "1e+21"),
        (1.5e21, "1.5e+21"),
        (1.0, "1"),
        (-1e-5, "-0.00001"),
    ],
)
def test_serialize_schema_formats_numbers_like_json_stringify(value: float, expected: str) -> None:
    output = serialize_schema({"value": value})
    assert output == f'{{\n  "value": {expected}\n}}\n'


def test_serialize_schema_formats_openapi_float_bounds_like_json_stringify() -> None:
    output = serialize_schema({"minimum": 1e-5, "maximum": 1.0})
    assert json.loads(output) == {"minimum": 0.00001, "maximum": 1}
    assert '"minimum": 0.00001' in output
    assert '"maximum": 1' in output
