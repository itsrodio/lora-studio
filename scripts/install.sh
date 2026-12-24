#!/usr/bin/env bash
set -euo pipefail

REPO="lora-studio/lora-studio"
VERSION="${LORA_STUDIO_VERSION:-latest}"

CUSTOM_INSTALL_DIR=0
if [ -n "${LORA_STUDIO_DIR:-}" ]; then
  CUSTOM_INSTALL_DIR=1
  INSTALL_DIR="${LORA_STUDIO_DIR}"
else
  INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/lora-studio"
fi

if [ -n "${LORA_STUDIO_BIN_DIR:-}" ]; then
  BIN_DIR="${LORA_STUDIO_BIN_DIR}"
elif [ "$(id -u)" -eq 0 ] && { [ -w /usr/local/bin ] || { [ ! -e /usr/local/bin ] && [ -w /usr/local ]; }; }; then
  BIN_DIR="/usr/local/bin"
elif [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then
  BIN_DIR="/usr/local/bin"
else
  BIN_DIR="$HOME/.local/bin"
fi

# Color detection following https://no-color.org/
USE_COLOR=0
if [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != "dumb" ]; then
  if [ -t 1 ] || [ -n "${FORCE_COLOR:-}" ]; then
    USE_COLOR=1
  fi
fi

RESET=""
BOLD=""
DIM=""
CYAN=""
MAGENTA=""
GREEN=""
YELLOW=""
RED=""
if [ "$USE_COLOR" -eq 1 ]; then
  RESET=$'\033[0m'
  BOLD=$'\033[1m'
  DIM=$'\033[2m'
  CYAN=$'\033[36m'
  MAGENTA=$'\033[35m'
  GREEN=$'\033[32m'
  YELLOW=$'\033[33m'
  RED=$'\033[31m'
fi

USE_UNICODE=0
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
  *UTF-8*|*utf-8*|*UTF8*|*utf8*) USE_UNICODE=1 ;;
esac

if [ "$USE_UNICODE" -eq 1 ]; then
  ICON_OK="✓"
  ICON_WARN="!"
  ICON_ERR="✗"
  ICON_ARROW="→"
  DIVIDER="────────────────────────────────────────────────────────────"
else
  ICON_OK="[ok]"
  ICON_WARN="[!]"
  ICON_ERR="[x]"
  ICON_ARROW="->"
  DIVIDER="------------------------------------------------------------"
fi

print_banner() {
  printf '\n'
  if [ "$USE_UNICODE" -eq 1 ]; then
    printf '  %s║   ┌─┐ ╦═╗ ╔═╗%s    %s╔═╗ ┌┬┐ ┬ ┬   ┬ ┬ ┌─┐%s\n' "${BOLD}${CYAN}" "${RESET}" "${BOLD}${MAGENTA}" "${RESET}"
    printf '  %s║   │ │ ╠╦╝ ╠═╣%s    %s╚═╗  │  │ │ ┌─┤ │ │ │%s\n' "${BOLD}${CYAN}" "${RESET}" "${BOLD}${MAGENTA}" "${RESET}"
    printf '  %s╚═╝ └─┘ ╩╚═ ╩ ╩%s    %s╚═╝  ┴  └─┘ └─┘ ┴ └─┘%s\n' "${BOLD}${CYAN}" "${RESET}" "${BOLD}${MAGENTA}" "${RESET}"
    printf '  %sHeadless Linux Installer  ·  github.com/%s%s\n' "${DIM}" "${REPO}" "${RESET}"
  else
    printf '  %s%s%s\n' "${BOLD}${CYAN}" ' _          ___    _     ___ _           _ _' "${RESET}"
    printf '  %s%s%s\n' "${BOLD}${CYAN}" '| |   ___  | _ \  /_\   / __| |_ _  _ __| (_)___' "${RESET}"
    printf '  %s%s%s\n' "${BOLD}${CYAN}" '| |__/ _ \ |   / / _ \  \__ \  _| || / _` | / _ \' "${RESET}"
    printf '  %s%s%s\n' "${BOLD}${CYAN}" '|____\___/ |_|_\/_/ \_\ |___/\__|\_,_\__,_|_\___/' "${RESET}"
    printf '  %sHeadless Linux Installer  -  github.com/%s%s\n' "${DIM}" "${REPO}" "${RESET}"
  fi
  printf '  %s%s%s\n' "${DIM}" "${DIVIDER}" "${RESET}"
}

step() {
  printf '\n%s[%s/%s]%s %s%s%s\n' "${BOLD}${CYAN}" "$1" "$2" "${RESET}" "${BOLD}" "$3" "${RESET}"
}

ok() {
  printf '  %s%s%s %s\n' "${GREEN}" "${ICON_OK}" "${RESET}" "$1"
}

warn() {
  printf '  %s%s %s%s\n' "${YELLOW}" "${ICON_WARN}" "$1" "${RESET}"
}

