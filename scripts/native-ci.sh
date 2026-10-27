#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then echo 'Native CI requires a macOS 26+ runner; this Linux host cannot certify native glass.' >&2; exit 78; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
OUT="${NATIVE_ARTIFACTS:-$ROOT/artifacts/native}"; export NATIVE_ARTIFACTS="$OUT"; mkdir -p "$OUT"
{ date -u; sw_vers; uname -a; xcode-select -p; xcodebuild -version; xcrun --sdk macosx --show-sdk-version; swift --version; } | tee "$OUT/toolchain.txt"
# Accessibility changes are confined to the ephemeral CI runner and restored even on failure.
source "$ROOT/scripts/native-preferences.sh"
OLD="$(normalize_preference_bool "$(defaults read com.apple.universalaccess reduceTransparency 2>/dev/null || echo absent)")"
restore() { if [[ -n "${SERVER_PID:-}" ]]; then kill "$SERVER_PID" 2>/dev/null || true; fi; if [[ "$OLD" == absent ]]; then defaults delete com.apple.universalaccess reduceTransparency 2>/dev/null || true; else defaults write com.apple.universalaccess reduceTransparency -bool "$OLD"; fi; }
trap restore EXIT
defaults write com.apple.universalaccess reduceTransparency -bool false
export NATIVE_EXPECT_STANDARD_TRANSPARENCY=1
bash scripts/native-test.sh
defaults write com.apple.universalaccess reduceTransparency -bool true
mkdir -p "$OUT/reduced-transparency"
python3 -m http.server 18765 --bind 127.0.0.1 --directory tests/native/fixtures > "$OUT/reduced-transparency/fixture-server.log" 2>&1 &
SERVER_PID=$!
sleep 1
./dist/MavisoSelfTest.app/Contents/MacOS/MavisoSelfTest --output "$OUT/reduced-transparency" --expect-reduced-transparency 2>&1 | tee "$OUT/reduced-transparency/runtime.log"
