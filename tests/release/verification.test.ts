import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyReleaseEvidence} from '../../scripts/release-verify.mjs';
const sha='a'.repeat(40),digest='b'.repeat(64);
const formalCheckNames=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const nativeGateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
type HTTPOutcome={count:number;maximum:number;method:string;path:string;phase:string;httpStatus:number|null;errorCategory:string|null;elapsedMs:number};
function formalTraffic(){
 const http=[{count:1,maximum:16,method:'GET',path:'/compatible-mode/v1/models'},{count:2,maximum:16,method:'GET',path:'/compatible-mode/v1/models'}];
 for(let count=3;count<=15;count++)http.push({count,maximum:16,method:'POST',path:'/compatible-mode/v1/chat/completions'});
 const httpOutcomes:HTTPOutcome[]=http.map((entry,index)=>({...entry,phase:'response_headers',httpStatus:index===13?404:200,errorCategory:index===13?'not_found':null,elapsedMs:index+1}));
 httpOutcomes[12]={...httpOutcomes[12],phase:'transport_failure',httpStatus:null,errorCategory:'cancelled'};
 return {http,httpOutcomes};
}
function nativeGateEvidence(){
 const results:Record<string,any>={};
 const gates=nativeGateNames.map(name=>{
  const status=name==='acceptance-gaps'?'partial_ui_passed':name==='document-review'?'document_review_preflight_passed':'passed';
  const checks=[{name:name+' acceptance',passed:true}],screenshots=name==='acceptance-gaps'?['1','2','3','4','5']:[];
  results[name]={status,checks,screenshots};
  return {name,status,checks:checks.length,screenshots:screenshots.length,result:'gates/'+name+'/results.json'};
 });
 return {summary:{status:'passed',sourceCommit:sha,gates},results};
}
function fixture(){return {manifest:{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest},run:{id:123,status:'completed',conclusion:'success',head_sha:sha,head_branch:'main',path:'.github/workflows/application.yml',event:'push',repository:{id:1435368889,full_name:'wyzh0117/maviso',private:true}},results:{status:'passed',checks:formalCheckNames.map(name=>({name,passed:true})),screenshots:['1','2','3','4','5'],ownedWorkerStopped:true,liveModelGate:{status:'passed',maximum:16,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',...formalTraffic(),credentialStore:'unique temporary real Keychain item',credentialCleanup:'deleted and absent',workerStopped:true,keychainCreated:true,keychainReadCount:2,keychainSuccessfulUpdates:1}},literalScan:'passed',keychainCleanup:'true',keychainRecovery:'recovered_and_absent',keychainRecoveries:{'invalid-key':'confirmed_absent','generation-race':'recovered_and_absent'},actualArchiveSHA256:digest,coreTests:{status:'passed',exitCode:0,sourceCommit:sha,command:'npm test',runtime:'packaged Node and media tools'},nativeGates:nativeGateEvidence(),invalidKey:{status:'passed',maximumModelRequests:1,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',http:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models'}],httpOutcomes:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models',phase:'response_headers',httpStatus:401,errorCategory:'authentication',elapsedMs:1}],credentialCleanup:'deleted and absent',workerStopped:true,checks:[{name:'O01 real Qwen invalid key returns 401 and stops without retry',passed:true}]},generationRace:{status:'passed',maximumModelRequests:6,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',realNetworkRequests:3,http:[1,2,3].map(count=>({count,maximum:6,method:'POST',path:'/compatible-mode/v1/chat/completions'})),httpOutcomes:[1,2,3].map(count=>({count,maximum:6,method:'POST',path:'/compatible-mode/v1/chat/completions',phase:'response_headers',httpStatus:200,errorCategory:null,elapsedMs:count})) as HTTPOutcome[],credentialCleanup:'deleted and absent',workerStopped:true,checks:['G04 real Qwen credential is confined to its owned Keychain item','G04 delayed generation cancels terminally without a result and retains the prior preview/task','G04 edited-plan regeneration replaces the preview locally without another model dispatch'].map(name=>({name,passed:true}))}};}
type Evidence=ReturnType<typeof fixture>;
test('releases only exact tested private-repo commit and scanned live acceptance archive',()=>{
 assert.deepEqual(verifyReleaseEvidence(fixture()),{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest});
});
test('rejects missing live acceptance, failed checks, leaked archive and undeleted key',()=>{
 for(const change of [(x:Evidence)=>x.results.liveModelGate.status='not_requested',(x:Evidence)=>x.results.checks[0].passed=false,(x:Evidence)=>x.literalScan='failed',(x:Evidence)=>x.keychainCleanup='false',(x:Evidence)=>x.actualArchiveSHA256='c'.repeat(64),(x:Evidence)=>x.results.screenshots=[],(x:Evidence)=>x.results.liveModelGate.http=[{count:17,maximum:16,method:'POST',path:'/chat/completions'}]]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('rejects incomplete model discovery, mismatched outcomes and unverified credential or worker cleanup',()=>{
 for(const change of [(x:Evidence)=>x.results.liveModelGate.http.shift(),(x:Evidence)=>x.results.liveModelGate.httpOutcomes=[],(x:Evidence)=>x.results.liveModelGate.httpOutcomes[2].count=4,(x:Evidence)=>x.results.liveModelGate.credentialStore='in-memory native test session',(x:Evidence)=>x.results.liveModelGate.credentialCleanup='cleanup_pending',(x:Evidence)=>x.results.liveModelGate.workerStopped=false,(x:Evidence)=>x.results.liveModelGate.keychainSuccessfulUpdates=0,(x:Evidence)=>x.keychainRecovery='failed',(x:Evidence)=>x.keychainRecoveries['generation-race']='failed',(x:Evidence)=>x.results.liveModelGate.httpOutcomes[13].httpStatus=200,(x:Evidence)=>x.results.liveModelGate.httpOutcomes[12].errorCategory='network']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('rejects completion traffic before discovery and interleaved or extra model-list requests',()=>{
 for(const change of [
  (x:Evidence)=>{x.results.liveModelGate.http[1]={count:2,maximum:16,method:'POST',path:'/compatible-mode/v1/chat/completions'};x.results.liveModelGate.httpOutcomes[1]={...x.results.liveModelGate.httpOutcomes[1],method:'POST',path:'/compatible-mode/v1/chat/completions'};},
  (x:Evidence)=>{x.results.liveModelGate.http[2]={count:3,maximum:16,method:'GET',path:'/compatible-mode/v1/models'};x.results.liveModelGate.httpOutcomes[2]={...x.results.liveModelGate.httpOutcomes[2],method:'GET',path:'/compatible-mode/v1/models'};},
  (x:Evidence)=>{x.results.liveModelGate.http[3]={count:4,maximum:16,method:'GET',path:'/compatible-mode/v1/models'};x.results.liveModelGate.httpOutcomes[3]={...x.results.liveModelGate.httpOutcomes[3],method:'GET',path:'/compatible-mode/v1/models'};}
 ]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f),/exactly two model-list requests/);}
});
test('rejects missing core tests, independent gates, invalid-key or generation-race evidence',()=>{
 for(const change of [(x:Evidence)=>x.coreTests.sourceCommit='c'.repeat(40),(x:Evidence)=>x.coreTests.exitCode=1,(x:Evidence)=>x.nativeGates.summary.gates.pop(),(x:Evidence)=>x.nativeGates.summary.sourceCommit='c'.repeat(40),(x:Evidence)=>x.nativeGates.results['acceptance-gaps'].status='failed',(x:Evidence)=>x.invalidKey.httpOutcomes[0].httpStatus=200,(x:Evidence)=>x.invalidKey.workerStopped=false,(x:Evidence)=>x.generationRace.realNetworkRequests=2,(x:Evidence)=>x.generationRace.credentialCleanup='cleanup_pending']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('supplemental HTTP outcomes must match complete bounded ledgers and valid transport results',()=>{
 for(const change of [
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].method='POST',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].path='/compatible-mode/v1/chat/completions',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].phase='transport_failure',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].maximum=2,
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].elapsedMs=-1,
  (x:Evidence)=>x.generationRace.http[0].count=2,
  (x:Evidence)=>x.generationRace.httpOutcomes[0].method='GET',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].path='/compatible-mode/v1/models',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].phase='unexpected',
  (x:Evidence)=>{x.generationRace.httpOutcomes[0].httpStatus=500;x.generationRace.httpOutcomes[0].errorCategory='service_unavailable';},
  (x:Evidence)=>x.generationRace.httpOutcomes[0].errorCategory='network',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].elapsedMs=-1
 ]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
 const cancelled=fixture();cancelled.generationRace.httpOutcomes[1]={...cancelled.generationRace.httpOutcomes[1],phase:'transport_failure',httpStatus:null,errorCategory:'cancelled'};
 assert.doesNotThrow(()=>verifyReleaseEvidence(cancelled));
});
test('rejects foreign/untrusted workflow, mismatched run or mutable tag inputs',()=>{
 for(const change of [(x:Evidence)=>x.run.repository.private=false,(x:Evidence)=>x.run.repository.id=1,(x:Evidence)=>x.run.event='pull_request',(x:Evidence)=>x.run.path='.github/workflows/native.yml',(x:Evidence)=>x.run.head_sha='d'.repeat(40),(x:Evidence)=>x.run.id=124,(x:Evidence)=>x.run.conclusion='failure',(x:Evidence)=>x.manifest.tag='../main',(x:Evidence)=>x.manifest.sourceCommit='main']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});

test('release workflow retains verified source addendum beside exact tested binary before publishing',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes('bash scripts/release-runtime-sources.sh --addendum-only release-download'));
 const publish=workflow.split('gh release create')[1];
 assert(publish.includes('release-download/maviso-runtime-source-addendum.tar.gz'));
 assert(workflow.includes('sha256sum Maviso-macos26-arm64.zip libreoffice-26.8.1.1.tar.xz maviso-runtime-source-addendum.tar.gz native-acceptance.json Maviso-update.json > SHA256SUMS'));
 assert(workflow.indexOf('--addendum-only')<workflow.indexOf('gh release create'));
});

test('release verifies and includes its client updater metadata before creating the tag',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 const original=workflow.indexOf('node scripts/release-verify.mjs');
 const sidecar=workflow.indexOf('node scripts/release-update-metadata.mjs release/publish.json release-download/verified.json release-download/Maviso-macos26-arm64.zip');
 const tag=workflow.indexOf('gh api --method POST');
 assert(original>=0&&original<sidecar&&sidecar<tag);
 assert(workflow.split('gh release create')[1].includes('release-download/Maviso-update.json'));
});

