import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
// Calling macOS-only tools from Linux must fail explicitly, never report a native pass.
for (const command of ['native-build','native-test','native-ci','native-integration-test','native-workspace-preflight','native-relocation-test']) {
 test(`${command} rejects a non-macOS host explicitly`,{skip:process.platform==='darwin'},()=>{
  assert.ok(existsSync(`scripts/${command}.sh`),`${command} entrypoint is missing`);
  const r=spawnSync('bash',[`scripts/${command}.sh`],{encoding:'utf8'});
  assert.equal(r.status,78); assert.match(r.stderr,/macOS 26/);
 });
}
