import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
test('paid native acceptance is guarded by all preceding native checks',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 const start=source.indexOf('if !preflight,let secret,!secret.isEmpty');
 const invoke=source.indexOf('runBoundedNativeModelSmoke(secret:',start);
 assert.ok(start>=0&&invoke>start,'live gate must remain explicit and optional');
 assert.match(source.slice(start,invoke),/guard checks\.allSatisfy\(\\\.passed\) else\{[^}]*throw/s,'a known baseline failure must block paid calls, not just the final status');
});
test('live controls use actual visibility rather than retained hidden React nodes',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift','utf8');
 const main=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 assert.match(source,/func elementVisible/);
 assert.match(source,/closest\('\[hidden\]'\)/);
 assert.match(source,/getBoundingClientRect\(\)/);
 assert.match(source,/elementVisible\("\.settings-container \[data-testid=model-settings\]"\)/);
 assert.match(source,/native model settings visible/);
 assert.match(source,/clickPublicButton\("输入 API Key 并获取模型"/);
 assert.match(main,/maximumModelRequests":2/);
 assert.match(source,/window\.__nativeSmokeHTTP/);
 assert.doesNotMatch(source,/runLiveModelGate|model\.check|runDiscovery|runGeneration/);
 assert.doesNotMatch(source,/evaluate\([^\n]*secret|window\.maviso\.request\([^\n]*credential/);
 assert.match(source,/label\.field'\)\)\.find\(e=>!e\.closest\('\[hidden\]'\)/);
 assert.doesNotMatch(source,/querySelector\('textarea\[aria-label=/);
});
test('public live buttons wait for visible enabled controls after asynchronous model reload',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift','utf8');
 assert.match(source,/func clickPublicButton/);
 assert.match(source,/!e\.disabled/);
 for(const title of ['添加连接','输入 API Key 并获取模型','保存模型配置'])assert.ok(source.includes('clickPublicButton("'+title+'",scope:".settings-container:not([hidden])")'),title);
});
test('live native smoke uses only test memory and proves cleanup without Keychain deletion',()=>{
 const source=readFileSync('scripts/native-integration-test.sh','utf8');
 assert.match(source,/in-memory native test session/);
 assert.match(source,/credentialCleanup.*cleared/);
 assert.match(source,/private-test-session/);
 assert.match(source,/session-credential-cleanup\.txt/);
 assert.doesNotMatch(source,/security (?:delete|find)-generic-password|temporary-keychain-service/);
});
test('live native smoke selects and records only a text-capable model from the current catalog',()=>{
 const gate=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift','utf8');
 const settings=readFileSync('apps/workspace/src/ModelSettings.tsx','utf8');
 const adapter=readFileSync('packages/models/src/deepseek.ts','utf8');
 assert.doesNotMatch(gate,/modelID\s*=\s*"deepseek-flash"/);
 assert.match(gate,/data-input-modalities|dataset\.inputModalities/);
 assert.match(gate,/data-output-modalities|dataset\.outputModalities/);
 assert.match(gate,/input\.contains\("text"\)/);
 assert.match(gate,/output\.contains\("text"\)/);
 assert.match(gate,/No returned model explicitly declares both text modalities/);
 assert.match(gate,/Model ID selected from this discovery result/);
 assert.match(settings,/input_modalities/);
 assert.match(settings,/output_modalities/);
 assert.match(settings,/data-input-modalities/);
 assert.match(settings,/data-output-modalities/);
 assert.match(adapter,/output_modalities[\s\S]*x === 'text'/);
 assert.match(settings,/output_modalities[\s\S]*item === 'text'/);
});
