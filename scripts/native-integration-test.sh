#!/bin/bash
set -euo pipefail
# Keep the key in this shell's unexported memory. No build tool, fixture server,
# logger, codesigner, or preference command inherits it.
NATIVE_SECRET="${MAVISO_DEEPSEEK_TEST_KEY:-}"
unset MAVISO_DEEPSEEK_TEST_KEY
if [[ "$(uname -s)" != Darwin ]];then echo 'Full native integration requires macOS 26+; no native product test was run.' >&2;exit 78;fi
if [[ "${NATIVE_LIVE_REQUIRED:-0}" == 1 && -z "$NATIVE_SECRET" ]];then echo 'Required live acceptance secret is absent; a skipped live gate cannot pass.' >&2;exit 65;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
MODE="${1:---all}"
[[ "$MODE" == --all || "$MODE" == --build-only || "$MODE" == --run-only ]] || { echo 'Usage: native-integration-test.sh [--build-only|--run-only]' >&2;exit 64; }
if [[ -n "$NATIVE_SECRET" && "$MODE" != --run-only ]];then echo 'Secret-enabled acceptance requires --run-only after a separate secret-free --build-only step.' >&2;exit 64;fi
OUT="${NATIVE_INTEGRATION_ARTIFACTS:-$ROOT/artifacts/native-integration}"
mkdir -p "$OUT" dist/native-acceptance
if [[ "$MODE" != --run-only ]];then
 node scripts/native-sanitizer-probe.mjs
 bash scripts/native-build.sh --full 2>&1 | tee "$OUT/build.log"
 BIN="$(swift build --package-path apps/macos --configuration "${CONFIGURATION:-debug}" --show-bin-path)/MavisoIntegrationTest"
 printf '%s\n' "$BIN" > dist/native-acceptance/executable-path.txt
 shasum -a 256 "$BIN" > dist/native-acceptance/executable.sha256
 bash scripts/native-relocation-test.sh "$BIN" "$OUT"
 if [[ "$MODE" == --build-only ]];then exit 0;fi
fi
IFS= read -r BIN < dist/native-acceptance/executable-path.txt
[[ "$BIN" == "$ROOT/apps/macos/.build/"* && -x "$BIN" ]] || { echo 'Prebuilt trusted native harness is missing.' >&2;exit 66; }
shasum -a 256 -c dist/native-acceptance/executable.sha256
IFS= read -r RELOCATED_APP < dist/native-acceptance/relocated-app-path.txt
[[ "$RELOCATED_APP" == "$ROOT/dist/native-acceptance/Relocated 满视 Workspace/Maviso.app" && -d "$RELOCATED_APP" ]] || { echo 'Verified relocated product is missing.' >&2;exit 66; }
shasum -a 256 -c dist/native-acceptance/relocated-zip.sha256
/usr/bin/codesign --verify --deep --strict "$RELOCATED_APP"
source scripts/native-preferences.sh
source scripts/native-fixture-server.sh
ORIGINAL="$(normalize_preference_bool "$(defaults read com.apple.universalaccess reduceTransparency 2>/dev/null || echo absent)")"
cleanup(){
 local status=$?
 stop_native_fixture_server
 if [[ "$ORIGINAL" == absent ]];then defaults delete com.apple.universalaccess reduceTransparency 2>/dev/null || true;else defaults write com.apple.universalaccess reduceTransparency -bool "$ORIGINAL";fi
 if [[ -f "$OUT/temporary-keychain-service.txt" ]];then
  local service;IFS= read -r service < "$OUT/temporary-keychain-service.txt" || true
  if [[ "$service" =~ ^app\.maviso\.integration\.[A-Za-z0-9-]+$ ]];then
   security delete-generic-password -s "$service" >/dev/null 2>&1 || true
   local found=0;security find-generic-password -s "$service" >/dev/null 2>&1 || found=$?
   if [[ "$found" == 44 ]];then printf 'true\n' > "$OUT/keychain-cleanup.txt";else printf 'false\n' > "$OUT/keychain-cleanup.txt";status=1;fi
  else status=1;fi
 fi
 # The only additional recipient of the env key is this explicitly secret-aware
 # literal scanner. Matching artifacts are deleted; neither key nor matching bytes print.
 if ! MAVISO_DEEPSEEK_TEST_KEY="$NATIVE_SECRET" python3 - "$OUT" "$ROOT" <<'PY'
import json,os,pathlib,sys,zipfile
secret=os.environ.get('MAVISO_DEEPSEEK_TEST_KEY','').encode()
out=pathlib.Path(sys.argv[1]);root=pathlib.Path(sys.argv[2]);leaked=False;scan_failed=False
scopes=[out]+[root/name for name in ['apps','packages','workers','scripts','tests','docs','runtime','dist/workspace','dist/worker','dist/Maviso.app','dist/Maviso-macos26-arm64.zip','dist/native-acceptance']]
def contains(stream):
    tail=b''
    while True:
        chunk=stream.read(1024*1024)
        if not chunk:return False
        data=tail+chunk
        if secret in data:return True
        tail=data[-max(0,len(secret)-1):]
if secret:
    seen=set()
    for scope in scopes:
        files=scope.rglob('*') if scope.is_dir() else [scope]
        for file in files:
            if not file.is_file() or file.is_symlink() or file in seen:continue
            seen.add(file)
            try:
                with file.open('rb') as stream:found=contains(stream)
                if file.suffix.lower()=='.zip' and not found:
                    with zipfile.ZipFile(file) as archive:
                        for item in archive.infolist():
                            if not item.is_dir():
                                with archive.open(item) as stream:
                                    if contains(stream):found=True;break
                if found:
                    leaked=True
                    if file.is_relative_to(out) or file.is_relative_to(root/'dist'):file.unlink()
            except Exception:scan_failed=True
safe=not leaked and not scan_failed
(out/'secret-literal-scan.txt').write_text(('passed' if secret else 'not_requested')+'\n' if safe else 'failed; release blocked; matching artifacts removed\n')
(out/'artifact-upload-safe.json').write_text(json.dumps({'safe':safe,'literalScan':'passed' if secret and safe else 'not_requested' if safe else 'failed','scopes':['evidence','source','app bundle','ZIP entries']})+'\n')
if not safe:sys.exit('Acceptance artifact scan failed; release blocked without disclosing matching content.')
PY
 then status=1;fi
 NATIVE_SECRET='';trap - EXIT;exit "$status"
}
trap cleanup EXIT
defaults write com.apple.universalaccess reduceTransparency -bool false
start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/fixture-server.log"
# This precompiled test target uses exact shipped Resources. The shipped Maviso
# executable never reads acceptance secrets or enables test policy from environment.
MAVISO_DEEPSEEK_TEST_KEY="$NATIVE_SECRET" "$BIN" --resources "$RELOCATED_APP/Contents/Resources" --output "$OUT" 2>&1 | tee "$OUT/runtime.log"
python3 - "$OUT/results.json" <<'PY'
import json,sys
result=json.load(open(sys.argv[1]))
assert result['status']=='passed',result
assert all(check['passed'] for check in result['checks']),result
assert len(result['screenshots'])>=5,result
if __import__('os').environ.get('NATIVE_LIVE_REQUIRED')=='1':assert result.get('liveModelGate',{}).get('status')=='passed','Required live acceptance did not pass'
PY
