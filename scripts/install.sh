#!/usr/bin/env bash
set -euo pipefail

INSTALL_DEPS=0
BINARY_PATH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-deps) INSTALL_DEPS=1; shift ;;
    --binary) BINARY_PATH="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
HOST_DIR="$REPO_ROOT/host"
INSTALL_DIR="$HOME/.local/lib/rclickdl"
BIN_TARGET="$INSTALL_DIR/rcdl-host"

echo "=== RClickDL (RCDL) Linux Installer ==="
mkdir -p "$INSTALL_DIR"

if [[ -n "$BINARY_PATH" && -f "$BINARY_PATH" ]]; then
  echo "Copying prebuilt host binary from $BINARY_PATH..."
  cp "$BINARY_PATH" "$BIN_TARGET"
else
  if ! command -v go >/dev/null 2>&1; then
    echo "Error: Go is not installed. Install Go or pass --binary /path/to/rcdl-host." >&2
    exit 1
  fi
  echo "Building rcdl-host..."
  (cd "$HOST_DIR" && go build -trimpath -ldflags="-s -w" -o "$BIN_TARGET" ./cmd/rcdl-host)
fi
chmod +x "$BIN_TARGET"

write_manifest() {
  local dir="$1"
  mkdir -p "$dir"
  local manifest_path="$dir/com.rcdl.host.json"
  cat > "$manifest_path" <<EOF
{
  "name": "com.rcdl.host",
  "description": "RClickDL (RCDL) local yt-dlp native messaging host",
  "path": "$BIN_TARGET",
  "type": "stdio",
  "allowed_extensions": [
    "rclickdl@rcdl.local"
  ]
}
EOF
  echo "Registered manifest: $manifest_path"
}

# Standard Firefox native messaging host directory
write_manifest "$HOME/.mozilla/native-messaging-hosts"

# Also register for LibreWolf / Floorp / Zen / Snap / Flatpak Firefox if their profile roots exist
for extra_root in \
  "$HOME/.librewolf" \
  "$HOME/.floorp" \
  "$HOME/.zen" \
  "$HOME/snap/firefox/common/.mozilla" \
  "$HOME/.var/app/org.mozilla.firefox/.mozilla"; do
  if [[ -d "$extra_root" ]]; then
    write_manifest "$extra_root/native-messaging-hosts"
  fi
done

echo ""
echo "Checking media dependencies..."
if command -v yt-dlp >/dev/null 2>&1; then
  echo "[OK] yt-dlp found at $(command -v yt-dlp)"
else
  echo "[MISSING] yt-dlp not found in PATH."
  if [[ "$INSTALL_DEPS" -eq 1 ]]; then
    mkdir -p "$INSTALL_DIR/bin"
    echo "Downloading official yt-dlp release into $INSTALL_DIR/bin/yt-dlp..."
    curl -fL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" -o "$INSTALL_DIR/bin/yt-dlp"
    chmod +x "$INSTALL_DIR/bin/yt-dlp"
  else
    echo "  Install via your package manager or run:"
    echo "    $0 --install-deps"
  fi
fi

if command -v ffmpeg >/dev/null 2>&1; then
  echo "[OK] ffmpeg found at $(command -v ffmpeg)"
else
  echo "[MISSING] ffmpeg not found in PATH. Install with your distro package manager (e.g. apt/pacman/dnf install ffmpeg)."
fi

echo ""
echo "Running host self-check:"
"$BIN_TARGET" --check
echo ""
echo "Done! Restart Firefox if it was already open."
