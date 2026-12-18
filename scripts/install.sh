#!/usr/bin/env bash
set -euo pipefail

REPO="itsrodio/lora-studio"
INSTALL_DIR="${LORA_STUDIO_DIR:-$HOME/.local/share/lora-studio}"
BIN_DIR="${LORA_STUDIO_BIN_DIR:-$HOME/.local/bin}"
VERSION="${LORA_STUDIO_VERSION:-latest}"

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

for cmd in curl tar; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    die "Required command '${cmd}' was not found in PATH."
  fi
done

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

curl -fsSL "$ARCHIVE_URL" | tar -xz -C "$STAGE_DIR"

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
cat > "$BIN_DIR/lora-studio" <<EOF
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="${INSTALL_DIR}"
EOF
cat >> "$BIN_DIR/lora-studio" <<'EOF'
export LORA_STUDIO_INSTALL_DIR="${INSTALL_DIR}"
while true; do
  CURRENT="${INSTALL_DIR}/current"
  if [ ! -d "${CURRENT}" ]; then
    CURRENT="${INSTALL_DIR}"
  fi
  export LORA_STUDIO_DIST="${CURRENT}/dist"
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

if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  printf '\n'
  warn "${BIN_DIR} is not in your PATH. Add it with:"
  printf '    %sexport PATH="%s:$PATH"%s\n' "${BOLD}" "${BIN_DIR}" "${RESET}"
fi
printf '\n'
