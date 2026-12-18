#!/usr/bin/env bash
set -euo pipefail

REPO="itsrodio/lora-studio"
INSTALL_DIR="${LORA_STUDIO_DIR:-$HOME/.local/share/lora-studio}"
BIN_DIR="${LORA_STUDIO_BIN_DIR:-$HOME/.local/bin}"
VERSION="${LORA_STUDIO_VERSION:-latest}"

RAW_OS="$(uname -s)"
if [ "$RAW_OS" != "Linux" ]; then
  echo "Error: headless installer only supports Linux (detected: ${RAW_OS})." >&2
  exit 1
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
    echo "Error: unsupported Linux architecture: ${RAW_ARCH} (supported: x86_64, aarch64)." >&2
    exit 1
    ;;
esac

ARCHIVE_NAME="lora-studio-headless-linux-${ARCH}.tar.gz"
if [ "$VERSION" = "latest" ]; then
  ARCHIVE_URL="https://github.com/${REPO}/releases/latest/download/${ARCHIVE_NAME}"
else
  ARCHIVE_URL="https://github.com/${REPO}/releases/download/${VERSION}/${ARCHIVE_NAME}"
fi

echo "==> Installing LoRA Studio (${VERSION}, linux-${ARCH}) into ${INSTALL_DIR}..."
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

echo "==> Syncing Python environment with bundled uv (${RELEASE_TAG})..."
"$STAGE_DIR/bin/uv" sync --directory "$STAGE_DIR/backend" --locked --no-dev

RELEASE_DIR="${INSTALL_DIR}/releases/${RELEASE_TAG}"
rm -rf "$RELEASE_DIR"
mv "$STAGE_DIR" "$RELEASE_DIR"
trap - EXIT

TMP_LINK="${INSTALL_DIR}/.current.tmp.$$"
ln -sfn "$RELEASE_DIR" "$TMP_LINK"
mv -Tf "$TMP_LINK" "${INSTALL_DIR}/current"

cat > "$BIN_DIR/lora-studio" <<EOF
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="${INSTALL_DIR}"
export LORA_STUDIO_INSTALL_DIR="\${INSTALL_DIR}"
while true; do
  CURRENT="\${INSTALL_DIR}/current"
  if [ ! -d "\${CURRENT}" ]; then
    CURRENT="\${INSTALL_DIR}"
  fi
  export LORA_STUDIO_DIST="\${CURRENT}/dist"
  set +e
  "\${CURRENT}/bin/uv" run --directory "\${CURRENT}/backend" --no-sync backend "\$@"
  rc=\$?
  set -e
  if [ "\$rc" -ne 42 ]; then
    exit "\$rc"
  fi
  echo "==> Restarting LoRA Studio after update..."
done
EOF
chmod +x "$BIN_DIR/lora-studio"

echo ""
echo "==> Done! Start LoRA Studio with:"
echo "  lora-studio                                # http://127.0.0.1:8420"
echo "  lora-studio --host 0.0.0.0 --port 8420     # remote / headless access"
echo "  lora-studio update                         # update headless installation via CLI"
echo "  (Override via --port or LORA_STUDIO_PORT env var)"
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  echo "Note: add ${BIN_DIR} to your PATH:"
  echo "  export PATH=\"${BIN_DIR}:\$PATH\""
fi
