#!/usr/bin/env bash
set -euo pipefail

REPO="itsrodio/lora-studio"
INSTALL_DIR="${LORA_STUDIO_DIR:-$HOME/.local/share/lora-studio}"
BIN_DIR="${LORA_STUDIO_BIN_DIR:-$HOME/.local/bin}"
VERSION="${LORA_STUDIO_VERSION:-latest}"

if [ "$VERSION" = "latest" ]; then
  ARCHIVE_URL="https://github.com/${REPO}/releases/latest/download/lora-studio-headless-linux-x86_64.tar.gz"
else
  ARCHIVE_URL="https://github.com/${REPO}/releases/download/${VERSION}/lora-studio-headless-linux-x86_64.tar.gz"
fi

echo "==> Installing LoRA Studio (${VERSION}) into ${INSTALL_DIR}..."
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
echo "==> Done! Run: lora-studio --port 8188"
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  echo "Note: add ${BIN_DIR} to your PATH:"
  echo "  export PATH=\"${BIN_DIR}:\$PATH\""
fi
