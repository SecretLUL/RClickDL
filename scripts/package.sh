#!/usr/bin/env bash
set -euo pipefail

SIGN=0
if [[ "${1:-}" == "--sign" ]]; then
  SIGN=1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
EXT_DIR="$REPO_ROOT/extension"
DIST_DIR="$REPO_ROOT/dist"

mkdir -p "$DIST_DIR"

if [[ "$SIGN" -eq 1 ]]; then
  if [[ -z "${AMO_JWT_ISSUER:-}" || -z "${AMO_JWT_SECRET:-}" ]]; then
    echo "Error: export AMO_JWT_ISSUER and AMO_JWT_SECRET before running --sign." >&2
    echo "Create API credentials at https://addons.mozilla.org/developers/addon/api/key/" >&2
    exit 1
  fi
  echo "Signing unlisted XPI via Mozilla AMO (web-ext)..."
  npx --yes web-ext sign \
    --channel=unlisted \
    --source-dir "$EXT_DIR" \
    --artifacts-dir "$DIST_DIR" \
    --api-key "$AMO_JWT_ISSUER" \
    --api-secret "$AMO_JWT_SECRET"
  echo "Signed .xpi saved in $DIST_DIR"
  exit 0
fi

VERSION="$(grep -oE '"version"\s*:\s*"[^"]+"' "$EXT_DIR/manifest.json" | head -n1 | cut -d'"' -f4)"
OUT_XPI="$DIST_DIR/rclickdl-${VERSION}.xpi"
rm -f "$OUT_XPI"

(cd "$EXT_DIR" && zip -qr "$OUT_XPI" .)
echo "Packaged unsigned extension: $OUT_XPI"
echo "For permanent installation in Firefox Release, sign unlisted with:"
echo "  ./scripts/package.sh --sign"
