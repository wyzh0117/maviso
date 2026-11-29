#!/bin/bash
set -euo pipefail
if [[ $# -ne 4 ]];then echo 'Usage: native-final-gates.sh HARNESS RESOURCES OUTPUT_DIRECTORY APP' >&2;exit 64;fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
BIN="$1";RES="$2";OUT="$3";APP="$4"
[[ -x "$BIN" && ! -L "$BIN" && -d "$RES" && -d "$APP" ]] || { echo 'Native gate inputs are missing.' >&2;exit 66; }
[[ ! -L "$OUT" ]] || { echo 'Native gate output must not be a symlink.' >&2;exit 66; }
unset MAVISO_MODEL_TEST_KEY MAVISO_DEEPSEEK_TEST_KEY OPENAI_API_KEY DEEPSEEK_API_KEY ANTHROPIC_API_KEY GEMINI_API_KEY GROQ_API_KEY MISTRAL_API_KEY COHERE_API_KEY AZURE_OPENAI_API_KEY
mkdir -p "$OUT/gates" "$OUT/logs"
[[ ! -L "$OUT/gates" && ! -L "$OUT/logs" ]] || { echo 'Native gate output directories must not be symlinks.' >&2;exit 66; }
for name in fixture-server workspace editor ime import save-picker model-cancel real-browser public-media acceptance-gaps document-review shipped-lifecycle;do
 [[ ! -e "$OUT/logs/$name.log" && ! -L "$OUT/logs/$name.log" ]] || { echo "Native gate log already exists: $name" >&2;exit 66; }
done
[[ ! -e "$OUT/gate-summary.json" && ! -L "$OUT/gate-summary.json" ]] || { echo 'Native gate summary already exists.' >&2;exit 66; }
OUT="$(cd "$OUT" && pwd -P)"
set -o noclobber
quiet_ci_notifications(){
 local uid service disabled attempt
 uid="$(id -u)"
 [[ "$uid" =~ ^[0-9]+$ ]] || { echo 'CI quiet-desktop preflight: invalid user ID; native gates were not started.' >&2;return 1; }
 service="gui/$uid/com.apple.UserNotificationCenterAgent"
 # macOS 26 banner windows belong to UserNotificationCenter.app, which this
 # on-demand agent launches. Disable first to prevent relaunch during bootout.
 launchctl disable "user/$uid/com.apple.UserNotificationCenterAgent" || { echo "CI quiet-desktop preflight: cannot disable $service; check the macOS runner's launchctl permissions. Native gates were not started." >&2;return 1; }
 if launchctl print "$service" >/dev/null 2>&1;then launchctl bootout "$service" || true;fi
 for ((attempt=0;attempt<20;attempt++));do
  if ! launchctl print "$service" >/dev/null 2>&1;then
   disabled="$(LC_ALL=C launchctl print-disabled "user/$uid")" || { echo 'CI quiet-desktop preflight: cannot inspect disabled launch services. Native gates were not started.' >&2;return 1; }
   [[ "$disabled" == *'"com.apple.UserNotificationCenterAgent" => disabled'* ]] || { echo "CI quiet-desktop preflight: $service is not disabled; notification banners remain enabled. Native gates were not started." >&2;return 1; }
   printf 'CI quiet desktop verified: notification banners disabled.\n'
   return 0
  fi
  sleep 0.25
 done
 echo "CI quiet-desktop preflight: $service did not unload; notification banners cannot be suppressed. Check the macOS runner's launchctl service state. Native gates were not started." >&2
 return 1
}
if [[ "${GITHUB_ACTIONS:-}" == true ]];then quiet_ci_notifications;fi
source scripts/native-fixture-server.sh
REVIEW=""
cleanup(){
 local status=$?
 stop_native_fixture_server || true
 if [[ -n "$REVIEW" && -d "$REVIEW" && ! -L "$REVIEW" ]];then rm -r -- "$REVIEW";fi
 return "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
start_native_fixture_server "$ROOT/tests/native/fixtures" "$OUT/logs/fixture-server.log"

validate_gate(){
 python3 - "$1" "$2" <<'PY'
import json,pathlib,sys
path,name=sys.argv[1:]
p=pathlib.Path(path)
assert p.is_file() and not p.is_symlink(),(name,'unsafe or missing result')
r=json.loads(p.read_text())
status=r.get('status')
checks=r.get('checks')
assert isinstance(checks,list) and checks and all(isinstance(x,dict) and x.get('passed') is True for x in checks),(name,status,checks)
if name=='document-review':assert status=='document_review_preflight_passed',(name,status)
elif name=='shipped-lifecycle':assert status=='passed',(name,status)
else:assert status in {'passed','partial_ui_passed'},(name,status)
PY
}

run_gate(){
 local name="$1";shift
 local dir="$OUT/gates/$name"
 local result="$dir/results.json"
 [[ "$name" != shipped-lifecycle ]] || result="$dir/shipped-lifecycle-results.json"
 [[ ! -e "$dir" && ! -L "$dir" ]] || { echo "Native gate output already exists: $name" >&2;exit 66; }
 mkdir -p "$dir"
 printf 'START %s\n' "$name"
 "$BIN" "$@" --resources "$RES" --output "$dir" > "$OUT/logs/$name.log" 2>&1
 validate_gate "$result" "$name"
}

run_gate workspace --workspace-preflight
run_gate editor --editor-preflight
run_gate ime --ime-preflight
run_gate import --import-preflight
run_gate save-picker --save-picker-preflight
run_gate model-cancel --model-cancel-preflight
run_gate real-browser --real-browser-preflight
run_gate public-media --public-media-preflight
run_gate acceptance-gaps --acceptance-gaps-preflight

[[ ! -e "$OUT/gates/document-review" && ! -L "$OUT/gates/document-review" ]] || { echo 'Native gate output already exists: document-review' >&2;exit 66; }
# A fresh CI runner home may not have the standard Downloads folder yet; the
# gate still requires a fresh owner-only directory directly under real Downloads.
mkdir -p "$HOME/Downloads"
REVIEW="$(mktemp -d "$HOME/Downloads/maviso-document-review-XXXXXX")"
chmod 700 "$REVIEW"
printf 'START document-review\n'
set +e
"$BIN" --document-review-preflight --resources "$RES" --output "$REVIEW" > "$OUT/logs/document-review.log" 2>&1
REVIEW_STATUS=$?
set -e
mv "$REVIEW" "$OUT/gates/document-review"
REVIEW=""
validate_gate "$OUT/gates/document-review/results.json" document-review
[[ "$REVIEW_STATUS" == 0 ]]

run_gate shipped-lifecycle --shipped-lifecycle-preflight --app "$APP" --cold-bundle-manifest "$OUT/gates/acceptance-gaps/c08-cold-reopen-input.json"

python3 - "$OUT" <<'PY'
import hashlib,json,os,pathlib,subprocess,sys
out=pathlib.Path(sys.argv[1]);entries=[]
expected={'workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'}
directories=sorted((out/'gates').iterdir(),key=lambda path:path.name)
assert len(directories)==len(expected) and {directory.name for directory in directories}==expected,entries
for directory in directories:
 assert directory.is_dir() and not directory.is_symlink(),(directory.name,'unsafe gate directory')
 path=directory/'shipped-lifecycle-results.json' if directory.name=='shipped-lifecycle' else directory/'results.json'
 r=json.loads(path.read_text())
 checks=r['checks'];screenshots=r.get('screenshots',[])
 assert isinstance(screenshots,list),(directory.name,'invalid screenshots')
 entries.append({'name':directory.name,'status':r['status'],'checks':len(checks),
                 'passed':sum(check.get('passed') is True for check in checks),
                 'screenshots':len(screenshots),'result':str(path.relative_to(out)),
                 'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
summary={'status':'passed','sourceCommit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'gates':entries}
path=out/'gate-summary.json'
fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_NOFOLLOW',0),0o600)
with os.fdopen(fd,'w') as stream:stream.write(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print('ALL SECRET-FREE NATIVE GATES PASSED')
PY
