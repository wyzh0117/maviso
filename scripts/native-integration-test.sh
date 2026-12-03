#!/bin/bash
set -euo pipefail
# Keep the key in this shell's unexported memory. No build tool, fixture server,
# logger, codesigner, or preference command inherits it.
NATIVE_SECRET="${MAVISO_MODEL_TEST_KEY:-${MAVISO_DEEPSEEK_TEST_KEY:-}}"
unset MAVISO_MODEL_TEST_KEY MAVISO_DEEPSEEK_TEST_KEY
FORMAL_LIVE="${NATIVE_FORMAL_LIVE:-0}"
LIVE_GATES="${NATIVE_INCLUDE_LIVE_GATES:-0}"
LIVE_GATE_FAILED=0
MODEL_PROVIDER="${MAVISO_TEST_PROVIDER:-deepseek}"
MODEL_BASE_URL="${MAVISO_TEST_BASE_URL:-https://api.deepseek.com}"
MODEL_ID="${MAVISO_TEST_MODEL:-}"
[[ "$FORMAL_LIVE" == 0 || "$FORMAL_LIVE" == 1 ]] || { echo 'NATIVE_FORMAL_LIVE must be 0 or 1.' >&2;exit 64; }
[[ "$LIVE_GATES" == 0 || "$LIVE_GATES" == 1 ]] || { echo 'NATIVE_INCLUDE_LIVE_GATES must be 0 or 1.' >&2;exit 64; }
if [[ "$FORMAL_LIVE" == 1 && "$LIVE_GATES" != 1 ]];then echo 'Formal live acceptance requires the invalid-key and generation-race gates.' >&2;exit 65;fi
if [[ "$(uname -s)" != Darwin ]];then echo 'Full native integration requires macOS 26+; no native product test was run.' >&2;exit 78;fi
if [[ "${NATIVE_LIVE_REQUIRED:-0}" == 1 && -z "$NATIVE_SECRET" ]];then echo 'Required live acceptance secret is absent; a skipped live gate cannot pass.' >&2;exit 65;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
MODE="${1:---all}"
[[ "$MODE" == --all || "$MODE" == --build-only || "$MODE" == --run-only ]] || { echo 'Usage: native-integration-test.sh [--build-only|--run-only]' >&2;exit 64; }
if [[ -n "$NATIVE_SECRET" && "$MODE" != --run-only ]];then echo 'Secret-enabled acceptance requires --run-only after a separate secret-free --build-only step.' >&2;exit 64;fi
[[ "$MODEL_PROVIDER" == deepseek || "$MODEL_PROVIDER" == openai-compatible ]] || { echo 'MAVISO_TEST_PROVIDER must be deepseek or openai-compatible.' >&2;exit 64; }
if [[ "$FORMAL_LIVE" == 1 && -z "$NATIVE_SECRET" ]];then echo 'Formal live acceptance requires MAVISO_MODEL_TEST_KEY.' >&2;exit 65;fi
if [[ "$LIVE_GATES" == 1 && ( "$FORMAL_LIVE" != 1 || -z "$NATIVE_SECRET" ) ]];then echo 'Supplemental live gates require formal live acceptance with MAVISO_MODEL_TEST_KEY.' >&2;exit 65;fi
OUT="${NATIVE_INTEGRATION_ARTIFACTS:-$ROOT/artifacts/native-integration}"
# The harness trust root is the build-artifacts directory, decoupled from the
# results directory: --build-only records the canonical harness scratch here,
# and every --run-only (including a credential-free baseline writing results to
# a separate NATIVE_INTEGRATION_ARTIFACTS) verifies that same recorded harness.
BUILD_OUT="${NATIVE_INTEGRATION_BUILD_ARTIFACTS:-$ROOT/artifacts/native-integration}"
mkdir -p "$OUT" "$BUILD_OUT" dist/native-acceptance
OUT="$(cd "$OUT" && pwd -P)"
BUILD_OUT="$(cd "$BUILD_OUT" && pwd -P)"
HARNESS_SCRATCH="$BUILD_OUT/swiftpm-harness"
if [[ "$MODE" != --run-only ]];then
 node scripts/native-sanitizer-probe.mjs
 bash scripts/native-build.sh --full 2>&1 | tee "$BUILD_OUT/build.log"
 # Keep the test-only initializer internal: compile only this Release harness
 # testable in an isolated scratch path, after the production products built.
 swift build --package-path apps/macos --configuration "${CONFIGURATION:-debug}" \
  --product MavisoIntegrationTest --scratch-path "$HARNESS_SCRATCH" -Xswiftc -enable-testing
 BIN="$(swift build --package-path apps/macos --configuration "${CONFIGURATION:-debug}" \
  --product MavisoIntegrationTest --scratch-path "$HARNESS_SCRATCH" --show-bin-path)/MavisoIntegrationTest"
 printf '%s\n' "$BIN" > dist/native-acceptance/executable-path.txt
 shasum -a 256 "$BIN" > dist/native-acceptance/executable.sha256
 bash scripts/native-relocation-test.sh "$BIN" "$BUILD_OUT"
 if [[ "$MODE" == --build-only ]];then exit 0;fi
