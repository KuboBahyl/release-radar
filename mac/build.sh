#!/bin/bash
# Build Radar.app into ./build (and copy it to /Applications with --install).
#   mac/build.sh            build with the default logo
#   mac/build.sh --install  build, then put it in /Applications
set -euo pipefail
cd "$(dirname "$0")/.."
LOGO="${RADAR_LOGO:-radar}"
OUT=build/Radar.app
TMP=build/tmp
rm -rf "$OUT" "$TMP"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources/app" "$TMP/AppIcon.iconset"

echo "Compiling…"
swiftc -O -o "$OUT/Contents/MacOS/Radar" mac/main.swift -framework Cocoa -framework WebKit
swiftc -O -o "$TMP/render_icon" mac/render_icon.swift

echo "Icon (logo $LOGO)…"
for s in 16 32 128 256 512; do
  "$TMP/render_icon" "static/logo/icon-$LOGO.svg" "$TMP/AppIcon.iconset/icon_${s}x${s}.png" "$s"
  "$TMP/render_icon" "static/logo/icon-$LOGO.svg" "$TMP/AppIcon.iconset/icon_${s}x${s}@2x.png" "$((s * 2))"
done
iconutil -c icns "$TMP/AppIcon.iconset" -o "$OUT/Contents/Resources/AppIcon.icns"

echo "Bundling the server…"
cp mac/Info.plist "$OUT/Contents/Info.plist"
rsync -a --exclude '__pycache__' --exclude '.DS_Store' server.py digfeed static "$OUT/Contents/Resources/app/"
codesign --force --deep --sign - "$OUT" 2>/dev/null
rm -rf "$TMP"
echo "Built $OUT"

if [ "${1:-}" = "--install" ]; then
  # Stop a server started by an older copy (also from Digger.app, as Radar used to be called) so the new one takes over.
  pkill -f "Radar.app/Contents/Resources/app/server.py" 2>/dev/null || true
  pkill -f "Digger.app/Contents/Resources/app/server.py" 2>/dev/null || true
  rm -rf /Applications/Radar.app
  cp -R "$OUT" /Applications/
  touch /Applications/Radar.app
  echo "Installed /Applications/Radar.app"
  # The old Digger.app goes to the Trash (not deleted), so it can't be opened by mistake.
  if [ -d /Applications/Digger.app ]; then
    dest="$HOME/.Trash/Digger.app"
    [ -e "$dest" ] && dest="$HOME/.Trash/Digger $(date +%H-%M-%S).app"
    mv /Applications/Digger.app "$dest" && echo "Moved /Applications/Digger.app to the Trash"
  fi
fi