test('native live credentials follow a successful complete secret-free UI baseline',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Complete bundled UI baseline without live credentials');
 const live=workflow.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert(gate>0&&gate<live);const baseline=workflow.slice(gate,live);
 assert(baseline.includes("NATIVE_LIVE_REQUIRED: '0'"));assert(baseline.includes('artifacts/native-baseline'));
 assert(baseline.includes('bash scripts/native-integration-test.sh --run-only'));
 assert(!baseline.includes('continue-on-error: true'));
 assert(workflow.includes('MAVISO_TEST_PROVIDER: openai-compatible'));
 assert(workflow.includes('MAVISO_TEST_BASE_URL: https://maas.qianwenaiapi.com/compatible-mode/v1'));
 assert(workflow.includes('MAVISO_TEST_MODEL: qwen3.8-flash'));
 assert(workflow.includes("NATIVE_FORMAL_LIVE: '1'"));
 assert(workflow.includes("NATIVE_INCLUDE_LIVE_GATES: '1'"));
 assert(!workflow.includes('MAVISO_DEEPSEEK_TEST_KEY'));
});

test('application CI requires core tests, every independent native gate and crash recovery before live credentials',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const tests=workflow.indexOf('Run complete core tests against the packaged runtime'),gates=workflow.indexOf('Run every independent secret-free native acceptance gate'),live=workflow.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert(tests>0&&tests<gates&&gates<live);
 assert(workflow.includes('bash scripts/native-final-gates.sh "$BIN" "$APP/Contents/Resources" artifacts/native-final-gates "$APP"'));
 const recovery=workflow.indexOf('Recover any timed-out formal Keychain fixture and confirm absence');
 assert(recovery>live&&workflow.slice(recovery).includes('if: always()'));
 assert(workflow.includes('bash scripts/native-keychain-recover.sh "$BIN" "$OUT"'));
 assert(workflow.includes('artifacts/native-final-gates/\n            artifacts/core-tests/'));
});

