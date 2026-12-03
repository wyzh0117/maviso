import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const gatePath='apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift';
const artifactPath='apps/macos/Tests/AcceptanceSupport/FormalPlanDiagnosisArtifact.swift';
const sinkPath='workers/tasks/src/plan-diagnosis-sink.ts';
const sharedSinkPath='workers/tasks/src/diagnosis-file-sink.ts';
const servicePath='workers/tasks/src/service.ts';
const planningPath='packages/generation/src/planning.ts';
const indexPath='packages/generation/src/index.ts';
const diagnosisPath='packages/generation/src/plan-diagnosis.ts';

test('formal harness publishes the diagnosis before deleting private state',()=>{
 const source=readFileSync(gatePath,'utf8'),start=source.indexOf('func runFormalOnly'),end=source.indexOf('func runFormalNativeGate');
 assert.ok(start>=0&&end>start,'the formal-only gate must remain locatable');
 const formal=source.slice(start,end),copy=formal.indexOf('FormalPlanDiagnosisArtifact.copy'),remove=formal.indexOf('removeItem(at:privateRoot)');
 assert.ok(copy>=0&&remove>copy,'the diagnosis copy must precede private-test-session removal');
 assert.match(formal,/FormalPlanDiagnosisArtifact.copy\(workerHome:output\.appendingPathComponent\("WorkerHome"\),output:output\)/);
 assert.match(formal,/_=try\? FormalPlanDiagnosisArtifact\.copy/,'copy failure must stay outside the gate result');
 const copyLine=formal.split('\n').find(line=>line.includes('FormalPlanDiagnosisArtifact.copy'));
 assert.ok(copyLine&&!/succeeded/.test(copyLine),'the diagnosis must never gate PASS');
});
test('the copied diagnosis remains in the existing evidence secret scan scope',()=>{
 const runner=readFileSync('scripts/native-integration-test.sh','utf8');
 assert.match(runner,/scopes=\[out\]\+/, 'the output directory must stay in the literal scan');
 assert.match(runner,/secret-literal-scan\.txt/);
 assert.match(runner,/artifact-upload-safe\.json/);
});
test('the copy helper rejects links, oversized or malformed sources and preserves 0600',()=>{
 const source=readFileSync(artifactPath,'utf8');
 assert.match(source,/maximumBytes:UInt64=262144/);
 assert.match(source,/O_NOFOLLOW/);
 assert.match(source,/O_EXCL/);
 assert.match(source,/0o600/);
 assert.match(source,/object\["code"\] as\? String=="unsupported_body"/);
 assert.match(source,/destination\.path\.hasPrefix/);
 assert.match(source,/source changed during the bounded copy/);
});
test('the worker writes only inside a real formal HOME with the fixed bounded path',()=>{
 const service=readFileSync(servicePath,'utf8'),sink=readFileSync(sinkPath,'utf8'),sharedSink=readFileSync(sharedSinkPath,'utf8');
 assert.match(service,/scope==='formal-keychain-ui-v1'/, 'formal scope must be checked exactly');
 assert.match(service,/onPlanRejected:this\.#formalAcceptance\?this\.#planDiagnosticSink:undefined/,'non-formal jobs must not even install the sink');
 assert.match(service,/this\.#formalAcceptance=false;const nextFetch=/,'every initialization attempt must start without formal capability');
 const recovery=service.indexOf('recovery=await store.recovery()'),activation=service.indexOf('this.#formalAcceptance=formalAcceptance');
 assert.ok(recovery>=0&&activation>recovery,'formal capability must activate only after complete initialization');
 assert.match(service,/writePlanDiagnosisFile\(process\.env\.HOME,diagnosis\)/);
 assert.match(sink,/PLAN_DIAGNOSIS_FILE='plan-validation-diagnosis\.json'/);
 assert.match(sink,/MAX_PLAN_DIAGNOSIS_BYTES=GENERATION_MAX/);
 assert.match(sharedSink,/isDirectory\(\)\|\|homeStat\.isSymbolicLink\(\)/);
});
test('diagnosis collection is inside the rejection catch, preserves the original error and never retries',()=>{
 const source=readFileSync(planningPath,'utf8'),helper=source.slice(source.indexOf('export function reportPlanRejection'),source.indexOf('export async function planGeneration')),index=readFileSync(indexPath,'utf8');
 assert.match(helper,/options\.onPlanRejected\(diagnoseUnsupportedBody/);
 assert.match(helper,/catch\{/);
 assert.match(source,/try\{return validatePlan\(plan,request\);\}catch\(error\)\{reportPlanRejection\(error,plan,request,options\);throw error;\}/);
 assert.match(index,/reportPlanRejection\(error,edited,immutable,options\);throw error;/,'the edited-plan path must use the same bounded diagnosis');
 assert.doesNotMatch(helper,/adapter\.complete/,'diagnosis collection must not issue another request');
 const edited=index.slice(index.indexOf('if(edited)'),index.indexOf('else plan='));
 assert.doesNotMatch(edited,/adapter\.complete/,'an edited-plan rejection must not issue a model request');
 const diagnosis=readFileSync(diagnosisPath,'utf8');
 assert.doesNotMatch(diagnosis,/request\.connectionId|request\.messages|request\.payload|Authorization|Bearer /i);
});
