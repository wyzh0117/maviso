#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]];then echo 'Full native integration requires macOS 26+; no native product test was run.' >&2;exit 78;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
OUT="${NATIVE_INTEGRATION_ARTIFACTS:-$ROOT/artifacts/native-integration}"
mkdir -p "$OUT"
source scripts/native-preferences.sh
source scripts/native-fixture-server.sh
ORIGINAL="$(defaults read com.apple.universalaccess reduceTransparency 2>/dev/null || echo absent)"
ORIGINAL="$(normalize_preference_bool "$ORIGINAL")"
cleanup(){ stop_native_fixture_server; if [[ "$ORIGINAL" == absent ]];then defaults delete com.apple.universalaccess reduceTransparency 2>/dev/null || true;else defaults write com.apple.universalaccess reduceTransparency -bool "$ORIGINAL";fi; }
trap cleanup EXIT
defaults write com.apple.universalaccess reduceTransparency -bool false
killall cfprefsd >/dev/null 2>&1 || true
bash scripts/native-build.sh --full 2>&1 | tee "$OUT/build.log"
BIN="$(swift build --package-path apps/macos --configuration "${CONFIGURATION:-debug}" --show-bin-path)"
start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/fixture-server.log"
# A separate test executable uses the exact shipped app Resources. The shipped app
# has no test-only secret/environment entrypoint, and no proof HTML is loaded here.
"$BIN/MavisoIntegrationTest" --resources "$ROOT/dist/Maviso.app/Contents/Resources" --output "$OUT" 2>&1 | tee "$OUT/runtime.log"
python3 - "$OUT/results.json" <<'PY'
import json,sys
result=json.load(open(sys.argv[1]))
assert result['status']=='passed',result
assert all(check['passed'] for check in result['checks']),result
assert len(result['screenshots'])>=5,result
PY
