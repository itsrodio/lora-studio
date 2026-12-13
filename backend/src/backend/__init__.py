from __future__ import annotations

import argparse

import uvicorn

from backend.app import app, create_app


def main() -> None:
    parser = argparse.ArgumentParser(description="LoRA Studio backend server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Bind port (default: 8000)")
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload (dev only)")
    args = parser.parse_args()

    uvicorn.run(
        "backend.app:app" if args.reload else app,
        host=args.host,
        port=args.port,
        reload=args.reload,
    )


__all__ = ["app", "create_app", "main"]
