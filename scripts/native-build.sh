#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then echo 'Native build requires macOS 26+ and an Xcode 26+ SDK; no native verification was run.' >&2; exit 78; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ]] || { echo 'macOS 26+ is required.' >&2; exit 78; }
CONFIGURATION="${CONFIGURATION:-debug}"
swift build --package-path apps/macos --configuration "$CONFIGURATION"
BIN="$(swift build --package-path apps/macos --configuration "$CONFIGURATION" --show-bin-path)"
mkdir -p dist
for NAME in Maviso MavisoSelfTest; do
 APP="dist/$NAME.app"
 mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
 cp "$BIN/$NAME" "$APP/Contents/MacOS/$NAME"
 rm -rf "$APP/Contents/Resources/NativeResources"
 cp -R apps/macos/Sources/MavisoNative/Resources "$APP/Contents/Resources/NativeResources"
 if [[ "$NAME" == Maviso && -f apps/workspace/dist/index.html ]]; then
  rm -rf "$APP/Contents/Resources/Workspace"
  cp -R apps/workspace/dist "$APP/Contents/Resources/Workspace"
 fi
 cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>$NAME</string><key>CFBundleIdentifier</key><string>app.maviso.$NAME</string><key>CFBundleName</key><string>$NAME</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>0.1.0</string><key>CFBundleVersion</key><string>1</string><key>LSMinimumSystemVersion</key><string>26.0</string><key>NSHighResolutionCapable</key><true/><key>NSPrincipalClass</key><string>NSApplication</string></dict></plist>
PLIST
 codesign --force --deep --sign - "$APP"
done
echo "Built $ROOT/dist/Maviso.app (local ad-hoc signature; not notarized)."
