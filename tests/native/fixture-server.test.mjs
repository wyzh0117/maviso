import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
test('native fixture server is ready before use, serves two consecutive sessions, and is reaped',()=>{
 const r=spawnSync('bash',['-c',`set -euo pipefail
 source scripts/native-fixture-server.sh
 LOG="$(mktemp)"
 trap 'stop_native_fixture_server; rm -f "$LOG"' EXIT
 start_native_fixture_server tests/native/fixtures "$LOG"
 FIRST="$(curl --fail --silent http://127.0.0.1:18765/article.html)"
 SECOND="$(curl --fail --silent http://127.0.0.1:18765/article.html)"
 [[ "$FIRST" == "$SECOND" && "$FIRST" == *'PUBLIC TEST ARTICLE'* ]]
 PID="$NATIVE_FIXTURE_PID"
 stop_native_fixture_server
 ! kill -0 "$PID" 2>/dev/null
`],{encoding:'utf8',timeout:12000});assert.equal(r.status,0,r.stderr);
});
