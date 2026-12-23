#!/bin/sh
set -eu

REPO_URL="https://github.com/Ethaniko/monitify.git"
INSTALL_DIR="/usr/local/lib/monitify"
BIN_LINK="/usr/local/bin/monitify"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 24 is required. Install Node 24 first: https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Error: Node.js >= 24 is required (found $(node -v))." >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required to install monitify." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Downloading monitify..."
git clone --depth 1 --quiet "$REPO_URL" "$TMP_DIR/monitify"

rm -rf "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR"
cp -r "$TMP_DIR/monitify/cli/bin" "$INSTALL_DIR/bin"
cp -r "$TMP_DIR/monitify/cli/src" "$INSTALL_DIR/src"
cp "$TMP_DIR/monitify/cli/package.json" "$INSTALL_DIR/package.json"
chmod 0755 "$INSTALL_DIR/bin/monitify.js"

ln -sf "$INSTALL_DIR/bin/monitify.js" "$BIN_LINK"

echo "Installed monitify v$("$BIN_LINK" --version) to $BIN_LINK"
echo "Run: monitify help"
