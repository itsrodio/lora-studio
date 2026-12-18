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
mkdir -p "$INSTALL_DIR" "$BIN_DIR"

curl -fsSL "$ARCHIVE_URL" | tar -xz -C "$INSTALL_DIR"

echo "==> Syncing Python environment with bundled uv..."
"$INSTALL_DIR/bin/uv" sync --directory "$INSTALL_DIR/backend" --locked --no-dev

cat > "$BIN_DIR/lora-studio" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export LORA_STUDIO_DIST="${INSTALL_DIR}/dist"
exec "${INSTALL_DIR}/bin/uv" run --directory "${INSTALL_DIR}/backend" --no-sync backend "\$@"
EOF
chmod +x "$BIN_DIR/lora-studio"

echo ""
echo "==> Done! Start LoRA Studio with:"
echo "  lora-studio                                # http://127.0.0.1:8420"
echo "  lora-studio --host 0.0.0.0 --port 8420     # remote / headless access"
echo "  (Override via --port or LORA_STUDIO_PORT env var)"
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  echo "Note: add ${BIN_DIR} to your PATH:"
  echo "  export PATH=\"${BIN_DIR}:\$PATH\""
fi
