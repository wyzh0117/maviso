import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
test('macOS defaults numeric booleans restore with supported boolean words',()=>{
 for(const [input,want] of [['1','true'],['0','false'],['true','true'],['false','false'],['absent','absent']]) {
  const r=spawnSync('bash',['-c','source scripts/native-preferences.sh; normalize_preference_bool "$1"','test',input],{encoding:'utf8'});
  assert.equal(r.status,0);assert.equal(r.stdout.trim(),want);
 }
});
test('unexpected preference representation is rejected rather than silently changed',()=>{
 const r=spawnSync('bash',['-c','source scripts/native-preferences.sh; normalize_preference_bool "$1"','test','garbage'],{encoding:'utf8'});assert.equal(r.status,2);
});