fi
IFS= read -r BIN < dist/native-acceptance/executable-path.txt
source scripts/native-harness-path.sh
require_trusted_native_harness "$BUILD_OUT" "$BIN"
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
 bash scripts/native-keychain-recover.sh "$BIN" "$OUT" || status=1
 if [[ "$LIVE_GATES" == 1 ]];then
  for gate in invalid-key generation-race;do
   marker="$OUT/integration-gates/$gate/keychain-recovery.txt"
   if [[ ! -f "$marker" || -L "$marker" || "$(<"$marker")" == failed ]];then
    bash scripts/native-keychain-recover.sh "$BIN" "$OUT/integration-gates/$gate" || status=1
   fi
  done
 fi
 if [[ "$ORIGINAL" == absent ]];then defaults delete com.apple.universalaccess reduceTransparency 2>/dev/null || true;else defaults write com.apple.universalaccess reduceTransparency -bool "$ORIGINAL" 2>/dev/null || true;fi
 if [[ -n "$NATIVE_SECRET" ]];then
  # An interrupted run (watchdog deadline, host termination) never reaches the in-process
  # removal of the temporary public model config. That directory holds no credential, so it
  # is removed here -- but only after refusing symlinks and anything outside this run root --
  # and only then may the run be reported as interrupted-but-cleaned.
  if [[ -e "$OUT/private-test-session" || -L "$OUT/private-test-session" ]];then
   if [[ -L "$OUT/private-test-session" || ! -d "$OUT/private-test-session" ]];then
    printf 'failed\n' > "$OUT/session-credential-cleanup.txt";status=1;cleanup_verdict=failed
   else
    rm -rf -- "$OUT/private-test-session" || { printf 'failed\n' > "$OUT/session-credential-cleanup.txt";status=1;cleanup_verdict=failed; }
   fi
  fi
  if [[ "${cleanup_verdict:-}" != failed ]];then
  # cleanup-verdict-classifier-begin (stable extraction marker; tests/native/cleanup-verdict.test.mjs)
cleanup_verdict="$(python3 - "$OUT/results.json" "$OUT/private-test-session" "$FORMAL_LIVE" "$LIVE_GATE_FAILED" <<'PY'
import json,pathlib,sys
results=pathlib.Path(sys.argv[1])
recovery=results.with_name('keychain-recovery.txt')
session=pathlib.Path(sys.argv[2])
formal=sys.argv[3]=='1'
live_gate_failed=len(sys.argv)>4 and sys.argv[4]=='1'
def plain_text(path):
    if not path.is_file() or path.is_symlink():return ''
    try:return path.read_text().strip()
    except Exception:return ''
recovery_state=plain_text(recovery)
recovered=recovery_state in {'confirmed_absent','recovered_and_absent'}
session_removed=not session.exists() and not session.is_symlink()
if not results.is_file():
    # An interrupted run (watchdog deadline, host termination) cannot write results.json.
    # Its credential state must still be reported honestly: cleaned only when Keychain
    # absence was positively confirmed and the temporary session root is gone.
    print(('failed_but_cleaned' if live_gate_failed else 'interrupted_but_cleaned') if recovered and session_removed else 'failed')
    raise SystemExit(0)
try:
    result=json.loads(results.read_text())
except Exception:
    print('failed')
    raise SystemExit(0)
