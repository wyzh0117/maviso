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
test('generation race creates its synthetic paragraph through the normal editor UI',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/GenerationRaceGate.swift','utf8');
 const setup=source.indexOf('newDocumentForAcceptance("G04 native new document")'),content=source.indexOf('setContent(priorMarker)',setup);
 assert.ok(setup>=0&&content>setup);
 assert.match(source.slice(setup,content),/clickNativeOnlyElement\([^\n]+正文/);
 assert.match(source.slice(setup,content),/G04 synthetic paragraph fixture/);
 assert.match(source,/e instanceof HTMLSelectElement\?HTMLSelectElement\.prototype:HTMLInputElement\.prototype/);
});
test('generation race observes the frozen native bridge through native acceptance seams',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/GenerationRaceGate.swift','utf8');
 const host=readFileSync('apps/macos/Sources/MavisoNative/WorkspaceWindowController.swift','utf8');
 const bridge=readFileSync('apps/macos/Sources/MavisoNative/Resources/HostBridge.js','utf8');
 assert.match(bridge,/Object\.freeze\(host\)/);
 assert.doesNotMatch(source,/window\.maviso\.(?:request|emit)\s*=/);
 assert.doesNotMatch(source,/__g04Original(?:Request|Emit)/);
 for(const seam of ['acceptanceRequestObserver','acceptanceResponseObserver','acceptanceResponseDelay','acceptanceEventObserver'])assert.ok(source.includes('controller.'+seam),seam);
 assert.match(host,/acceptanceRequestObserver\?\(request\)/);
 assert.match(host,/acceptanceResponseObserver\?\(request, result\)/);
 assert.match(host,/acceptanceResponseDelay\?\(request, result\)|delay\(request, result\)/);
 assert.match(host,/acceptanceEventObserver\(type, payload\)/);
});
test('generation race keeps the prior terminal deadline and records incomplete failure transport',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/GenerationRaceGate.swift','utf8');
 assert.match(source,/wait\("G04 stale success is held at the DOM fault boundary", seconds: 90\)/);
 assert.match(source,/try await syncCounts\(\)[\s\S]*failureCountsRefreshed\s*=\s*true/);
 assert.match(source,/failureTransportCapture/);
 assert.match(source,/failureStalePollCapture/);
 assert.match(source,/generationRaceUnobservedOutcomeCounts/);
 const catchStart=source.indexOf('} catch {',source.indexOf('G04 stale success is held at the DOM fault boundary'));
 const snapshot=source.indexOf('failureStalePollCapture',catchStart),cleanup=source.indexOf('stalePollGate.releaseForCleanup()',catchStart);
 assert.ok(catchStart>=0&&snapshot>catchStart&&cleanup>snapshot,'failure poll counters must be snapshotted before cleanup releases them');
 assert.ok(source.indexOf('failureTransportCapture')<source.indexOf('stopOwnedFormalWorker'), 'failure transport must be captured before the owned worker stops');
});
test('supplemental live Keychain recovery completes before formal result validation',()=>{
 const source=readFileSync('scripts/native-integration-test.sh','utf8');
 const invalid=source.indexOf('"$BIN" --invalid-key-preflight'),invalidRecovery=source.indexOf('bash scripts/native-keychain-recover.sh "$BIN" "$OUT/integration-gates/invalid-key"',invalid);
 const race=source.indexOf('"$BIN" --generation-race-live',invalidRecovery),raceRecovery=source.indexOf('bash scripts/native-keychain-recover.sh "$BIN" "$OUT/integration-gates/generation-race"',race);
 const formal=source.indexOf('"$BIN" "${LIVE_ARGS[@]}" --formal-live',raceRecovery),validation=source.indexOf("for gate in ['invalid-key','generation-race']",formal);
 assert.ok(invalid>=0&&invalid<invalidRecovery&&invalidRecovery<race&&race<raceRecovery&&raceRecovery<formal&&formal<validation,'supplemental recovery markers must exist before the final assertion reads them');
 assert.match(source.slice(source.indexOf('cleanup(){'),source.indexOf('trap cleanup EXIT')),/marker=.*keychain-recovery\.txt[\s\S]*! -f "\$marker" \|\| -L "\$marker" \|\| "\$\(<"\$marker"\)" == failed/);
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
