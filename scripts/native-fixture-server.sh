#!/bin/bash
# Public static test fixture only; never an application-control listener.
NATIVE_FIXTURE_PID=""
start_native_fixture_server() {
  local directory="$1" log="$2" attempt
  python3 -u -m http.server 18765 --bind 127.0.0.1 --directory "$directory" > "$log" 2>&1 &
  NATIVE_FIXTURE_PID=$!
  for ((attempt=0;attempt<50;attempt++)); do
    if ! kill -0 "$NATIVE_FIXTURE_PID" 2>/dev/null; then cat "$log" >&2; return 1; fi
    if curl --fail --silent --max-time 1 http://127.0.0.1:18765/article.html > /dev/null; then return 0; fi
    sleep 0.1
  done
  echo 'Native fixture server did not become ready' >&2
  return 1
}
stop_native_fixture_server() {
  if [[ -n "${NATIVE_FIXTURE_PID:-}" ]]; then
    kill "$NATIVE_FIXTURE_PID" 2>/dev/null || true
    wait "$NATIVE_FIXTURE_PID" 2>/dev/null || true
    NATIVE_FIXTURE_PID=""
  fi
}
