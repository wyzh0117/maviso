#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo 'App icon generation requires macOS sips/iconutil.' >&2;exit 78; }
[[ $# == 2 ]] || { echo 'Usage: native-icon.sh originalLogo.png AppIcon.icns' >&2;exit 64; }
SOURCE="$1";OUTPUT="$2";STAGE="$(mktemp -d)";trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/AppIcon.iconset"
# Resize the approved square RGBA original only; retain aspect ratio and alpha.
# No redraw, recoloring, corner mask, or replacement background is introduced.
for SIZE in 16 32 128 256 512;do
 sips -Z "$SIZE" "$SOURCE" --out "$STAGE/AppIcon.iconset/icon_${SIZE}x${SIZE}.png" >/dev/null
 sips -Z "$((SIZE*2))" "$SOURCE" --out "$STAGE/AppIcon.iconset/icon_${SIZE}x${SIZE}@2x.png" >/dev/null
done
iconutil --convert icns "$STAGE/AppIcon.iconset" --output "$OUTPUT"
