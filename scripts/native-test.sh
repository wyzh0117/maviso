#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then echo 'Native tests require macOS 26+; no Swift/AppKit/WKWebView test was run.' >&2; exit 78; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
OUT="${NATIVE_ARTIFACTS:-$ROOT/artifacts/native}"
mkdir -p "$OUT"
swift test --package-path apps/macos 2>&1 | tee "$OUT/swift-tests.log"
bash scripts/native-build.sh --proof-only
if [[ "${NATIVE_FIXTURE_SERVER_EXTERNAL:-0}" != 1 ]]; then
 source "$ROOT/scripts/native-fixture-server.sh"
 trap stop_native_fixture_server EXIT
 start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/fixture-server.log"
fi
# The dedicated selftest executable creates a real NSApplication/window/WKWebView, not an HTML screenshot.
EXTRA=()
if [[ "${NATIVE_EXPECT_STANDARD_TRANSPARENCY:-0}" == 1 ]]; then EXTRA+=(--expect-standard-transparency); fi
SELF_TEST_PID=""
cleanup_selftest(){ if [[ -n "$SELF_TEST_PID" ]]; then kill "$SELF_TEST_PID" 2>/dev/null || true; fi; if declare -F stop_native_fixture_server >/dev/null; then stop_native_fixture_server; fi; }
trap cleanup_selftest EXIT
./dist/MavisoSelfTest.app/Contents/MacOS/MavisoSelfTest --output "$OUT" ${EXTRA[@]+"${EXTRA[@]}"} > "$OUT/runtime.log" 2>&1 &
SELF_TEST_PID=$!
READY=0
for _ in {1..100}; do
 if [[ -f "$OUT/runtime.log" ]] && [[ "$(<"$OUT/runtime.log")" == *MAVISO_SELF_TEST_WINDOW_READY* ]]; then READY=1;break; fi
 if ! kill -0 "$SELF_TEST_PID" 2>/dev/null; then wait "$SELF_TEST_PID";exit 1; fi
 sleep 0.1
done
if [[ "$READY" != 1 ]]; then echo 'Native selftest window did not become ready for LaunchServices activation.' >&2;exit 1; fi
open -a "$ROOT/dist/MavisoSelfTest.app"
wait "$SELF_TEST_PID"
SELF_TEST_PID=""
python3 - "$OUT/results.json" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]))
assert r['status']=='passed',r
assert all(x['passed'] for x in r['checks']),r
assert len(r['screenshots'])>=2,r
PY
