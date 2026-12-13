#!/usr/bin/env bash
set -euo pipefail

INSTALL_DEPS=0
BINARY_PATH=""
REPO="SecretLUL/RClickDL"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-deps) INSTALL_DEPS=1; shift ;;
    --binary) BINARY_PATH="${2:-}"; shift 2 ;;
    --repo) REPO="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

SCRIPT_SOURCE="${BASH_SOURCE[0]:-}"
HOST_DIR=""
if [[ -n "$SCRIPT_SOURCE" && -f "$SCRIPT_SOURCE" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_SOURCE")" && pwd)"
  REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
  HOST_DIR="$REPO_ROOT/host"
fi

INSTALL_DIR="$HOME/.local/lib/rclickdl"
BIN_TARGET="$INSTALL_DIR/rcdl-host"

echo "=== RClickDL (RCDL) Linux Installer ==="
mkdir -p "$INSTALL_DIR"

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    *)
      echo "Error: Unsupported CPU architecture: $(uname -m)" >&2
      exit 1
      ;;
  esac
}

if [[ -n "$BINARY_PATH" && -f "$BINARY_PATH" ]]; then
  echo "Copying prebuilt host binary from $BINARY_PATH..."
  cp "$BINARY_PATH" "$BIN_TARGET"
elif [[ -n "$HOST_DIR" && -f "$HOST_DIR/go.mod" ]] && command -v go >/dev/null 2>&1; then
  echo "Building rcdl-host from local source..."
  (cd "$HOST_DIR" && go build -trimpath -ldflags="-s -w" -o "$BIN_TARGET" ./cmd/rcdl-host)
else
  ARCH="$(detect_arch)"
  DOWNLOAD_URL="https://github.com/${REPO}/releases/latest/download/rcdl-host-linux-${ARCH}"
  TMP_BIN="${BIN_TARGET}.download"
  echo "Downloading prebuilt rcdl-host (${ARCH}) from GitHub Releases..."
  curl -fsSL "$DOWNLOAD_URL" -o "$TMP_BIN"
  mv -f "$TMP_BIN" "$BIN_TARGET"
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
    "rclickdl@rcdl.local",
    "rclickdl-beta@rcdl.local"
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
elif [[ -x "$INSTALL_DIR/bin/yt-dlp" ]]; then
  echo "[OK] yt-dlp found at $INSTALL_DIR/bin/yt-dlp"
else
  echo "[MISSING] yt-dlp not found in PATH."
  DO_YTDLP="$INSTALL_DEPS"
  if [[ "$DO_YTDLP" -eq 0 && -r /dev/tty ]]; then
    read -r -p "Download official yt-dlp binary into $INSTALL_DIR/bin/yt-dlp? [Y/n] " ans </dev/tty || ans="n"
    if [[ -z "$ans" || "$ans" =~ ^[YyJj] ]]; then
      DO_YTDLP=1
    fi
  fi
  if [[ "$DO_YTDLP" -eq 1 ]]; then
    mkdir -p "$INSTALL_DIR/bin"
    echo "Downloading official yt-dlp release into $INSTALL_DIR/bin/yt-dlp..."
    curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" -o "$INSTALL_DIR/bin/yt-dlp"
    chmod +x "$INSTALL_DIR/bin/yt-dlp"
  else
    echo "  Install via your package manager or re-run with --install-deps"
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
echo "Done! Return to Firefox (or click 'Check Connection' on the RClickDL setup page)."
