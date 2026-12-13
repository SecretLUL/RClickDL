#!/usr/bin/env bash
set -euo pipefail

for dir in \
  "$HOME/.mozilla/native-messaging-hosts" \
  "$HOME/.librewolf/native-messaging-hosts" \
  "$HOME/.floorp/native-messaging-hosts" \
  "$HOME/.zen/native-messaging-hosts" \
  "$HOME/snap/firefox/common/.mozilla/native-messaging-hosts" \
  "$HOME/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts"; do
  manifest="$dir/com.rcdl.host.json"
  if [[ -f "$manifest" ]]; then
    rm -f "$manifest"
    echo "Removed $manifest"
  fi
done

if [[ -d "$HOME/.local/lib/rclickdl" ]]; then
  rm -rf "$HOME/.local/lib/rclickdl"
  echo "Removed $HOME/.local/lib/rclickdl"
fi

echo "RClickDL native host uninstalled."
