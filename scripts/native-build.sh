#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then echo 'Native build requires macOS 26+ and an Xcode 26+ SDK; no native verification was run.' >&2; exit 78; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ]] || { echo 'macOS 26+ is required.' >&2; exit 78; }
APP_VERSION="$(node -p 'require("./package.json").version')"
[[ "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Invalid application version.' >&2; exit 65; }
APP_BUILD=37
[[ "$APP_BUILD" =~ ^[1-9][0-9]*$ ]] || { echo 'Invalid application build number.' >&2; exit 65; }
MODE="${1:---full}"
[[ "$MODE" == --full || "$MODE" == --proof-only ]] || { echo 'Usage: native-build.sh [--full|--proof-only]' >&2;exit 64; }
CONFIGURATION="${CONFIGURATION:-debug}"
OUTPUT_ROOT="$ROOT/dist"
if [[ -n "${MAVISO_NATIVE_OUTPUT_ROOT:-}" ]];then
 [[ "$MAVISO_NATIVE_OUTPUT_ROOT" == /* && ! -e "$MAVISO_NATIVE_OUTPUT_ROOT" && ! -L "$MAVISO_NATIVE_OUTPUT_ROOT" ]] || { echo 'Staged native output root must be an absolute path that does not already exist.' >&2;exit 65; }
 OUTPUT_ROOT="$MAVISO_NATIVE_OUTPUT_ROOT"
fi
RUNTIME_ROOT="${MAVISO_NATIVE_RUNTIME_ROOT:-$ROOT/dist/runtime}"
if [[ "$MODE" == --full ]];then
 npm run build
 [[ "$RUNTIME_ROOT" == /* && -d "$RUNTIME_ROOT" && ! -L "$RUNTIME_ROOT" ]] || { echo 'Selected runtime root must be an absolute existing directory, not a symlink.' >&2;exit 65; }
 EXPECTED_RUNTIME_FINGERPRINT="$(node scripts/runtime-fingerprint.mjs)"
 source scripts/native-package-policy.sh
 require_full_native_inputs "$ROOT" "$RUNTIME_ROOT" "$EXPECTED_RUNTIME_FINGERPRINT"
 [[ "$(uname -m)" == arm64 ]] || { echo 'Complete bundled runtime is macOS arm64 only.' >&2;exit 78; }
 require_pinned_libreoffice "$ROOT" "$RUNTIME_ROOT/LibreOffice.app"
fi
mkdir -p "$OUTPUT_ROOT"
SWIFT_PREFIX_FLAGS=(-Xswiftc -debug-prefix-map -Xswiftc "$ROOT=/maviso" -Xswiftc -file-prefix-map -Xswiftc "$ROOT=/maviso")
SWIFT_BUILD_FLAGS=(--package-path apps/macos --configuration "$CONFIGURATION")
if [[ -n "${MAVISO_NATIVE_SCRATCH_PATH:-}" ]];then
 [[ "$MAVISO_NATIVE_SCRATCH_PATH" == /* ]] || { echo 'Native scratch path must be absolute.' >&2;exit 65; }
 SWIFT_BUILD_FLAGS+=(--scratch-path "$MAVISO_NATIVE_SCRATCH_PATH")
fi
# Build shipped products with ordinary compiler settings. The acceptance
# harness is built separately by native-integration-test.sh with -enable-testing.
for PRODUCT in Maviso MavisoSelfTest MavisoRenderPDF;do
 swift build "${SWIFT_BUILD_FLAGS[@]}" "${SWIFT_PREFIX_FLAGS[@]}" --product "$PRODUCT"
done
BIN="$(swift build "${SWIFT_BUILD_FLAGS[@]}" "${SWIFT_PREFIX_FLAGS[@]}" --product Maviso --show-bin-path)"
mkdir -p "$OUTPUT_ROOT"
bash scripts/native-icon.sh apps/macos/Sources/MavisoNative/Resources/originalLogo.png "$OUTPUT_ROOT/AppIcon.icns"
for EXECUTABLE in Maviso MavisoSelfTest; do
 NAME="$EXECUTABLE";PROOF=true
 if [[ "$EXECUTABLE" == Maviso ]];then
  if [[ "$MODE" == --full ]];then PROOF=false;else NAME=MavisoProof;fi
 fi
 APP="$OUTPUT_ROOT/$NAME.app"
 # Recreate only this named build output: stale UI/runtime cannot survive a rebuild.
 rm -rf "$APP";mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/Helpers"
 cp "$BIN/$EXECUTABLE" "$APP/Contents/MacOS/$EXECUTABLE"
 cp "$OUTPUT_ROOT/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
 shasum -a 256 apps/macos/Sources/MavisoNative/Resources/originalLogo.png > "$APP/Contents/Resources/original-logo.sha256"
 cp -R apps/macos/Sources/MavisoNative/Resources "$APP/Contents/Resources/NativeResources"
 cp "$BIN/MavisoRenderPDF" "$APP/Contents/Resources/Helpers/MavisoRenderPDF"
 if [[ "$PROOF" == false ]];then
  ditto dist/workspace "$APP/Contents/Resources/Workspace"
  ditto dist/worker "$APP/Contents/Resources/Worker"
  ditto "$RUNTIME_ROOT" "$APP/Contents/Resources/Runtime"
  if [[ -d dist/notices ]];then ditto dist/notices "$APP/Contents/Resources/Notices";fi
  python3 scripts/native-package-sanitize.py sanitize "$APP"
  python3 scripts/native-manual-install-check.py "$APP"
  RUNTIME_COPY="$APP/Contents/Resources/Runtime"
  require_full_native_inputs "$ROOT" "$RUNTIME_COPY" "$EXPECTED_RUNTIME_FINGERPRINT"
  PYTHON_ONEDIR="$RUNTIME_COPY/bin/yt-dlp-onedir"
  [[ -d "$RUNTIME_COPY" && ! -L "$RUNTIME_COPY" && -d "$PYTHON_ONEDIR" && ! -L "$PYTHON_ONEDIR" ]] || { echo 'Packaged yt-dlp distribution is missing or not a real directory.' >&2;exit 78; }
  python3 - "$ROOT/runtime/extract-ytdlp-onedir.py" "$ROOT/release/runtime-sources.json" "$RUNTIME_COPY" "$PYTHON_ONEDIR" <<'PY'
import json
import os
import runpy
import sys
from pathlib import Path

try:
    extractor, manifest_path, runtime_path, onedir_path = map(Path, sys.argv[1:])
    if runtime_path.is_symlink() or onedir_path.is_symlink():
        raise ValueError
    runtime = runtime_path.resolve(strict=True)
    onedir = onedir_path.resolve(strict=True)
    if not runtime.is_dir() or not onedir.is_dir():
        raise ValueError
    if onedir != runtime / "bin" / "yt-dlp-onedir":
        raise ValueError
    if os.path.commonpath((str(runtime), str(onedir))) != str(runtime):
        raise ValueError

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    pins = [
        row["provenance"]
        for row in manifest["artifacts"]
        if isinstance(row, dict)
        and isinstance(row.get("provenance"), dict)
        and "distributionTreeSha256" in row["provenance"]
    ]
    if len(pins) != 1:
        raise ValueError
    pin = pins[0]
    inventory = runpy.run_path(str(extractor), run_name="maviso_onedir_inventory")["inventory"]
    actual = inventory(onedir, pin["distributionArchiveSha256"], pin["distributionArchiveBytes"])
    if actual["treeSha256"] != pin["distributionTreeSha256"]:
        raise ValueError
except Exception:
    print("Packaged yt-dlp distribution does not match its pinned tree inventory.", file=sys.stderr)
    raise SystemExit(78)
PY
  PYTHON_FRAMEWORK="$PYTHON_ONEDIR/_internal/Python.framework"
  [[ -d "$PYTHON_FRAMEWORK" && ! -L "$PYTHON_FRAMEWORK" ]] || { echo 'Packaged yt-dlp Python.framework is missing or not a real directory.' >&2;exit 78; }
  if ! codesign --verify --strict "$PYTHON_FRAMEWORK" 2>/dev/null;then codesign --force --sign - "$PYTHON_FRAMEWORK";fi
  codesign --verify --strict "$PYTHON_FRAMEWORK"
  # Preserve the pinned LibreOffice nested signatures.
  for TOOL in node/bin/node bin/ffmpeg bin/ffprobe bin/yt-dlp;do
   FILE="$APP/Contents/Resources/Runtime/$TOOL"
   if ! codesign --verify "$FILE" 2>/dev/null;then codesign --sign - "$FILE";fi
  done
  require_pinned_libreoffice "$ROOT" "$RUNTIME_COPY/LibreOffice.app"
 fi
 cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>$EXECUTABLE</string><key>CFBundleIdentifier</key><string>app.maviso.$NAME</string><key>CFBundleName</key><string>$NAME</string><key>CFBundleIconFile</key><string>AppIcon.icns</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>$APP_VERSION</string><key>CFBundleVersion</key><string>$APP_BUILD</string><key>LSMinimumSystemVersion</key><string>26.0</string><key>NSHighResolutionCapable</key><true/><key>MavisoProofOnly</key><$PROOF/><key>NSPrincipalClass</key><string>NSApplication</string></dict></plist>
PLIST
 { sw_vers;uname -m;xcodebuild -version;xcrun --sdk macosx --show-sdk-version;swift --version; } > "$APP/Contents/Resources/build-toolchain.txt"
 codesign --force --sign - "$APP/Contents/Resources/Helpers/MavisoRenderPDF"
 codesign --force --sign - "$APP"
 if [[ "$PROOF" == false ]];then
  python3 scripts/native-package-sanitize.py sanitize "$APP"
  codesign --force --sign - "$APP/Contents/Resources/Helpers/MavisoRenderPDF"
  codesign --force --sign - "$APP"
 fi
 codesign --verify --strict "$APP"
 if [[ "$PROOF" == false ]];then python3 scripts/native-package-sanitize.py scan "$APP";fi
 # Archives preserve executable modes; raw Actions artifact uploads do not.
 rm -f "$OUTPUT_ROOT/$NAME-macos26-arm64.zip"
 ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUTPUT_ROOT/$NAME-macos26-arm64.zip"
 if [[ "$OUTPUT_ROOT" == "$ROOT/dist" ]];then
  shasum -a 256 "dist/$NAME-macos26-arm64.zip" > "dist/$NAME-macos26-arm64.zip.sha256"
 else
  (cd "$OUTPUT_ROOT" && shasum -a 256 "$NAME-macos26-arm64.zip" > "$NAME-macos26-arm64.zip.sha256")
 fi
done
echo "Built $MODE macOS application archive in $OUTPUT_ROOT (local ad-hoc signature; not notarized)."