test('release evidence accepts only the bounded Qwen model routes',()=>{
 for(const path of ['/models','/v1/chat/completions','/v1/tools/search','https://api.deepseek.com/v1/models']){
  const evidence=fixture();evidence.results.liveModelGate.http[0].path=path;
  assert.throws(()=>verifyReleaseEvidence(evidence),/Invalid bounded Qwen API accounting/);
 }
});

test('public media acceptance separates honest unverified fallback from complete-media success before secrets',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Exercise one public CC0 clip through the packaged worker');
 assert(gate>0&&gate<workflow.indexOf('MAVISO_MODEL_TEST_KEY:'));
 assert(workflow.includes('public-video-smoke.mjs "$APP" "$OUT"'));
 assert(workflow.includes("r.actualPublicTransfer!==true||r.actualDecode!==true"));
 assert(workflow.includes("r.status!=='unverified'||r.sourceCompletenessVerified!==false||r.honestFallback!==true"));
 assert(!workflow.includes('public-video-smoke.mjs "$APP" "$OUT" || true'));
});

test('failure-only candidate retention is short-lived, scanned and cleaned, never eligible for release',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const release=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes("steps.native_acceptance.outcome == 'failure' && steps.evidence_safety.outputs.candidate == 'true'"));
 const candidate=workflow.slice(workflow.indexOf('name: Retain scan-clean unverified candidate only after failed live acceptance'),workflow.indexOf('name: Upload verified runnable app archive'));
 assert(candidate.includes('name: maviso-unverified-candidate'));
 assert(candidate.includes('retention-days: 1'));
 assert(candidate.includes('dist/Maviso-macos26-arm64.zip'));
 assert(!candidate.includes('path: artifacts/'));
 assert(workflow.includes('node scripts/candidate-safety.mjs "$GITHUB_OUTPUT"'));
 const guard=await readFile(new URL('../../scripts/candidate-safety.mjs',import.meta.url),'utf8');
 assert(guard.includes("private-test-session"));assert(guard.includes("keychain-cleanup.txt"));assert(guard.includes("keychain-recovery.txt"));
 assert(release.includes('--name maviso-macos26-arm64-verified'));
 assert(!release.includes('--name maviso-unverified-candidate'));
 const failed=fixture();failed.run.conclusion='failure';failed.results.liveModelGate.status='failed';
 assert.throws(()=>verifyReleaseEvidence(failed),/did not complete successfully/);
});


