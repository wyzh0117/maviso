// A fail-closed release gate: no network calls, no credentials, no release mutation.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const MODEL_BASE='https://maas.qianwenaiapi.com/compatible-mode/v1',MODEL_ORIGIN='https://maas.qianwenaiapi.com',MODEL='qwen3.8-flash',MODELS_PATH='/compatible-mode/v1/models',CHAT_PATH='/compatible-mode/v1/chat/completions';
const formalChecks=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const nativeGateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
const recoveryStates=new Set(['confirmed_absent','recovered_and_absent']);
function plain(value,label){assert(typeof value==='string'&&value.length>0,label);return value;}
function passedChecks(result,label,required=[]){assert(result&&typeof result==='object',label);assert(Array.isArray(result.checks)&&result.checks.length>0&&result.checks.every(x=>x&&x.passed===true),label+' checks failed');const names=new Set(result.checks.map(x=>x.name));for(const name of required)assert(names.has(name),label+' is missing '+name);}
function exactTarget(gate,label){assert(gate?.provider==='openai-compatible'&&gate.baseURL===MODEL_BASE&&gate.origin===MODEL_ORIGIN&&gate.model===MODEL,label+' must use the exact Qwen target');}
function errorCategory(status){if(status>=200&&status<300)return null;return ({400:'invalid_request',401:'authentication',402:'insufficient_balance',403:'forbidden',404:'not_found',408:'timeout',429:'rate_limit'})[status]??(status>=500?'service_unavailable':status>=300&&status<400?'redirect_refused':'http_error');}
function sequentialHTTP(http,maximum){assert(Array.isArray(http)&&http.length>0&&http.length<=maximum,'Invalid bounded HTTP ledger');for(let i=0;i<http.length;i++){const x=http[i];assert(x?.count===i+1&&x.maximum===maximum&&['GET','POST'].includes(x.method),'Invalid sequential HTTP accounting');assert((x.method==='GET'&&x.path===MODELS_PATH)||(x.method==='POST'&&x.path===CHAT_PATH),'Invalid bounded Qwen API accounting');}return http;}
function matchedHTTPOutcomes(http,outcomes,maximum,label,allowCancelled=false){
 assert(Array.isArray(outcomes)&&outcomes.length===http.length,label+' outcomes do not match the dispatch ledger');
 for(let i=0;i<http.length;i++){
  const request=http[i],outcome=outcomes[i];
  assert(outcome?.count===request.count&&outcome.maximum===maximum&&outcome.method===request.method&&outcome.path===request.path,label+' outcome order differs from dispatches');
  assert(Number.isSafeInteger(outcome.elapsedMs)&&outcome.elapsedMs>=0,label+' has an invalid HTTP outcome elapsed time');
  if(outcome.phase==='response_headers'){
   assert(Number.isInteger(outcome.httpStatus)&&outcome.httpStatus>=100&&outcome.httpStatus<=599,label+' has an invalid HTTP response status');
   assert(outcome.errorCategory===errorCategory(outcome.httpStatus),label+' HTTP outcome category does not match status');
  }else{
   assert(allowCancelled&&outcome.phase==='transport_failure'&&outcome.httpStatus===null&&outcome.errorCategory==='cancelled',label+' contains an unverified transport outcome');
  }
 }
 return outcomes;
}
function formalModelEvidence(gate){
 exactTarget(gate,'Formal live acceptance');assert(gate.status==='passed'&&gate.maximum===16,'Bounded real model acceptance missing');
 const http=sequentialHTTP(gate.http,16),outcomes=matchedHTTPOutcomes(http,gate.httpOutcomes,16,'Formal live acceptance',true);
 assert(http.length>=14&&http[0].method==='GET'&&http[0].path===MODELS_PATH&&http[1].method==='GET'&&http[1].path===MODELS_PATH&&http.slice(2).every(x=>x.method==='POST'&&x.path===CHAT_PATH),'Formal traffic must start with exactly two model-list requests followed only by completions');
 assert(http.filter(x=>x.method==='POST').length>=12,'Formal UI, generation, export and recovery flow is incomplete');
 const posts=[];let invalidIndex=-1;
 for(let i=0;i<http.length;i++){
  const request=http[i],outcome=outcomes[i];
  if(outcome.phase==='response_headers'){
   const status=outcome.httpStatus;
   assert(status>=200&&status<300||request.method==='POST'&&[400,404].includes(status),'Formal success contains an unexpected provider failure');
   if(request.method==='POST')posts.push({index:i,status});
   if([400,404].includes(status))invalidIndex=i;
  }else if(request.method==='POST')posts.push({index:i,status:null});
  if(i<2)assert(outcome.phase==='response_headers'&&outcome.httpStatus===200,'Initial discovery and capability catalog requests must succeed');
 }
 assert(invalidIndex>=0&&posts.some(x=>x.index>invalidIndex&&x.status>=200&&x.status<300),'Invalid-model rejection and corrected retry are not both evidenced');
}
export function verifyReleaseEvidence(input){
 const {manifest:m,run:r,results:e,literalScan,keychainCleanup,keychainRecovery,keychainRecoveries,actualArchiveSHA256,coreTests,nativeGates,invalidKey,generationRace}=input;
 assert(m&&/^v\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(m.tag),'Invalid immutable release version');
 assert(/^[a-f0-9]{40}$/.test(m.sourceCommit),'Release requires an exact source commit');
 assert(Number.isSafeInteger(m.acceptanceRunId)&&m.acceptanceRunId>0,'Invalid acceptance run');
 assert(/^[a-f0-9]{64}$/.test(m.archiveSHA256),'Release requires expected archive SHA-256');
 assert(r?.id===m.acceptanceRunId&&r.status==='completed'&&r.conclusion==='success','Acceptance workflow did not complete successfully');
 assert(r.repository?.id===1435368889&&r.repository.full_name==='wyzh0117/maviso'&&r.repository.private===true,'Unexpected repository or visibility');
 assert(r.head_sha===m.sourceCommit&&r.head_branch==='main'&&r.path==='.github/workflows/application.yml'&&['push','workflow_dispatch'].includes(r.event),'Artifact is not the trusted full application acceptance run');
 assert(e?.status==='passed','Native acceptance did not pass');passedChecks(e,'Native acceptance',formalChecks);
 assert(Array.isArray(e.screenshots)&&e.screenshots.length>=5,'Actual native UI evidence missing');
 formalModelEvidence(e.liveModelGate);
 assert(e.liveModelGate.credentialStore==='unique temporary real Keychain item'&&e.liveModelGate.credentialCleanup==='deleted and absent'&&e.liveModelGate.workerStopped===true&&e.ownedWorkerStopped===true,'Formal credential or worker cleanup unverified');
 assert(e.liveModelGate.keychainCreated===true&&e.liveModelGate.keychainReadCount>=1&&e.liveModelGate.keychainSuccessfulUpdates>=1,'Real Keychain create/read/update evidence missing');
 assert(plain(literalScan,'Credential literal scan missing').trim()==='passed','Credential literal scan did not pass');
 assert(plain(keychainCleanup,'Keychain cleanup missing').trim()==='true','Temporary native Keychain cleanup unverified');
 assert(recoveryStates.has(plain(keychainRecovery,'Keychain recovery missing').trim()),'Post-run Keychain absence was not confirmed');
 assert(keychainRecoveries&&['invalid-key','generation-race'].every(name=>recoveryStates.has(plain(keychainRecoveries[name],'Missing '+name+' Keychain recovery').trim())),'Supplemental Keychain absence was not confirmed');
 assert(coreTests?.status==='passed'&&coreTests.exitCode===0&&coreTests.sourceCommit===m.sourceCommit&&coreTests.command==='npm test','Complete core tests are not bound to the accepted commit');
 assert(nativeGates?.summary?.status==='passed'&&nativeGates.summary.sourceCommit===m.sourceCommit,'Independent native gates are not bound to the accepted commit');
 assert(Array.isArray(nativeGates.summary.gates)&&nativeGates.summary.gates.length===nativeGateNames.length,'Independent native gate set is incomplete');
 assert(new Set(nativeGates.summary.gates.map(x=>x.name)).size===nativeGateNames.length&&nativeGateNames.every(name=>nativeGates.summary.gates.some(x=>x.name===name)),'Independent native gate set is incomplete');
 for(const name of nativeGateNames){
  const entry=nativeGates.summary.gates.find(x=>x.name===name),result=nativeGates.results?.[name];
  const expected=name==='acceptance-gaps'?'partial_ui_passed':name==='document-review'?'document_review_preflight_passed':entry?.status;
  assert(['partial_ui_passed','document_review_preflight_passed','passed'].includes(expected),'Unexpected native gate status for '+name);
  assert(result?.status===expected&&entry.status===expected&&entry.checks===result.checks.length&&entry.screenshots===(result.screenshots?.length??0),'Native gate evidence mismatch for '+name);
  passedChecks(result,'Native gate '+name);
 }
 assert(invalidKey?.status==='passed'&&invalidKey.maximumModelRequests===1,'Real invalid-key acceptance missing');exactTarget(invalidKey,'Invalid-key acceptance');passedChecks(invalidKey,'Invalid-key acceptance',['O01 real Qwen invalid key returns 401 and stops without retry']);
 const invalidHTTP=sequentialHTTP(invalidKey.http,1),invalidOutcomes=matchedHTTPOutcomes(invalidHTTP,invalidKey.httpOutcomes,1,'Invalid-key acceptance');
 assert(invalidHTTP.length===1&&invalidHTTP[0].method==='GET'&&invalidOutcomes[0].phase==='response_headers'&&invalidOutcomes[0].httpStatus===401&&invalidOutcomes[0].errorCategory==='authentication','Invalid-key request/outcome accounting is invalid');
 assert(invalidKey.credentialCleanup==='deleted and absent'&&invalidKey.workerStopped===true,'Invalid-key cleanup unverified');
 assert(generationRace?.status==='passed'&&generationRace.maximumModelRequests===6,'Real generation-race acceptance missing');exactTarget(generationRace,'Generation-race acceptance');passedChecks(generationRace,'Generation-race acceptance',['G04 real Qwen credential is confined to its owned Keychain item','G04 delayed generation cancels terminally without a result and retains the prior preview/task','G04 edited-plan regeneration replaces the preview locally without another model dispatch']);
 const raceHTTP=sequentialHTTP(generationRace.http,6),raceOutcomes=matchedHTTPOutcomes(raceHTTP,generationRace.httpOutcomes,6,'Generation-race acceptance',true);
 assert(raceHTTP.every(x=>x.method==='POST'&&x.path===CHAT_PATH)&&generationRace.realNetworkRequests===raceHTTP.length,'Generation-race HTTP accounting is invalid');
 assert(raceOutcomes.every(x=>x.phase==='transport_failure'||x.httpStatus>=200&&x.httpStatus<300),'Generation-race contains an unexpected provider failure');
 assert(generationRace.credentialCleanup==='deleted and absent'&&generationRace.workerStopped===true,'Generation-race cleanup unverified');
 assert(actualArchiveSHA256===m.archiveSHA256,'Download archive differs from approved acceptance bytes');
 return {tag:m.tag,sourceCommit:m.sourceCommit,acceptanceRunId:m.acceptanceRunId,archiveSHA256:m.archiveSHA256};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  assert(process.argv.length===5,'Usage: release-verify.mjs manifest.json run.json downloaded-artifact-directory');
  const directory=resolve(process.argv[4]),evidence=join(directory,'artifacts/native-integration');
  const json=async p=>JSON.parse(await readFile(p,'utf8'));
  const hash=createHash('sha256');for await(const chunk of createReadStream(join(directory,'dist/Maviso-macos26-arm64.zip')))hash.update(chunk);
  const summary=await json(join(directory,'artifacts/native-final-gates/gate-summary.json')),nativeResults={};
  for(const gate of summary.gates){const path=resolve(directory,'artifacts/native-final-gates',gate.result);assert(path.startsWith(resolve(directory,'artifacts/native-final-gates')+sep),'Native gate result escaped its evidence directory');nativeResults[gate.name]=await json(path);}
  const recovery=async rel=>readFile(join(directory,'artifacts/native-integration',rel,'keychain-recovery.txt'),'utf8');
  const result=verifyReleaseEvidence({manifest:await json(process.argv[2]),run:await json(process.argv[3]),results:await json(join(evidence,'results.json')),literalScan:await readFile(join(evidence,'secret-literal-scan.txt'),'utf8'),keychainCleanup:await readFile(join(evidence,'keychain-cleanup.txt'),'utf8'),keychainRecovery:await recovery(''),keychainRecoveries:{'invalid-key':await recovery('integration-gates/invalid-key'),'generation-race':await recovery('integration-gates/generation-race')},actualArchiveSHA256:hash.digest('hex'),coreTests:await json(join(directory,'artifacts/core-tests/results.json')),nativeGates:{summary,results:nativeResults},invalidKey:await json(join(evidence,'integration-gates/invalid-key/invalid-credential-results.json')),generationRace:await json(join(evidence,'integration-gates/generation-race/generation-race-results.json'))});
  console.log(JSON.stringify(result));
 }catch(error){console.error('Release verification failed:',error.message);process.exitCode=1;}
}
