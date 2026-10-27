#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then echo 'Native tests require macOS 26+; no Swift/AppKit/WKWebView test was run.' >&2; exit 78; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
OUT="${NATIVE_ARTIFACTS:-$ROOT/artifacts/native}"
mkdir -p "$OUT"
swift test --package-path apps/macos 2>&1 | tee "$OUT/swift-tests.log"
bash scripts/native-build.sh
python3 -m http.server 18765 --bind 127.0.0.1 --directory tests/native/fixtures > "$OUT/fixture-server.log" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT
sleep 1
# The dedicated selftest executable creates a real NSApplication/window/WKWebView, not an HTML screenshot.
EXTRA=()
if [[ "${NATIVE_EXPECT_STANDARD_TRANSPARENCY:-0}" == 1 ]]; then EXTRA+=(--expect-standard-transparency); fi
./dist/MavisoSelfTest.app/Contents/MacOS/MavisoSelfTest --output "$OUT" "${EXTRA[@]}" 2>&1 | tee "$OUT/runtime.log"
python3 - "$OUT/results.json" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]))
assert r['status']=='passed',r
assert all(x['passed'] for x in r['checks']),r
assert len(r['screenshots'])>=2,r
PY