if not isinstance(result,dict):
    print('failed')
    raise SystemExit(0)
gate=result.get('liveModelGate',{})
if not isinstance(gate,dict):gate={}
run_status=result.get('status')
expected_store=('unique temporary real Keychain item' if formal else 'in-memory native test session')
expected_credentialCleanup=('deleted and absent' if formal else 'cleared')
keychain_cleanup_ok=(not formal) or plain_text(results.with_name('keychain-cleanup.txt'))=='true'
worker_ok=(not formal) or (gate.get('workerStopped') is True and result.get('ownedWorkerStopped') is True)
cleanup_ok=(gate.get('credentialStore')==expected_store
    and gate.get('credentialCleanup')==expected_credentialCleanup
    and (formal or gate.get('keychainPersistence')=='not used')
    and session_removed and recovered
    and keychain_cleanup_ok and worker_ok)
if run_status=='passed':
    # Success requires both the acceptance run and its live gate to pass, plus every
    # independently recorded cleanup evidence. A passed gate alone is insufficient.
    print('cleared' if gate.get('status')=='passed' and cleanup_ok else 'failed')
elif run_status=='failed':
    # The acceptance run may fail before or after the live gate. Report the distinct
    # cleanup fact without claiming acceptance success; the shell mapping keeps it nonzero.
    print('failed_but_cleaned' if cleanup_ok else 'failed')
else:
    print('failed')
PY
)"
  # cleanup-verdict-classifier-end
  fi
  # cleanup-verdict-mapping-begin (stable extraction marker; tests/native/cleanup-verdict.test.mjs)
  case "$cleanup_verdict" in
   cleared)printf 'cleared; temporary credential storage cleaned; temporary public config removed\n' > "$OUT/session-credential-cleanup.txt";;
   failed_but_cleaned)printf 'failed_but_cleaned; acceptance failed but temporary credential storage is confirmed cleaned; temporary public config removed\n' > "$OUT/session-credential-cleanup.txt";status=1;;
   interrupted_but_cleaned)printf 'interrupted_but_cleaned; credential storage confirmed absent after an interrupted run; temporary public config removed\n' > "$OUT/session-credential-cleanup.txt";;
   *)printf 'failed\n' > "$OUT/session-credential-cleanup.txt";status=1;;
  esac
  # cleanup-verdict-mapping-end
 else printf 'not_requested\n' > "$OUT/session-credential-cleanup.txt";fi
 # The only additional recipient of the env key is this explicitly secret-aware
 # literal scanner. Matching artifacts are deleted; neither key nor matching bytes print.
 if ! MAVISO_MODEL_TEST_KEY="$NATIVE_SECRET" python3 - "$OUT" "$ROOT" <<'PY'
import json,os,pathlib,sys,zipfile
secret=os.environ.get('MAVISO_MODEL_TEST_KEY','').encode()
out=pathlib.Path(sys.argv[1]);root=pathlib.Path(sys.argv[2]);leaked=False;scan_failed=False;invalid_zip_containers=[]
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
                if not found and zipfile.is_zipfile(file):
                    with zipfile.ZipFile(file) as archive:
                        for item in archive.infolist():
                            if not item.is_dir():
                                with archive.open(item) as stream:
                                    if contains(stream):found=True;break
                if found:
                    leaked=True
                    if file.is_relative_to(out) or file.is_relative_to(root/'dist'):file.unlink()
            except zipfile.BadZipFile:
                invalid_zip_containers.append(file)
            except Exception:scan_failed=True
safe=not leaked and not scan_failed
(out/'secret-literal-scan.txt').write_text(('passed' if secret else 'not_requested')+'\n' if safe else 'failed; release blocked; matching artifacts removed\n')
(out/'artifact-upload-safe.json').write_text(json.dumps({'safe':safe,'literalScan':'passed' if secret and safe else 'not_requested' if safe else 'failed','scopes':['evidence','source','app bundle','ZIP entries'],'ignoredInvalidZipContainers':len(invalid_zip_containers)})+'\n')
if not safe:sys.exit('Acceptance artifact scan failed; release blocked without disclosing matching content.')
PY
 then status=1;fi
 NATIVE_SECRET='';trap - EXIT;exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
