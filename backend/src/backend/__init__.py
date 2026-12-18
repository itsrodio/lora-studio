from __future__ import annotations

import argparse
import os
import sys

import uvicorn

from backend.app import app, create_app
from backend.runners.remote.host_discovery import PUBLIC_URL_ENV_VAR
from backend.system.auth import API_TOKEN_ENV_VAR, get_configured_api_token
from backend.system.updater import RESTART_EXIT_CODE, is_restart_requested, run_cli_update

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8420


def parse_cli_args(argv: list[str] | None = None) -> argparse.Namespace:
    args_list = list(sys.argv[1:] if argv is None else argv)
    if args_list and args_list[0] == "update":
        update_parser = argparse.ArgumentParser(
            prog="lora-studio update",
            description="Check or install a LoRA Studio Headless update",
        )
        update_parser.add_argument(
            "--check",
            action="store_true",
            dest="check_only",
            help="Check for updates without downloading or installing",
        )
        parsed = update_parser.parse_args(args_list[1:])
        parsed.command = "update"
        return parsed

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
    parser.add_argument(
        "--token",
        default=None,
        help=f"Bearer API token for remote access (default: {API_TOKEN_ENV_VAR})",
    )
    parser.add_argument(
        "--public-url",
        default=None,
        help=f"Explicit public base URL for client pairing (default: {PUBLIC_URL_ENV_VAR})",
    )
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload (dev only)")
    args = parser.parse_args(args_list)
    args.command = "serve"

    if args.host is None:
        args.host = os.environ.get("LORA_STUDIO_HOST", "").strip() or DEFAULT_HOST

    if args.token is not None:
        cleaned_token = args.token.strip()
        args.token = cleaned_token or None
    else:
        args.token = os.environ.get(API_TOKEN_ENV_VAR, "").strip() or None

    if args.public_url is not None:
        cleaned_public = args.public_url.strip()
        args.public_url = cleaned_public or None
    else:
        args.public_url = os.environ.get(PUBLIC_URL_ENV_VAR, "").strip() or None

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
    if args.command == "update":
        result = run_cli_update(check_only=bool(args.check_only))
        print(result.message)
        raise SystemExit(result.exit_code)

    if args.token:
        os.environ[API_TOKEN_ENV_VAR] = args.token
    if args.public_url:
        os.environ[PUBLIC_URL_ENV_VAR] = args.public_url
    os.environ["LORA_STUDIO_ACTIVE_PORT"] = str(args.port)

    if (
        args.host not in {"127.0.0.1", "localhost", "::1"}
        and not args.token
        and not get_configured_api_token()
    ):
        print(
            f"[LoRA Studio] Warning: listening on {args.host} without --token / "
            "LORA_STUDIO_API_TOKEN. Anyone who can reach port "
            f"{args.port} can access the API.",
            file=sys.stderr,
        )

    uvicorn.run(
        "backend.app:app" if args.reload else app,
        host=args.host,
        port=args.port,
        reload=args.reload,
    )
    if is_restart_requested():
        raise SystemExit(RESTART_EXIT_CODE)


__all__ = ["DEFAULT_HOST", "DEFAULT_PORT", "app", "create_app", "main", "parse_cli_args"]
