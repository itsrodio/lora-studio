from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

from backend.config import get_data_dir

_HF_TOKEN_RE = re.compile(r"\bhf_[A-Za-z0-9_-]{6,}\b")
_LSR_TOKEN_RE = re.compile(r"\blsr_[A-Za-z0-9_-]{8,}\b")
_PAIRING_CODE_RE = re.compile(r"\blorastudio-remote:v1:[A-Za-z0-9_=-]+\b")
_BEARER_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE)
_API_TOKEN_ENV_RE = re.compile(r"\b(LORA_STUDIO_API_TOKEN\s*=\s*)([^\s\"']+)")
_QUERY_TOKEN_RE = re.compile(r"(?<=[?&]token=)[^&\s\"']+", re.IGNORECASE)
_REQ_ID_RE = re.compile(r"\(Request ID:[^)]{1,160}\)\s*", re.IGNORECASE)
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_WIN_USER_PATH_RE = re.compile(r"([A-Za-z]:\\Users\\)([^\\/\s\"'<>|]+)", re.IGNORECASE)
_WIN_USER_FWD_RE = re.compile(r"([A-Za-z]:/Users/)([^\\/\s\"'<>|]+)", re.IGNORECASE)
_POSIX_HOME_RE = re.compile(r"(/(?:home|Users)/)([^/\s\"'<>|]+)")

_REDACTED_ITEMS: tuple[str, ...] = (
    "Hugging Face tokens & auth headers",
    "Local user paths & OS usernames",
    "IP addresses & Hub request IDs",
    "Trigger words & sample prompts",
)


def _replace_ipv4(match: re.Match[str]) -> str:
    ip = match.group(0)
    if ip in {"127.0.0.1", "0.0.0.0"}:
        return ip
    return "<redacted-ip>"


def sanitize_diagnostic_text(text: str) -> str:
    """Scrub tokens, local user paths, usernames, IPs, and request IDs from diagnostic text."""
    if not text:
        return ""

    out = _HF_TOKEN_RE.sub("hf_<redacted>", text)
    out = _LSR_TOKEN_RE.sub("lsr_<redacted>", out)
    out = _PAIRING_CODE_RE.sub("lorastudio-remote:v1:<redacted>", out)
    out = _BEARER_RE.sub("Bearer <redacted>", out)
    out = _API_TOKEN_ENV_RE.sub(r"\1<redacted>", out)
    out = _QUERY_TOKEN_RE.sub("<redacted>", out)
    out = _REQ_ID_RE.sub("", out)
    out = _IPV4_RE.sub(_replace_ipv4, out)

    # Replace exact app data dir and home dir (native + forward-slash variants)
    replacements: list[tuple[str, str]] = []
    for raw_path, placeholder in ((get_data_dir(), "<DATA_DIR>"), (Path.home(), "<USER_HOME>")):
        raw_str = str(raw_path)
        fwd_str = raw_str.replace("\\", "/")
        replacements.append((raw_str, placeholder))
        if fwd_str != raw_str:
            replacements.append((fwd_str, placeholder))

    flags = re.IGNORECASE if sys.platform == "win32" else 0
    for needle, placeholder in sorted(replacements, key=lambda pair: len(pair[0]), reverse=True):
        if needle and len(needle) > 3:
            out = re.sub(re.escape(needle), placeholder, out, flags=flags)

    out = _WIN_USER_PATH_RE.sub(r"\1<user>", out)
    out = _WIN_USER_FWD_RE.sub(r"\1<user>", out)
    out = _POSIX_HOME_RE.sub(r"\1<user>", out)
    return out


def sanitize_training_yaml(raw_yaml: str) -> str:
    """Scrub local paths, trigger words, and personal prompts from generated ai-toolkit YAML."""
    if not raw_yaml.strip():
        return ""
    try:
        parsed = yaml.safe_load(raw_yaml)
    except Exception:
        return sanitize_diagnostic_text(raw_yaml)

    if isinstance(parsed, dict):
        config_block = parsed.get("config")
        if isinstance(config_block, dict):
            processes = config_block.get("process")
            if isinstance(processes, list):
                for proc in processes:
                    if not isinstance(proc, dict):
                        continue
                    if proc.get("trigger_word"):
                        proc["trigger_word"] = "<redacted>"
                    sample = proc.get("sample")
                    if isinstance(sample, dict):
                        prompts = sample.get("prompts")
                        if isinstance(prompts, list) and prompts:
                            sample["prompts"] = [f"<{len(prompts)} prompt(s) redacted>"]
                        if sample.get("neg"):
                            sample["neg"] = "<redacted>"
        rendered = yaml.safe_dump(parsed, sort_keys=False, allow_unicode=True)
        return sanitize_diagnostic_text(rendered)

    return sanitize_diagnostic_text(raw_yaml)
