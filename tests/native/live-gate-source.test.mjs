import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
test('paid native acceptance is guarded by all preceding native checks',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 const start=source.indexOf('if !preflight,let secret,!secret.isEmpty');
 const invoke=source.indexOf('runLiveModelGate(secret:',start);
 assert.ok(start>=0&&invoke>start,'live gate must remain explicit and optional');
 assert.match(source.slice(start,invoke),/guard checks\.allSatisfy\(\\\.passed\) else\{[^}]*throw/s,'a known baseline failure must block paid calls, not just the final status');
});
test('live controls use actual visibility rather than retained hidden React nodes',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift','utf8');
 assert.match(source,/func elementVisible/);
 assert.match(source,/closest\('\[hidden\]'\)/);
 assert.match(source,/getBoundingClientRect\(\)/);
 assert.match(source,/elementVisible\("\.settings-container \[data-testid=model-settings\]"\)/);
 assert.match(source,/\.settings-container:not\(\[hidden\]\) details\.advanced summary/);
 assert.doesNotMatch(source,/document\.querySelector\('details\.advanced summary'\)/);
 assert.match(source,/native model settings visibly opened/);
 assert.match(source,/label\.field'\)\)\.find\(e=>!e\.closest\('\[hidden\]'\)/);
 assert.doesNotMatch(source,/querySelector\('textarea\[aria-label=/);
});
test('public live buttons wait for visible enabled controls after asynchronous model reload',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift','utf8');
 assert.match(source,/func clickPublicButton/);
 assert.match(source,/!e\.disabled/);
 for(const title of ['保存连接','在安全窗口中设置','验证能力'])assert.ok(source.includes('clickPublicButton("'+title+'",scope:".settings-container:not([hidden])")'),title);
});
