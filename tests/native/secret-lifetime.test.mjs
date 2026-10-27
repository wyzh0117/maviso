import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
test('secret-enabled acceptance refuses building and removes key from ordinary tool environments',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-secret-lifetime-'));try{
  const probe=join(temp,'probe'),uname=join(temp,'uname');writeFileSync(uname,'#!/bin/sh\nif [ -n "${MAVISO_DEEPSEEK_TEST_KEY:-}" ];then echo inherited > "$PROBE_FILE";else echo absent > "$PROBE_FILE";fi\nprintf Darwin\n');chmodSync(uname,0o755);
  const key='public-synthetic-key-lifetime-sentinel';
  const result=spawnSync('bash',['scripts/native-integration-test.sh','--build-only'],{encoding:'utf8',env:{...process.env,PATH:temp+':'+process.env.PATH,PROBE_FILE:probe,MAVISO_DEEPSEEK_TEST_KEY:key}});
  const missing=spawnSync('bash',['scripts/native-integration-test.sh','--run-only'],{encoding:'utf8',env:{...process.env,PATH:temp+':'+process.env.PATH,PROBE_FILE:probe,NATIVE_LIVE_REQUIRED:'1',MAVISO_DEEPSEEK_TEST_KEY:''}});
  assert.equal(missing.status,65);assert.match(missing.stderr,/skipped live gate cannot pass/);
  assert.equal(result.status,64);assert.match(result.stderr,/--run-only/);assert.equal(readFileSync(probe,'utf8').trim(),'absent');assert(!result.stdout.includes(key));assert(!result.stderr.includes(key));
 }finally{rmSync(temp,{recursive:true,force:true})}
});
