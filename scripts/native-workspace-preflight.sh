#!/bin/bash
set -euo pipefail
[[ -z "${MAVISO_DEEPSEEK_TEST_KEY:-}" && "${NATIVE_LIVE_REQUIRED:-0}" != 1 ]] || { echo 'Workspace preflight is strictly secret-free; it cannot satisfy the live acceptance gate.' >&2;exit 65; }
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]];then echo 'Native workspace preflight requires macOS 26+ arm64; no native UI test was run.' >&2;exit 78;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
OUT="${NATIVE_PREFLIGHT_ARTIFACTS:-$ROOT/artifacts/native-workspace-preflight}"
mkdir -p "$OUT" dist/runtime-downloads
[[ -f dist/workspace/index.html && -f dist/worker/worker.cjs ]] || { echo 'Build real workspace and worker with npm run build first.' >&2;exit 66; }
node scripts/native-sanitizer-probe.mjs
IFS='|' read -r ID NAME SHA SIZE URL < <(grep '^node|' runtime/artifacts.tsv)
ARCHIVE="$(bash scripts/runtime-download.sh "$URL" "$NAME" "$SHA" "$SIZE" "$ROOT/dist/runtime-downloads")"
STAGE="$ROOT/dist/native-workspace-preflight"
rm -rf "$STAGE";mkdir -p "$STAGE/Resources/Runtime/node" "$STAGE/Resources/Helpers"
tar -xzf "$ARCHIVE" -C "$STAGE/Resources/Runtime/node" --strip-components=1
[[ "$("$STAGE/Resources/Runtime/node/bin/node" --version)" == v24.22.1 ]]
ditto dist/workspace "$STAGE/Resources/Workspace";ditto dist/worker "$STAGE/Resources/Worker"
swift build --package-path apps/macos
BIN="$(swift build --package-path apps/macos --show-bin-path)"
cp "$BIN/MavisoRenderPDF" "$STAGE/Resources/Helpers/"
bash scripts/native-icon.sh apps/macos/Sources/MavisoNative/Resources/originalLogo.png "$STAGE/Resources/AppIcon.icns"
{ date -u;sw_vers;uname -m;xcodebuild -version;swift --version;"$STAGE/Resources/Runtime/node/bin/node" --version; } > "$OUT/toolchain.txt"
source scripts/native-preferences.sh;source scripts/native-fixture-server.sh
ORIGINAL="$(normalize_preference_bool "$(defaults read com.apple.universalaccess reduceTransparency 2>/dev/null || echo absent)")"
cleanup(){ stop_native_fixture_server;if [[ "$ORIGINAL" == absent ]];then defaults delete com.apple.universalaccess reduceTransparency 2>/dev/null || true;else defaults write com.apple.universalaccess reduceTransparency -bool "$ORIGINAL";fi; }
trap cleanup EXIT
defaults write com.apple.universalaccess reduceTransparency -bool false
start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/fixture-server.log"
"$BIN/MavisoIntegrationTest" --workspace-preflight --resources "$STAGE/Resources" --output "$OUT" 2>&1 | tee "$OUT/runtime.log"
python3 - "$OUT/results.json" <<'PY'
import json,sys
result=json.load(open(sys.argv[1]))
assert result['status']=='partial_ui_passed',result
assert result['liveModelGate']['status']=='not_requested',result
assert all(check['passed'] for check in result['checks']),result
PY
# Deliberately no Maviso.app, no product ZIP, no successful runtime/release marker.
