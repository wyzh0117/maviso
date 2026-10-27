import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
test('paid native acceptance is guarded by all preceding native checks',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 const start=source.indexOf('if !preflight,let secret,!secret.isEmpty');
 const invoke=source.indexOf('runLiveModelGate(secret:',start);
 assert.ok(start>=0&&invoke>start,'live gate must remain explicit and optional');
 assert.match(source.slice(start,invoke),/guard checks\.allSatisfy\(\\\.passed\) else\{[^}]*throw/s,'a known baseline failure must block paid calls, not just the final status');
});
