#!/usr/bin/env bash
set -euo pipefail

SIGN=0
AMO_ZIP=0
case "${1:-}" in
  --sign) SIGN=1 ;;
  --amo) AMO_ZIP=1 ;;
esac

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
if [[ "$AMO_ZIP" -eq 1 ]]; then
  OUT_FILE="$DIST_DIR/rclickdl-${VERSION}-amo.zip"
else
  OUT_FILE="$DIST_DIR/rclickdl-${VERSION}.xpi"
fi
rm -f "$OUT_FILE"

(cd "$EXT_DIR" && zip -qr "$OUT_FILE" .)
if [[ "$AMO_ZIP" -eq 1 ]]; then
  echo "Packaged AMO submission archive: $OUT_FILE"
  echo "Upload at: https://addons.mozilla.org/developers/addon/submit/distribution"
else
  echo "Packaged unsigned extension: $OUT_FILE"
  echo "For AMO submission zip: ./scripts/package.sh --amo"
fi