test('rejects the same successful acceptance commit from every untrusted branch',()=>{
 for(const branch of ['native-proof','delivery/0.1.1','feature/main','refs/heads/main','refs/tags/v0.1.1','MAIN']){
  const evidence=fixture();evidence.run.head_branch=branch;
  assert.throws(()=>verifyReleaseEvidence(evidence),/trusted full application acceptance/,'untrusted branch: '+branch);
 }
});

test('application runtime proof accepts only the exact successful main run',async()=>{
 const {readFile}=await import('node:fs/promises');const {runInNewContext}=await import('node:vm');
 const source=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const script=Array.from(source.matchAll(/node - <<'NODE'\n([^]*?)\n          NODE/g),match=>match[1]).find(script=>script.includes('Pinned runtime run was not a successful trusted validation'));
 assert.ok(script,'real runtime proof step must exist');
 const pinned={runtimeHead:sha};
 const run={status:'completed',conclusion:'success',head_sha:sha,head_branch:'main',path:'.github/workflows/runtime.yml',repository:{id:1435368889,private:true}};
 const execute=(actual:typeof run)=>runInNewContext(script!,{require:(name:string)=>{
  if(name==='./release/acceptance-trigger.json')return pinned;
  if(name==='./dist/runtime-artifact/run.json')return actual;
  throw new Error('unlisted workflow fixture import');
 }});
 assert.doesNotThrow(()=>execute(run));
 for(const branch of ['native-proof','delivery/0.1.1','refs/heads/main'])assert.throws(()=>execute({...run,head_branch:branch}),/trusted validation/);
 for(const changed of [{conclusion:'failure'},{head_sha:'c'.repeat(40)},{path:'.github/workflows/native.yml'}])assert.throws(()=>execute({...run,...changed}),/trusted validation/);
 assert.throws(()=>execute({...run,repository:{id:1435368889,private:false}}),/trusted validation/);
});

test('trusted publication and acceptance push routes follow main and checked-in workflow mirrors agree',async()=>{
 const {readFile}=await import('node:fs/promises');
 for(const name of ['application','release','native-preflight']){
  const actual=await readFile(new URL('../../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
  assert.match(actual,/^  push:\n    branches: \[main\]/m,name+' push must be main-only');
  const mirror=await readFile(new URL('../../docs/'+(name==='native-preflight'?'native-preflight':name)+'-workflow.yml',import.meta.url),'utf8');
  assert.equal(mirror,actual,name+' documentation must match actual workflow');
 }
 const runtime=await readFile(new URL('../../.github/workflows/runtime.yml',import.meta.url),'utf8');
 assert.match(runtime,/^  push:\n    branches: \[main\]/m,'runtime proof push must be main-only');
 assert.match(runtime,/gh release download v0\.1\.3/,'runtime CI must restore the immutable LibreOffice input');
 assert.match(runtime,/c747ac70a83d0e24a641cb9ff2da6b5fd33626b8617c59d1d00217a2fee4beb0/,'runtime CI must verify the LibreOffice carrier archive');
 assert.match(runtime,/require_pinned_libreoffice "\$PWD" "\$OFFICE"/,'runtime CI must verify the extracted LibreOffice signature pin');
 assert.match(runtime,/MAVISO_LIBREOFFICE_APP=\$OFFICE/,'runtime packaging must receive the verified LibreOffice path');
});

test('explicit offline fixture cannot satisfy actual native/live release evidence',()=>{
 const f=fixture();f.results.status='offline_fixture_passed';f.results.liveModelGate.status='not_run';f.results.liveModelGate.maximum=0;f.results.liveModelGate.http=[];assert.throws(()=>verifyReleaseEvidence(f));
});