die() {
  printf '%s%s Error:%s %s\n' "${BOLD}${RED}" "${ICON_ERR}" "${RESET}" "$1" >&2
  exit 1
}

kv() {
  printf '  %s%-10s%s %s\n' "${DIM}" "$1" "${RESET}" "$2"
}

print_banner

RAW_OS="$(uname -s)"
if [ "$RAW_OS" != "Linux" ]; then
  die "Headless installer only supports Linux (detected: ${RAW_OS})."
fi

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64)
    ARCH="x86_64"
    ;;
  aarch64|arm64)
    ARCH="aarch64"
    ;;
  *)
    die "Unsupported Linux architecture: ${RAW_ARCH} (supported: x86_64, aarch64)."
    ;;
esac

if ! command -v tar >/dev/null 2>&1; then
  die "Required command 'tar' was not found in PATH. Install it first (e.g.: apt-get update && apt-get install -y tar)."
fi

DOWNLOADER=""
if command -v curl >/dev/null 2>&1; then
  DOWNLOADER="curl"
elif command -v wget >/dev/null 2>&1; then
  DOWNLOADER="wget"
else
  die "Neither 'curl' nor 'wget' was found in PATH. Install one first (e.g.: apt-get update && apt-get install -y curl ca-certificates)."
fi

download_file() {
  local url="$1"
  local dest="$2"
  local rc=0
  if [ "$DOWNLOADER" = "curl" ]; then
    set +e
    curl -fsSL "$url" -o "$dest"
    rc=$?
    set -e
    if [ "$rc" -eq 60 ] || [ "$rc" -eq 77 ]; then
      die "HTTPS certificate verification failed (curl exit ${rc}). Install CA certificates (e.g.: apt-get update && apt-get install -y ca-certificates)."
    elif [ "$rc" -ne 0 ]; then
      die "Download failed from ${url} (curl exit ${rc})."
    fi
  else
    set +e
    wget -qO "$dest" "$url"
    rc=$?
    set -e
    if [ "$rc" -eq 5 ]; then
      die "HTTPS certificate verification failed (wget exit ${rc}). Install CA certificates (e.g.: apt-get update && apt-get install -y ca-certificates)."
    elif [ "$rc" -ne 0 ]; then
      die "Download failed from ${url} (wget exit ${rc})."
    fi
  fi
}

ARCHIVE_NAME="lora-studio-headless-linux-${ARCH}.tar.gz"
if [ "$VERSION" = "latest" ]; then
  ARCHIVE_URL="https://github.com/${REPO}/releases/latest/download/${ARCHIVE_NAME}"
else
  ARCHIVE_URL="https://github.com/${REPO}/releases/download/${VERSION}/${ARCHIVE_NAME}"
fi

kv "Target" "linux-${ARCH}"
kv "Version" "${VERSION}"
kv "Install" "${INSTALL_DIR}"
kv "Binary" "${BIN_DIR}/lora-studio"

step 1 4 "Downloading and extracting ${ARCHIVE_NAME}..."
mkdir -p "${INSTALL_DIR}/releases" "$BIN_DIR"

STAGE_DIR="$(mktemp -d "${INSTALL_DIR}/releases/.tmp.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

ARCHIVE_FILE="$STAGE_DIR/.bundle.tar.gz"
download_file "$ARCHIVE_URL" "$ARCHIVE_FILE"
tar -xzf "$ARCHIVE_FILE" -C "$STAGE_DIR"
rm -f "$ARCHIVE_FILE"

if [ "$VERSION" = "latest" ]; then
  PKG_VER="$(sed -n 's/^version = "\(.*\)"/\1/p' "$STAGE_DIR/backend/pyproject.toml" | head -n 1 || true)"
  if [ -n "$PKG_VER" ]; then
    RELEASE_TAG="v${PKG_VER}"
  else
    RELEASE_TAG="latest"
  fi
else
  RELEASE_TAG="$VERSION"
fi
ok "Extracted release ${RELEASE_TAG}"

step 2 4 "Syncing Python environment with bundled uv (${RELEASE_TAG})..."
unset VIRTUAL_ENV CONDA_PREFIX CONDA_DEFAULT_ENV PYTHONHOME PYTHONPATH
"$STAGE_DIR/bin/uv" sync --directory "$STAGE_DIR/backend" --locked --no-dev
ok "Python environment ready"

step 3 4 "Activating release ${RELEASE_TAG}..."
RELEASE_DIR="${INSTALL_DIR}/releases/${RELEASE_TAG}"
rm -rf "$RELEASE_DIR"
mv "$STAGE_DIR" "$RELEASE_DIR"
trap - EXIT

