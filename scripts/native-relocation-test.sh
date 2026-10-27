#!/bin/bash
set -euo pipefail
if [[ -n "${MAVISO_DEEPSEEK_TEST_KEY:-}" ]];then unset MAVISO_DEEPSEEK_TEST_KEY;echo 'Relocation and shipped-launch verification must be secret-free.' >&2;exit 65;fi
unset MAVISO_DEEPSEEK_TEST_KEY
if [[ "$(uname -s)" != Darwin ]];then echo 'Relocated app verification requires macOS 26+; no native verification was run.' >&2;exit 78;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
BIN="${1:?precompiled native test executable required}"
OUT="${2:?evidence directory required}"
[[ "$BIN" == "$ROOT/apps/macos/.build/"* && -x "$BIN" ]] || { echo 'Require the precompiled trusted native test target.' >&2;exit 66; }
STAGE="$ROOT/dist/native-acceptance/Relocated 满视 Workspace"
APP="$STAGE/Maviso.app"
mkdir -p "$OUT/relocation"
shasum -a 256 -c dist/Maviso-macos26-arm64.zip.sha256
rm -rf "$STAGE";mkdir -p "$STAGE"
/usr/bin/ditto -x -k "$ROOT/dist/Maviso-macos26-arm64.zip" "$STAGE"
/usr/bin/codesign --verify --deep --strict "$APP"
"$APP/Contents/Resources/Runtime/node/bin/node" tests/native/relocated-runtime-smoke.mjs "$APP" "$OUT/relocation"
"$BIN" --launch-smoke --app "$APP" --output "$OUT/relocation" 2>&1 | tee "$OUT/relocation/launcher.log"
# Runtime testing must not mutate the extracted, already signed application.
/usr/bin/codesign --verify --deep --strict "$APP"
python3 - "$OUT/relocation" <<'PY'
import json,pathlib,sys
root=pathlib.Path(sys.argv[1])
for name in ['runtime-results.json','launcher-results.json']:
    value=json.loads((root/name).read_text());assert value['status']=='passed',(name,value)
PY
shasum -a 256 -c dist/Maviso-macos26-arm64.zip.sha256
cp dist/Maviso-macos26-arm64.zip.sha256 dist/native-acceptance/relocated-zip.sha256
printf '%s\n' "$APP" > dist/native-acceptance/relocated-app-path.txt
