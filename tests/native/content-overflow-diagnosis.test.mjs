import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const gate=readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift','utf8');
const service=readFileSync('workers/tasks/src/service.ts','utf8');
const renderer=readFileSync('packages/generation/src/renderers.ts','utf8');
const generation=readFileSync('packages/generation/src/index.ts','utf8');
const artifact=readFileSync('apps/macos/Tests/AcceptanceSupport/FormalContentOverflowArtifact.swift','utf8');
const sharedArtifact=readFileSync('apps/macos/Tests/AcceptanceSupport/FormalPlanDiagnosisArtifact.swift','utf8');
const sink=readFileSync('workers/tasks/src/content-overflow-diagnosis-sink.ts','utf8');
const sharedSink=readFileSync('workers/tasks/src/diagnosis-file-sink.ts','utf8');

test('formal harness copies overflow diagnosis before deleting private state without gating PASS',()=>{
 const start=gate.indexOf('func runFormalOnly'),end=gate.indexOf('func runFormalNativeGate'),formal=gate.slice(start,end),copy=formal.indexOf('FormalContentOverflowArtifact.copy'),remove=formal.indexOf('removeItem(at:privateRoot)');
 assert.ok(copy>=0&&remove>copy);assert.match(formal,/FormalContentOverflowArtifact\.copy\(workerHome:output\.appendingPathComponent\("WorkerHome"\),output:output\)/);assert.match(formal,/_=try\? FormalContentOverflowArtifact\.copy/);
 const line=formal.split('\n').find(line=>line.includes('FormalContentOverflowArtifact.copy'));assert.ok(line&&!/succeeded/.test(line));
});
test('only exact formal scope installs the callback and every attempt resets capability',()=>{
 assert.match(service,/scope==='formal-keychain-ui-v1'/);assert.match(service,/onContentOverflow:this\.#formalAcceptance\?this\.#contentOverflowDiagnosticSink:undefined/);assert.match(service,/this\.#formalAcceptance=false;const nextFetch=/);assert.match(service,/writeContentOverflowDiagnosisFile\(process\.env\.HOME,diagnosis\)/);
});
test('production guard remains first-throw while only subsequent replay entries are projected',()=>{
 assert.match(renderer,/if\(y\+h>max\)/);assert.doesNotMatch(renderer,/if\(y\+h\s*(?:>=|>\s*max\s*\+)/);assert.match(renderer,/fail\('content_overflow','Page '/);assert.match(renderer,/measureElement\(element,width,d,media\)/);
 assert.match(generation,/catch\(error\)/);assert.match(generation,/code==='content_overflow'/);assert.match(generation,/throw error;/);assert.match(generation,/diagnoseContentOverflow\(/);
 const diagnosis=readFileSync('packages/generation/src/content-overflow-diagnosis.ts','utf8');assert.match(diagnosis,/projectedReplay:true/);assert.match(diagnosis,/makeItem\(content,index,itemIndex,itemY,max,design.lineHeight,measurement,media,!isActual\)/);assert.match(diagnosis,/CONTENT_OVERFLOW_GUARD='content-overflow.strict-guard.v1'/);assert.doesNotMatch(diagnosis,/request\.(?:connectionId|messages)|baseURL|providerBody/);
});
test('sink and native copier share bounded 0600 no-link no-overwrite defenses',()=>{
 assert.match(sink,/MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES=GENERATION_MAX/);assert.match(sink,/CONTENT_OVERFLOW_DIAGNOSIS_FILE='content-overflow-diagnosis\.json'/);assert.match(sharedSink,/isDirectory\(\)\|\|homeStat\.isSymbolicLink\(\)/);assert.match(sharedSink,/openSync\(temp,'wx',0o600\)/);assert.match(sharedSink,/linkSync\(temp,target\)/);assert.match(sharedSink,/fchmodSync\(fd,0o600\)/);assert.match(sharedSink,/fsyncSync\(fd\)/);
 assert.match(artifact,/maximumBytes:UInt64=262144/);assert.match(artifact,/object\["code"\] as\? String=="content_overflow"/);assert.match(sharedArtifact,/O_NOFOLLOW/);assert.match(sharedArtifact,/O_EXCL/);assert.match(sharedArtifact,/O_NONBLOCK/);assert.match(sharedArtifact,/0o600/);assert.match(sharedArtifact,/source changed during the bounded copy/);
});
test('copied output stays in existing literal scan and upload-safe evidence scope',()=>{
 const runner=readFileSync('scripts/native-integration-test.sh','utf8');assert.match(runner,/scopes=\[out\]\+/);assert.match(runner,/secret-literal-scan\.txt/);assert.match(runner,/artifact-upload-safe\.json/);
});