TMP_LINK="${INSTALL_DIR}/.current.tmp.$$"
ln -sfn "$RELEASE_DIR" "$TMP_LINK"
mv -Tf "$TMP_LINK" "${INSTALL_DIR}/current"
ok "Activated releases/${RELEASE_TAG} ${ICON_ARROW} current"

step 4 4 "Installing launcher command..."
{
  printf '#!/usr/bin/env bash\n'
  printf 'set -euo pipefail\n'
  printf 'INSTALL_DIR=%q\n' "${INSTALL_DIR}"
} > "$BIN_DIR/lora-studio"
if [ "$CUSTOM_INSTALL_DIR" -eq 1 ]; then
  cat >> "$BIN_DIR/lora-studio" <<'EOF'
export LORA_STUDIO_DATA_DIR="${LORA_STUDIO_DATA_DIR:-${INSTALL_DIR}}"
EOF
fi
cat >> "$BIN_DIR/lora-studio" <<'EOF'
unset VIRTUAL_ENV CONDA_PREFIX CONDA_DEFAULT_ENV PYTHONHOME PYTHONPATH
export LORA_STUDIO_INSTALL_DIR="${INSTALL_DIR}"
while true; do
  CURRENT="${INSTALL_DIR}/current"
  if [ ! -d "${CURRENT}" ]; then
    CURRENT="${INSTALL_DIR}"
  fi
  export LORA_STUDIO_DIST="${CURRENT}/dist"
  export LORA_STUDIO_UV_BIN="${CURRENT}/bin/uv"
  set +e
  "${CURRENT}/bin/uv" run --directory "${CURRENT}/backend" --no-sync backend "$@"
  rc=$?
  set -e
  if [ "$rc" -ne 42 ]; then
    exit "$rc"
  fi
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != "dumb" ]; then
    printf '\033[1;36m==>\033[0m Restarting LoRA Studio after update...\n'
  else
    echo "==> Restarting LoRA Studio after update..."
  fi
done
EOF
chmod +x "$BIN_DIR/lora-studio"
ok "Installed launcher at ${BIN_DIR}/lora-studio"

printf '\n  %s%s%s\n' "${DIM}" "${DIVIDER}" "${RESET}"
printf '  %s%s LoRA Studio (%s) installed successfully!%s\n\n' "${BOLD}${GREEN}" "${ICON_OK}" "${RELEASE_TAG}" "${RESET}"
printf '  %sStart LoRA Studio:%s\n' "${BOLD}" "${RESET}"
printf '    %slora-studio%s                              %s# http://127.0.0.1:8420%s\n' "${CYAN}" "${RESET}" "${DIM}" "${RESET}"
printf '    %slora-studio --host 0.0.0.0 --port 8420%s   %s# remote / headless access%s\n' "${CYAN}" "${RESET}" "${DIM}" "${RESET}"
printf '    %slora-studio update%s                       %s# update headless installation via CLI%s\n' "${CYAN}" "${RESET}" "${DIM}" "${RESET}"
printf '    %slora-studio update --check%s               %s# check for available updates%s\n' "${CYAN}" "${RESET}" "${DIM}" "${RESET}"
printf '  %sOverride via --port / --host or LORA_STUDIO_PORT / LORA_STUDIO_HOST.%s\n' "${DIM}" "${RESET}"

printf '\n  %sCloud GPUs (RunPod / Vast.ai):%s\n' "${BOLD}" "${RESET}"
printf '    %s• Expose TCP/HTTP port 8420 in your pod settings so --host 0.0.0.0 is reachable externally.%s\n' "${DIM}" "${RESET}"
printf '    %s• Or keep ports private via SSH tunnel: %sssh -L 8420:127.0.0.1:8420 <user>@<host>%s\n' "${DIM}" "${CYAN}" "${RESET}"
if [ -d /workspace ] && [ -w /workspace ]; then
  case "$INSTALL_DIR" in
    /workspace|/workspace/*) ;;
    *)
      printf '    %s• Persistent /workspace detected — to store releases & data there, run:%s\n' "${DIM}" "${RESET}"
      printf '      %scurl -fsSL https://github.com/%s/releases/latest/download/install.sh | LORA_STUDIO_DIR=/workspace/lora-studio bash%s\n' "${CYAN}" "${REPO}" "${RESET}"
      ;;
  esac
fi

if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  printf '\n'
  warn "${BIN_DIR} is not in your PATH. Add it with:"
  printf '    %sexport PATH="%s:$PATH"%s\n' "${BOLD}" "${BIN_DIR}" "${RESET}"
else
  RESOLVED_BIN="$(command -v lora-studio 2>/dev/null || true)"
  if [ -n "$RESOLVED_BIN" ] && [ "$RESOLVED_BIN" != "${BIN_DIR}/lora-studio" ]; then
    printf '\n'
    warn "Another 'lora-studio' binary at ${RESOLVED_BIN} shadows ${BIN_DIR}/lora-studio in PATH."
  fi
fi
printf '\n'
