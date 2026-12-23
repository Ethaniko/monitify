#!/bin/sh
set -eu

REPO_URL="https://github.com/Ethaniko/monitify.git"
INSTALL_DIR="/usr/local/lib/monitify"
BIN_LINK="/usr/local/bin/monitify"

need_node24() {
  if ! command -v node >/dev/null 2>&1; then
    return 0
  fi
  major="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  [ "$major" -lt 24 ]
}

install_node24() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "Error: Node.js >= 24 is required. Re-run with sudo or install Node 24 first." >&2
    exit 1
  fi
  if command -v apt-get >/dev/null 2>&1; then
    echo "Installing Node.js 24..."
    apt-get update -qq
    apt-get install -y -qq curl ca-certificates gnupg
    curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
    apt-get install -y -qq nodejs
  else
    echo "Error: Node.js >= 24 is required (automatic install supports Debian/Ubuntu apt-get)." >&2
    exit 1
  fi
}

if need_node24; then
  install_node24
fi

if ! command -v git >/dev/null 2>&1; then
  if [ "$(id -u)" -eq 0 ] && command -v apt-get >/dev/null 2>&1; then
    apt-get install -y -qq git
  else
    echo "Error: git is required to install monitify." >&2
    exit 1
  fi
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

echo "Installed monitify v$("$BIN_LINK" --version) to $BIN_LINK (using node $(node -v))"
echo "Run: monitify help"
