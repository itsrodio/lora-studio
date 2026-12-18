from __future__ import annotations

import argparse
import os

import uvicorn

from backend.app import app, create_app

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8420


def parse_cli_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="LoRA Studio backend server")
    parser.add_argument(
        "--host",
        default=None,
        help=f"Bind host (default: LORA_STUDIO_HOST or {DEFAULT_HOST})",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help=f"Bind port (default: LORA_STUDIO_PORT or {DEFAULT_PORT})",
    )
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload (dev only)")
    args = parser.parse_args(argv)

    if args.host is None:
        args.host = os.environ.get("LORA_STUDIO_HOST", "").strip() or DEFAULT_HOST

    if args.port is None:
        raw_port = os.environ.get("LORA_STUDIO_PORT", "").strip()
        if raw_port:
            try:
                args.port = int(raw_port)
            except ValueError:
                parser.error(f"Invalid LORA_STUDIO_PORT value: {raw_port!r}")
        else:
            args.port = DEFAULT_PORT

    if not 1 <= args.port <= 65535:
        parser.error(f"Port must be between 1 and 65535 (got {args.port}).")

    return args


def main(argv: list[str] | None = None) -> None:
    args = parse_cli_args(argv)

    uvicorn.run(
        "backend.app:app" if args.reload else app,
        host=args.host,
        port=args.port,
        reload=args.reload,
    )


__all__ = ["DEFAULT_HOST", "DEFAULT_PORT", "app", "create_app", "main", "parse_cli_args"]
