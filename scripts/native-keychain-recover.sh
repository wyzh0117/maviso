#!/bin/bash
set -euo pipefail
if [[ $# -lt 2 || $# -gt 3 ]];then echo 'Usage: native-keychain-recover.sh HARNESS OUTPUT_DIRECTORY [PRIVATE_TEST_SESSION]' >&2;exit 64;fi
BIN="$1";OUT="$2";EXPLICIT="${3:-}";OUT_ARG="$OUT"
[[ ! -L "$OUT_ARG" ]] || { echo 'Keychain recovery output must not be a symlink.' >&2;exit 66; }
mkdir -p "$OUT_ARG"
OUT="$(cd "$OUT_ARG" && pwd -P)"
[[ -d "$OUT" && ! -L "$OUT" ]] || exit 66
for name in keychain-recovery.txt keychain-recovery.log;do
 [[ ! -e "$OUT/$name" && ! -L "$OUT/$name" || -f "$OUT/$name" && ! -L "$OUT/$name" ]] || { echo "Unsafe Keychain recovery output: $name" >&2;exit 66; }
done
write_marker(){
 python3 - "$OUT/keychain-recovery.txt" "$1" <<'PY'
import os,sys
path,value=sys.argv[1:]
flags=os.O_WRONLY|os.O_CREAT|os.O_TRUNC|getattr(os,'O_NOFOLLOW',0)
fd=os.open(path,flags,0o600)
with os.fdopen(fd,'w') as stream:stream.write(value+'\n')
PY
}
fail(){ write_marker failed || true;exit "${1:-1}"; }
[[ -f "$BIN" && -x "$BIN" && ! -L "$BIN" ]] || fail 66
SCOPE=""
if [[ -n "$EXPLICIT" ]];then
 [[ "$EXPLICIT" == "$OUT_ARG/private-test-session" || "$EXPLICIT" == "$OUT/private-test-session" ]] || fail 64
 SCOPE="$OUT/private-test-session"
elif [[ -e "$OUT/scope.json" || -L "$OUT/scope.json" || -e "$OUT/keychain-owner.json" || -L "$OUT/keychain-owner.json" ]];then
 SCOPE="$OUT"
elif [[ -e "$OUT/private-test-session" || -L "$OUT/private-test-session" ]];then
 SCOPE="$OUT/private-test-session"
else
 if [[ -e "$OUT/keychain-cleanup.txt" || -L "$OUT/keychain-cleanup.txt" ]];then
  [[ -f "$OUT/keychain-cleanup.txt" && ! -L "$OUT/keychain-cleanup.txt" && "$(<"$OUT/keychain-cleanup.txt")" == true ]] || fail
 fi
 [[ ! -e "$OUT/temporary-keychain-service.txt" && ! -L "$OUT/temporary-keychain-service.txt" ]] || fail
 if [[ -e "$OUT/results.json" || -L "$OUT/results.json" ]];then
  [[ -f "$OUT/results.json" && ! -L "$OUT/results.json" ]] || fail 66
  if python3 - "$OUT/results.json" <<'PY'
import json,sys
try:r=json.load(open(sys.argv[1]))
except Exception:raise SystemExit(0)
if not isinstance(r,dict):raise SystemExit(0)
if 'liveModelGate' in r and not isinstance(r['liveModelGate'],dict):raise SystemExit(0)
g=r.get('liveModelGate',{})
raise SystemExit(0 if g.get('keychainCreated') is True or g.get('credentialStore')=='unique temporary real Keychain item' or g.get('credentialCleanup')=='cleanup_pending' else 1)
PY
  then fail;fi
 fi
 write_marker confirmed_absent
 exit 0
fi
[[ -d "$SCOPE" && ! -L "$SCOPE" ]] || fail 66
[[ -f "$SCOPE/scope.json" && ! -L "$SCOPE/scope.json" ]] || fail 66
if [[ -e "$SCOPE/keychain-owner.json" || -L "$SCOPE/keychain-owner.json" ]];then
 [[ -f "$SCOPE/keychain-owner.json" && ! -L "$SCOPE/keychain-owner.json" ]] || fail 66
fi
if "$BIN" --formal-keychain-fixture "$SCOPE" cleanup > "$OUT/keychain-recovery.log" 2>&1;then
 if [[ "$SCOPE" == "$OUT/private-test-session" ]];then rm -r -- "$SCOPE";fi
 write_marker recovered_and_absent
else
 fail
fi
