#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then echo 'Native repackage requires macOS arm64.' >&2; exit 78; fi
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ]] || { echo 'macOS 26+ is required.' >&2; exit 78; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
BASE_ZIP="${1:-${MAVISO_NATIVE_BASE_ZIP:-}}"
BASE_SHA256="${2:-${MAVISO_NATIVE_BASE_SHA256:-}}"
BASE_BUILD="${MAVISO_NATIVE_BASE_BUILD:-29}"
[[ "$BASE_ZIP" == /* && -f "$BASE_ZIP" && ! -L "$BASE_ZIP" ]] || { echo 'Usage: native-repackage.sh /absolute/base.zip sha256' >&2; exit 64; }
[[ "$BASE_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo 'A pinned base ZIP SHA-256 is required.' >&2; exit 64; }
[[ "$BASE_BUILD" =~ ^[1-9][0-9]*$ ]] || { echo 'Invalid base build number.' >&2; exit 64; }
APP_VERSION="$(node -p 'require("./package.json").version')"
APP_BUILD="$(python3 - <<'PY'
import re
from pathlib import Path
text=Path('scripts/native-build.sh').read_text()
match=re.search(r'^APP_BUILD=([0-9]+)$',text,re.M)
if not match: raise SystemExit(65)
print(match.group(1))
PY
)"
OUTPUT_ROOT="${MAVISO_NATIVE_OUTPUT_ROOT:-$ROOT/dist/native-repackage}"
[[ "$OUTPUT_ROOT" == /* && ! -e "$OUTPUT_ROOT" && ! -L "$OUTPUT_ROOT" ]] || { echo 'Repackage output root must be an absolute path that does not already exist.' >&2; exit 65; }
[[ -f dist/workspace/index.html && -f dist/worker/worker.cjs ]] || { echo 'Run npm run build first.' >&2; exit 66; }
ACTUAL_BASE_SHA256="$(shasum -a 256 "$BASE_ZIP")";ACTUAL_BASE_SHA256="${ACTUAL_BASE_SHA256%% *}"
[[ "$ACTUAL_BASE_SHA256" == "$BASE_SHA256" ]] || { echo 'Base ZIP does not match its pinned SHA-256.' >&2; exit 78; }
EXPECTED_RUNTIME_FINGERPRINT="$(node scripts/runtime-fingerprint.mjs)"
source scripts/native-package-policy.sh
STAGE="$(mktemp -d "$ROOT/dist/.native-repackage.XXXXXX")"
cleanup(){ rm -rf "$STAGE"; };trap cleanup EXIT
mkdir -p "$STAGE/base" "$OUTPUT_ROOT"
ditto -x -k "$BASE_ZIP" "$STAGE/base"
BASE_APP="$STAGE/base/Maviso.app"
[[ -d "$BASE_APP/Contents" && ! -L "$BASE_APP" ]] || { echo 'Base ZIP does not contain one Maviso.app.' >&2; exit 78; }
codesign --verify --deep --strict "$BASE_APP"
python3 - "$BASE_APP/Contents/Info.plist" "$BASE_BUILD" <<'PY'
import plistlib,sys
with open(sys.argv[1],'rb') as source: info=plistlib.load(source)
if str(info.get('CFBundleVersion'))!=sys.argv[2] or info.get('CFBundleIdentifier')!='app.maviso.Maviso':
    raise SystemExit('Base application identity does not match the pinned build')
PY
RUNTIME_ROOT="$BASE_APP/Contents/Resources/Runtime"
require_full_native_inputs "$ROOT" "$RUNTIME_ROOT" "$EXPECTED_RUNTIME_FINGERPRINT"
require_pinned_libreoffice "$ROOT" "$RUNTIME_ROOT/LibreOffice.app"
python3 - "$ROOT/release/runtime-sources.json" "$RUNTIME_ROOT/bin/yt-dlp-onedir/yt-dlp_macos" <<'PY'
import hashlib,json,sys
from pathlib import Path
manifest=json.loads(Path(sys.argv[1]).read_text())
pin=next(a['provenance'] for a in manifest['artifacts'] if 'distributionTreeSha256' in a.get('provenance',{}))
data=Path(sys.argv[2]).read_bytes()
if len(data)!=pin['binaryBytes'] or hashlib.sha256(data).hexdigest()!=pin['binarySha256']:
    raise SystemExit('Reused yt-dlp binary does not match its pinned build')
PY
[[ "$("$RUNTIME_ROOT/bin/yt-dlp" --ignore-config --no-plugin-dirs --no-remote-components --version)" == 2026.10.26 ]]
[[ "$(lipo -archs "$RUNTIME_ROOT/bin/yt-dlp-onedir/yt-dlp_macos")" == arm64 ]]
codesign --verify --strict "$RUNTIME_ROOT/bin/yt-dlp-onedir/yt-dlp_macos"
codesign --verify --strict "$RUNTIME_ROOT/bin/yt-dlp-onedir/_internal/Python.framework"
SWIFT_PREFIX_FLAGS=(-Xswiftc -debug-prefix-map -Xswiftc "$ROOT=/maviso" -Xswiftc -file-prefix-map -Xswiftc "$ROOT=/maviso")
SWIFT_BUILD_FLAGS=(--package-path apps/macos --configuration debug)
if [[ -n "${MAVISO_NATIVE_SCRATCH_PATH:-}" ]];then
 [[ "$MAVISO_NATIVE_SCRATCH_PATH" == /* ]] || { echo 'Native scratch path must be absolute.' >&2; exit 65; }
 SWIFT_BUILD_FLAGS+=(--scratch-path "$MAVISO_NATIVE_SCRATCH_PATH")
fi
for PRODUCT in Maviso MavisoRenderPDF;do swift build "${SWIFT_BUILD_FLAGS[@]}" "${SWIFT_PREFIX_FLAGS[@]}" --product "$PRODUCT";done
BIN="$(swift build "${SWIFT_BUILD_FLAGS[@]}" "${SWIFT_PREFIX_FLAGS[@]}" --product Maviso --show-bin-path)"
APP="$OUTPUT_ROOT/Maviso.app"
ditto "$BASE_APP" "$APP"
cp "$BIN/Maviso" "$APP/Contents/MacOS/Maviso"
cp "$BIN/MavisoRenderPDF" "$APP/Contents/Resources/Helpers/MavisoRenderPDF"
bash scripts/native-icon.sh apps/macos/Sources/MavisoNative/Resources/originalLogo.png "$OUTPUT_ROOT/AppIcon.icns"
cp "$OUTPUT_ROOT/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
shasum -a 256 apps/macos/Sources/MavisoNative/Resources/originalLogo.png > "$APP/Contents/Resources/original-logo.sha256"
rm -rf "$APP/Contents/Resources/NativeResources" "$APP/Contents/Resources/Workspace" "$APP/Contents/Resources/Worker" "$APP/Contents/Resources/Notices"
cp -R apps/macos/Sources/MavisoNative/Resources "$APP/Contents/Resources/NativeResources"
ditto dist/workspace "$APP/Contents/Resources/Workspace"
ditto dist/worker "$APP/Contents/Resources/Worker"
if [[ -d dist/notices ]];then ditto dist/notices "$APP/Contents/Resources/Notices";fi
python3 - "$APP/Contents/Info.plist" "$APP_VERSION" "$APP_BUILD" <<'PY'
import plistlib,sys
path,version,build=sys.argv[1:]
with open(path,'rb') as source: info=plistlib.load(source)
info.update(CFBundleExecutable='Maviso',CFBundleIdentifier='app.maviso.Maviso',CFBundleName='Maviso',CFBundleShortVersionString=version,CFBundleVersion=build,MavisoProofOnly=False)
with open(path,'wb') as target: plistlib.dump(info,target,sort_keys=False)
PY
{ sw_vers;uname -m;xcodebuild -version;xcrun --sdk macosx --show-sdk-version;swift --version; } > "$APP/Contents/Resources/build-toolchain.txt"
python3 scripts/native-package-sanitize.py sanitize "$APP"
codesign --force --sign - "$APP/Contents/Resources/Helpers/MavisoRenderPDF"
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"
python3 scripts/native-package-sanitize.py scan "$APP"
rm -f "$OUTPUT_ROOT/Maviso-macos26-arm64.zip" "$OUTPUT_ROOT/Maviso-macos26-arm64.zip.sha256"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUTPUT_ROOT/Maviso-macos26-arm64.zip"
ZIP="$OUTPUT_ROOT/Maviso-macos26-arm64.zip"
ZIP_SHA256="$(shasum -a 256 "$ZIP")";ZIP_SHA256="${ZIP_SHA256%% *}"
(cd "$OUTPUT_ROOT" && shasum -a 256 Maviso-macos26-arm64.zip > Maviso-macos26-arm64.zip.sha256)
CDHASH="$(codesign -d --verbose=4 "$APP" 2>&1 | sed -n 's/^CDHash=//p')"
python3 - "$OUTPUT_ROOT/repack-provenance.json" "$BASE_SHA256" "$BASE_BUILD" "$APP_VERSION" "$APP_BUILD" "$EXPECTED_RUNTIME_FINGERPRINT" "$ZIP_SHA256" "$CDHASH" <<'PY'
import json,subprocess,sys
from pathlib import Path
out,base_sha,base_build,version,build,fingerprint,zip_sha,cdhash=sys.argv[1:]
def git(*args): return subprocess.check_output(['git',*args],text=True).strip()
data={'schemaVersion':1,'mode':'verified-runtime-repackage','base':{'zipSha256':base_sha,'build':int(base_build)},'application':{'version':version,'build':int(build),'zipSha256':zip_sha,'cdHash':cdhash},'runtimeSourceFingerprint':fingerprint,'source':{'commit':git('rev-parse','HEAD'),'tree':git('rev-parse','HEAD^{tree}')},'limitations':['The reused runtime was validated as an already signed package; the original yt-dlp archive tree was not re-inventoried after required ad-hoc signing.']}
Path(out).write_text(json.dumps(data,indent=2)+'\n')
PY
echo "Repacked Maviso build $APP_BUILD with verified runtime: $ZIP"