bash scripts/native-keychain-recover.sh "$BIN" "$OUT"
defaults write com.apple.universalaccess reduceTransparency -bool false 2>/dev/null || true
start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/fixture-server.log"
# This precompiled test target uses exact shipped Resources. The shipped Maviso
# executable never reads acceptance secrets or enables test policy from environment.
LIVE_ARGS=(--model-provider "$MODEL_PROVIDER" --model-base-url "$MODEL_BASE_URL")
if [[ -n "$MODEL_ID" ]];then LIVE_ARGS+=(--model-id "$MODEL_ID");fi
if [[ "$LIVE_GATES" == 1 ]];then
 for gate in invalid-key generation-race;do [[ ! -e "$OUT/integration-gates/$gate" ]] || { echo "Supplemental live gate output already exists: $gate" >&2;exit 66; };done
 mkdir -p "$OUT/integration-gates/invalid-key" "$OUT/integration-gates/generation-race"
 if ! "$BIN" --invalid-key-preflight "${LIVE_ARGS[@]}" --resources "$RELOCATED_APP/Contents/Resources" --output "$OUT/integration-gates/invalid-key" 2>&1 | tee "$OUT/integration-gates/invalid-key/runtime.log";then LIVE_GATE_FAILED=1;exit 1;fi
 if ! bash scripts/native-keychain-recover.sh "$BIN" "$OUT/integration-gates/invalid-key";then LIVE_GATE_FAILED=1;exit 1;fi
 if ! printf '%s\n' "$NATIVE_SECRET" | "$BIN" --generation-race-live "${LIVE_ARGS[@]}" --resources "$RELOCATED_APP/Contents/Resources" --output "$OUT/integration-gates/generation-race" 2>&1 | tee "$OUT/integration-gates/generation-race/runtime.log";then LIVE_GATE_FAILED=1;exit 1;fi
 if ! bash scripts/native-keychain-recover.sh "$BIN" "$OUT/integration-gates/generation-race";then LIVE_GATE_FAILED=1;exit 1;fi
 if ! node scripts/release-verify.mjs --generation-race < "$OUT/integration-gates/generation-race/generation-race-results.json";then LIVE_GATE_FAILED=1;exit 1;fi
fi
if [[ "$FORMAL_LIVE" == 1 ]];then
 printf '%s\n' "$NATIVE_SECRET" | "$BIN" "${LIVE_ARGS[@]}" --formal-live --resources "$RELOCATED_APP/Contents/Resources" --output "$OUT" 2>&1 | tee "$OUT/runtime.log"
else
 MAVISO_MODEL_TEST_KEY="$NATIVE_SECRET" "$BIN" "${LIVE_ARGS[@]}" --resources "$RELOCATED_APP/Contents/Resources" --output "$OUT" 2>&1 | tee "$OUT/runtime.log"
fi
python3 - "$OUT/results.json" "$OUT" "$LIVE_GATES" <<'PY'
import json,pathlib,sys
result=json.load(open(sys.argv[1]));out=pathlib.Path(sys.argv[2]);include=sys.argv[3]=='1'
assert result['status']=='passed',result
assert all(check['passed'] for check in result['checks']),result
assert len(result['screenshots'])>=5,result
if __import__('os').environ.get('NATIVE_LIVE_REQUIRED')=='1':assert result.get('liveModelGate',{}).get('status')=='passed','Required live acceptance did not pass'
if include:
 invalid=json.load(open(out/'integration-gates/invalid-key/invalid-credential-results.json'))
 assert invalid['status']=='passed' and len(invalid['http'])==len(invalid['httpOutcomes'])==1,invalid
 assert invalid['httpOutcomes'][0]['httpStatus']==401 and invalid['credentialCleanup']=='deleted and absent' and invalid['workerStopped'] is True,invalid
 race=json.load(open(out/'integration-gates/generation-race/generation-race-results.json'))
 assert race['status']=='passed' and all(check['passed'] for check in race['checks']),race
 assert race['credentialCleanup']=='deleted and absent' and race['workerStopped'] is True,race
 for gate in ['invalid-key','generation-race']:
  assert (out/'integration-gates'/gate/'keychain-recovery.txt').read_text().strip() in {'confirmed_absent','recovered_and_absent'}
PY
