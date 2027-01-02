#!/bin/bash
set -euo pipefail

KCM_DIR="${KCM_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
if [ -f "$KCM_DIR/redeploy-disabled" ]; then
  exit 0
fi

if [ -n "${KIMI_CODE_APP_DIR:-}" ]; then
  APP_ROOT="$KIMI_CODE_APP_DIR"
elif [ -f "$KCM_DIR/redeploy-app" ]; then
  APP_ROOT="$(<"$KCM_DIR/redeploy-app")"
elif [ -f "/Applications/Kimi Code.app/Contents/Info.plist" ]; then
  APP_ROOT="/Applications/Kimi Code.app"
elif [ -f "$HOME/Applications/Kimi Code.app/Contents/Info.plist" ]; then
  APP_ROOT="$HOME/Applications/Kimi Code.app"
else
  APP_ROOT="/Applications/Kimi Code.app"
fi
DIST="${KCM_DESKTOP_DIST:-$APP_ROOT/Contents/Resources/desktop-dist}"

if [ -n "${KCM_CLIENT_VERSION:-}" ]; then
  CLIENT_VERSION="$KCM_CLIENT_VERSION"
else
  CLIENT_VERSION="$(defaults read "$APP_ROOT/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || true)"
fi
CLIENT_VERSION="${CLIENT_VERSION//[[:space:]]/}"
if [ -z "$CLIENT_VERSION" ] || [ "$CLIENT_VERSION" = "?" ]; then
  exit 0
fi

RETRY_FILE="$KCM_DIR/redeploy-retry-after"
if [ -f "$RETRY_FILE" ]; then
  RETRY_AFTER="$(<"$RETRY_FILE")"
  NOW_MS="$(( $(date +%s) * 1000 ))"
  if [[ "$RETRY_AFTER" =~ ^[0-9]+$ ]] && [ "$RETRY_AFTER" -gt "$NOW_MS" ]; then
    exit 0
  fi
fi

VERSION_FILE="$KCM_DIR/redeploy-version"
BASELINE=""
if [ -f "$VERSION_FILE" ]; then
  BASELINE="$(<"$VERSION_FILE")"
fi
BASELINE="${BASELINE//[[:space:]]/}"
TAG_COUNT=0
if [ -f "$DIST/index.html" ]; then
  TAG_COUNT="$(grep -c '/kcm/loader\.js?v=' "$DIST/index.html" || true)"
fi
if [ "$BASELINE" = "$CLIENT_VERSION" ] \
  && [ -s "$DIST/kcm/VERSION" ] \
  && [ -s "$DIST/kcm/loader.js" ] \
  && [ -s "$DIST/kcm/panel-app.js" ] \
  && [ -s "$DIST/kcm/content.css" ] \
  && [ "$TAG_COUNT" = "1" ]; then
  exit 0
fi

SCRIPT="$KCM_DIR/desktop-patch/redeploy.mjs"
if [ ! -f "$SCRIPT" ]; then
  exit 0
fi

RUNTIME="${KCM_RUNTIME_EXE:-}"
if [ -z "$RUNTIME" ]; then
  for candidate in \
    "$APP_ROOT/Contents/MacOS/Kimi Code" \
    "/Applications/Kimi Code.app/Contents/MacOS/Kimi Code" \
    "$HOME/Applications/Kimi Code.app/Contents/MacOS/Kimi Code"; do
    if [ -x "$candidate" ]; then RUNTIME="$candidate"; break; fi
  done
fi
if [ -n "$RUNTIME" ] && [ -x "$RUNTIME" ]; then
  exec env ELECTRON_RUN_AS_NODE=1 "$RUNTIME" "$SCRIPT" --app "$APP_ROOT"
fi
if command -v node >/dev/null 2>&1; then
  exec node "$SCRIPT" --app "$APP_ROOT"
fi

echo "KCM 自动重装：未找到可用 Node 运行时" >&2
exit 1
