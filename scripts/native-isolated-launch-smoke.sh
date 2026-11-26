#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
MODE="${1:-autoclose}"
[[ "$MODE" == autoclose || "$MODE" == last-window-close-slow-worker ]] || { echo 'Usage: native-isolated-launch-smoke.sh [autoclose|last-window-close-slow-worker]' >&2; exit 64; }
APP="$ROOT/dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker/Maviso-Isolated-Lifecycle.app"
OUT="$ROOT/dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker/smoke-evidence"
EXECUTABLE="$APP/Contents/MacOS/Maviso"
[[ -d "$APP" && -x "$EXECUTABLE" && -f "$APP/Contents/Resources/Workspace/index.html" && -f "$APP/Contents/Resources/Worker/worker.cjs" && -x "$APP/Contents/Resources/Runtime/node/bin/node" ]] || { echo 'Isolated candidate app is incomplete.' >&2; exit 66; }
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")" == 'app.maviso.Maviso.IsolatedAcceptance.v3.lifecycleSlowWorker' ]] || { echo 'Refusing an app bundle without the unique isolated lifecycle acceptance identifier.' >&2; exit 64; }
codesign --verify --strict "$APP"
mkdir -p "$OUT"
APP_HASH="$(shasum -a 256 "$EXECUTABLE" | awk '{print $1}')"
TMP_PARENT="$(cd "${TMPDIR:-/tmp}" && pwd -P)"
TOKEN="$(uuidgen | tr '[:upper:]' '[:lower:]')"
SESSION_TOKEN="$(uuidgen | tr '[:upper:]' '[:lower:]')"
[[ "$TOKEN" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ && "$SESSION_TOKEN" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo 'Unable to allocate isolated session identity.' >&2; exit 70; }
BOOTSTRAP_ROOT="$TMP_PARENT/Maviso-Isolated-Bootstrap-$TOKEN"
mkdir -m 700 "$BOOTSTRAP_ROOT"
printf '%s' "$TOKEN" > "$BOOTSTRAP_ROOT/.owner"
chmod 600 "$BOOTSTRAP_ROOT/.owner"
SESSION_ROOT="$TMP_PARENT/Maviso-Isolated-Acceptance-$SESSION_TOKEN"
[[ ! -e "$SESSION_ROOT" && ! -L "$SESSION_ROOT" ]] || { echo 'Isolated session path already exists.' >&2; exit 73; }
LOG="$OUT/app-launch-$MODE.log"
RESULT="$OUT/app-launch-$MODE-result.txt"
rm -f "$LOG" "$RESULT"
LAUNCH_ARGS=(--maviso-isolated-acceptance-root "$SESSION_ROOT")
if [[ "$MODE" == autoclose ]];then LAUNCH_ARGS+=(--maviso-isolated-acceptance-autoclose);else LAUNCH_ARGS+=(--maviso-isolated-acceptance-close-last-window --maviso-isolated-acceptance-slow-worker-shutdown);fi
env -i HOME="$BOOTSTRAP_ROOT" CFFIXED_USER_HOME="$BOOTSTRAP_ROOT" TMPDIR="$TMP_PARENT" PATH="/usr/bin:/bin:/usr/sbin:/sbin" LANG="en_US.UTF-8" __CF_USER_TEXT_ENCODING="0x1F5:0x0:0x0" "$EXECUTABLE" "${LAUNCH_ARGS[@]}" >"$LOG" 2>&1 &
PID=$!
DEADLINE=$((SECONDS+40))
while (( SECONDS < DEADLINE )); do
  kill -0 "$PID" 2>/dev/null || break
  PROCESS_STATE="$(ps -o stat= -p "$PID" 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ -z "$PROCESS_STATE" || "$PROCESS_STATE" == Z* ]]; then break; fi
  sleep 0.25
done
PROCESS_STATE="$(ps -o stat= -p "$PID" 2>/dev/null | tr -d '[:space:]' || true)"
if kill -0 "$PID" 2>/dev/null && [[ -n "$PROCESS_STATE" && "$PROCESS_STATE" != Z* ]]; then
  printf 'status=timeout\nmode=%s\npid=%s\nexecutable=%s\nsha256=%s\nsession_root=%s\nbootstrap_root=%s\n' "$MODE" "$PID" "$EXECUTABLE" "$APP_HASH" "$SESSION_ROOT" "$BOOTSTRAP_ROOT" > "$RESULT"
  cat "$RESULT"
  cat "$LOG" >&2
  echo 'App did not exit within 40 seconds; it was left untouched and its isolated root was preserved.' >&2
  exit 124
fi
STATUS=0
if wait "$PID"; then STATUS=0; else STATUS=$?; fi
READY=false
if grep -q '^MAVISO_ISOLATED_READY ' "$LOG"; then READY=true; fi
TERMINATION_LIFECYCLE_COMPLETE=true
if [[ "$MODE" == autoclose ]];then
  MARKERS=(MAVISO_ISOLATED_AUTOCLOSE_ARMED MAVISO_ISOLATED_AUTOCLOSE_SCHEDULED 'MAVISO_ISOLATED_TERMINATE_REQUESTED source=ready' MAVISO_ISOLATED_WORKER_STOP_BEGIN 'MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=true' MAVISO_ISOLATED_TERMINATE_CALLBACK MAVISO_ISOLATED_WILL_TERMINATE MAVISO_ISOLATED_CLEANUP_COMPLETE)
  FAILURE_PATTERN='^MAVISO_ISOLATED_(STARTUP_TIMEOUT|WORKER_START_FAILED|WORKER_STILL_RUNNING_ROOT_RETAINED|CLEANUP_RETAINED|LAUNCH_REFUSED)'
else
  MARKERS=(MAVISO_ISOLATED_LAST_WINDOW_CLOSE_ARMED MAVISO_ISOLATED_LAST_WINDOW_CLOSE_SCHEDULED MAVISO_ISOLATED_LAST_WINDOW_CLOSE_BEGIN MAVISO_ISOLATED_LAST_WINDOW_CLOSED MAVISO_ISOLATED_TERMINATE_CALLBACK MAVISO_ISOLATED_WORKER_STOP_BEGIN 'MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=true' MAVISO_ISOLATED_WILL_TERMINATE MAVISO_ISOLATED_CLEANUP_COMPLETE)
  FAILURE_PATTERN='^MAVISO_ISOLATED_(STARTUP_TIMEOUT|WORKER_START_FAILED|WORKER_STILL_RUNNING_ROOT_RETAINED|CLEANUP_RETAINED|LAUNCH_REFUSED|LAST_WINDOW_MISSING)'
fi
for MARKER in "${MARKERS[@]}"; do
  if ! grep -F -q "$MARKER" "$LOG"; then TERMINATION_LIFECYCLE_COMPLETE=false; fi
done
ROOT_CLEANED=false
if [[ ! -e "$SESSION_ROOT" && ! -L "$SESSION_ROOT" ]]; then ROOT_CLEANED=true; fi
SLOW_WORKER_DURATION_MS=not_applicable
if [[ "$MODE" == last-window-close-slow-worker ]];then
  SLOW_WORKER_DURATION_MS="$(sed -n 's/^MAVISO_ISOLATED_SLOW_WORKER_STOP_DURATION_MS=\([0-9][0-9]*\)$/\1/p' "$LOG" | tail -n 1)"
  if [[ ! "$SLOW_WORKER_DURATION_MS" =~ ^[0-9]+$ ]] || (( SLOW_WORKER_DURATION_MS < 900 || SLOW_WORKER_DURATION_MS > 4000 ));then TERMINATION_LIFECYCLE_COMPLETE=false;fi
fi
RESULT_STATUS=failed
if [[ "$STATUS" -eq 0 && "$READY" == true && "$TERMINATION_LIFECYCLE_COMPLETE" == true && "$ROOT_CLEANED" == true ]] && ! grep -E -q "$FAILURE_PATTERN" "$LOG"; then RESULT_STATUS=passed; fi
BOOTSTRAP_CLEANED=false
if [[ "$ROOT_CLEANED" == true && -d "$BOOTSTRAP_ROOT" && ! -L "$BOOTSTRAP_ROOT" && -f "$BOOTSTRAP_ROOT/.owner" && ! -L "$BOOTSTRAP_ROOT/.owner" && "$(cat "$BOOTSTRAP_ROOT/.owner")" == "$TOKEN" && "$(cd "$BOOTSTRAP_ROOT" && pwd -P)" == "$BOOTSTRAP_ROOT" && "$BOOTSTRAP_ROOT" == "$TMP_PARENT/Maviso-Isolated-Bootstrap-$TOKEN" ]]; then
  rm -rf "$BOOTSTRAP_ROOT"
  if [[ ! -e "$BOOTSTRAP_ROOT" && ! -L "$BOOTSTRAP_ROOT" ]]; then BOOTSTRAP_CLEANED=true; fi
fi
if [[ "$BOOTSTRAP_CLEANED" != true ]]; then RESULT_STATUS=failed; fi
printf 'status=%s\nmode=%s\nexit_code=%s\nready_after_worker_initialize=%s\ntermination_lifecycle_complete=%s\nslow_worker_stop_duration_ms=%s\nowned_session_root_cleaned=%s\nbootstrap_root_cleaned=%s\nexecutable=%s\nsha256=%s\nsession_root=%s\nlog=%s\n' "$RESULT_STATUS" "$MODE" "$STATUS" "$READY" "$TERMINATION_LIFECYCLE_COMPLETE" "$SLOW_WORKER_DURATION_MS" "$ROOT_CLEANED" "$BOOTSTRAP_CLEANED" "$EXECUTABLE" "$APP_HASH" "$SESSION_ROOT" "$LOG" > "$RESULT"
cat "$RESULT"
if [[ "$RESULT_STATUS" != passed ]]; then cat "$LOG"; exit 1; fi
printf 'App launch output: %s\n' "$LOG"
