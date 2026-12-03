import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,symlinkSync,truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {verifyLocalFrozenCandidate,verifyLocalFrozenCandidateEvidence} from '../../scripts/release-verify.mjs';
import {generationRaceEvidence} from '../fixtures/release/generation-race.ts';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),json=value=>Buffer.from(JSON.stringify(value)+'\n');
const formalChecks=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const gateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
const partialGateNames=new Set(['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps']);
const zeroByteRawPrefix='raw/native-final-gates/gates/shipped-lifecycle/',zeroByteLogNames=['shipped-lifecycle-launch-1.stdout.log','shipped-lifecycle-launch-1.stderr.log','shipped-lifecycle-launch-2.stdout.log','shipped-lifecycle-launch-2.stderr.log'],zeroByteSHA256='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const scenarios={
 C01:['C01-NEW','C01-IMPORT-FORMATS','C01-MIXED-PDF','C01-PARSE-FAILURE','C01-ORIGINAL-HASH','C01-MANUAL'],C02:['C02-STRUCTURE','C02-TABLE','C02-UNDO-REDO','C02-COLD'],C03:['C03-FORMAT','C03-SELECTION','C03-IME','C03-WEBVIEW-HIT'],C04:['C04-CHAPTER','C04-QUESTION','C04-LINKS','C04-NORESULT'],C05:['C05-NAV','C05-READER','C05-QUOTE','C05-FAILURE-PRESERVE'],C06:['C06-DISCOVERED','C06-COLLECTED','C06-ADOPTED','C06-DUPLICATE','C06-DELETE-REOPEN','C06-EXCLUSION'],C07:['C07-LOCAL','C07-PLAYBACK','C07-TRIM','C07-VERIFY','C07-FAILURE','C07-WEB'],C08:['C08-FORMATS','C08-CANCEL-OVERWRITE','C08-TXT-CANCEL','C08-MEDIA','C08-EXTERNAL-CONFLICT','C08-PERMISSION','C08-COLD-MOVE'],G01:['G01-REQUIREMENTS','G01-INVALID','G01-RETENTION'],G02:['G02-GENERATE','G02-STATES','G02-FAILURE-RECOVERY'],G03:['G03-PREVIEW','G03-MANUAL-LAYOUT'],G04:['G04-REGENERATE','G04-IDENTITY','G04-CANCEL','G04-LATE-ISOLATION'],G05:['G05-EXPORT','G05-OPEN','G05-INTEGRITY'],G06:['G06-STYLE-HASH'],O01:['O01-GATEKEEPER','O01-CONFIGURE','O01-ISOLATION','O01-INVALID-KEY','O01-RESTART','O01-CLEANUP'],O02:['O02-STATE','O02-ZOOM-OVERLAY','O02-PERSISTENCE'],O03:['O03-UNSAVED','O03-ABNORMAL','O03-EXPLICIT-RESTORE'],O04:['O04-CANCEL','O04-NETWORK','O04-INTEGRITY']
};
const runId='12345678-1234-4abc-8def-1234567890ab',modelBase='https://maas.qianwenaiapi.com/compatible-mode/v1',modelOrigin='https://maas.qianwenaiapi.com';
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc&1)?((crc>>>1)^0xedb88320):(crc>>>1);}return(crc^0xffffffff)>>>0;}
function chunk(type,data){const name=Buffer.from(type),length=Buffer.alloc(4),sum=Buffer.alloc(4);length.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([length,name,data,sum]);}
function png(seed){const header=Buffer.alloc(13);header.writeUInt32BE(640,0);header.writeUInt32BE(480,4);header[8]=8;header[9]=2;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('tEXt',Buffer.from('real local screenshot '+seed+' '+'x'.repeat(2048))),chunk('IDAT',deflateSync(Buffer.alloc((640*3+1)*480))),chunk('IEND',Buffer.alloc(0))]);}
function officeDocument(format){const python=`import io,sys,zipfile
format=sys.argv[1];required={'PPTX':['[Content_Types].xml','ppt/presentation.xml'],'DOCX':['[Content_Types].xml','word/document.xml']}[format]
content={'[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>','ppt/presentation.xml':'<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>','word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'}
buffer=io.BytesIO()
with zipfile.ZipFile(buffer,'w',compression=zipfile.ZIP_DEFLATED) as archive:
 for name in required:archive.writestr(name,content[name])
sys.stdout.buffer.write(buffer.getvalue())
`;const result=spawnSync('/usr/bin/python3',['-I','-c',python,format]);assert.equal(result.status,0,result.stderr.toString());return result.stdout;}
function fixture(){
 const temp=mkdtempSync(join(tmpdir(),'maviso-local-frozen-')),repository=join(temp,'repo'),evidenceRoot=join(temp,'evidence');mkdirSync(repository);mkdirSync(evidenceRoot);
 writeFileSync(join(repository,'source.txt'),'frozen source\n');execFileSync('git',['init','-q'],{cwd:repository});execFileSync('git',['add','source.txt'],{cwd:repository});execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','frozen'],{cwd:repository});
 const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:repository,encoding:'utf8'}).trim(),sourceTree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:repository,encoding:'utf8'}).trim();
 const oid=execFileSync('git',['rev-parse','HEAD:source.txt'],{cwd:repository,encoding:'utf8'}).trim(),files=[{path:'source.txt',mode:'100644',sha256:hash(execFileSync('git',['cat-file','blob',oid],{cwd:repository}))}],sourceSnapshot={schemaVersion:1,sourceCommit,files};
 const snapshotHash=createHash('sha256').update('MAVISO-SOURCE-SNAPSHOT\n1\n'+sourceCommit+'\n');for(const file of files)snapshotHash.update(file.path+'\0'+file.mode+'\0'+file.sha256+'\n');
 const app=Buffer.from('final shipped Maviso executable\n'),appSHA256=hash(app),appTarget=join(evidenceRoot,'Maviso.app/Contents/MacOS/Maviso');mkdirSync(dirname(appTarget),{recursive:true});mkdirSync(join(evidenceRoot,'dist'),{recursive:true});writeFileSync(appTarget,app);
 const zipScript=`import pathlib,plistlib,sys,zipfile
root=pathlib.Path(sys.argv[1]);app=pathlib.Path(sys.argv[2]).read_bytes()
info=plistlib.dumps({'CFBundleIdentifier':'app.maviso.Maviso','CFBundleExecutable':'Maviso','CFBundleShortVersionString':'0.1.5','CFBundleVersion':'40','CFBundlePackageType':'APPL','MavisoProofOnly':False})
with zipfile.ZipFile(root/'dist/Maviso-macos26-arm64.zip','w',compression=zipfile.ZIP_DEFLATED) as archive:
 for name,data in [('Maviso.app/Contents/Info.plist',info),('Maviso.app/Contents/MacOS/Maviso',app)]:
  entry=zipfile.ZipInfo(name);entry.external_attr=(0o100644<<16);archive.writestr(entry,data)
`;const zipResult=spawnSync('/usr/bin/python3',['-I','-c',zipScript,evidenceRoot,appTarget],{encoding:'utf8'});assert.equal(zipResult.status,0,zipResult.stderr);
 const archive=readFileSync(join(evidenceRoot,'dist/Maviso-macos26-arm64.zip')),archiveSHA256=hash(archive);
 const candidate={tag:'v0.1.5',sourceCommit,sourceTree,sourceSnapshotSHA256:snapshotHash.digest('hex'),appSHA256,archiveSHA256,appPath:'Maviso.app/Contents/MacOS/Maviso'};
 const run={id:runId,status:'completed',conclusion:'success',startedAt:'2026-11-29T10:00:00.000Z',finishedAt:'2026-11-29T11:00:00.000Z'};
 const environment={platform:'darwin',arch:'arm64',osVersion:'macOS 26.6',nodeVersion:'v24.22.1',nodeExecutable:'/opt/homebrew/bin/node',swiftVersion:'Swift 6.2',xcodeVersion:'Xcode 26.0',runId,sourceCommit,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,appSHA256,archiveSHA256};
 run.environment=environment;
 const binding={sourceCommit,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,appSHA256,archiveSHA256,runId},evidence={},evidenceFiles={};
 const add=(path,bytes)=>{evidence[path]=bytes;evidenceFiles[path]=hash(bytes);};
 add('run.json',json(run));add('Maviso.app/Contents/MacOS/Maviso',app);add('native/harness',Buffer.from('compiled native acceptance harness\n'));
 const record=(path,command,result,body)=>{const resultPath='results/'+path+'.json',logPath='logs/'+path+'.log';add(resultPath,json({status:'passed',exitCode:0,command,...binding,...result}));const envelope={schemaVersion:1,runId,headSha:sourceCommit,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,appSHA256,archiveSHA256,command};add(logPath,Buffer.from('MAVISO_EXECUTION_ENVELOPE '+JSON.stringify(envelope)+'\n'+body+'\n'));return{...binding,status:'passed',exitCode:0,command,result:resultPath,log:logPath};};
 const tests={node:record('node','npm test',{tests:2,passed:2,failed:0,cancelled:0,skipped:0,todo:0},'ℹ tests 2\nℹ suites 0\nℹ pass 2\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 5'),swift:record('swift','swift test --package-path apps/macos --configuration release',{tests:1,failures:0},"Test Suite 'All tests' passed\nExecuted 1 tests, with 0 failures (0 unexpected)")};
 const scenarioRecords={};for(const [requirement,ids] of Object.entries(scenarios))scenarioRecords[requirement]={requirement,...record('scenario-'+requirement,'maviso shipped scenario '+requirement,{scenarioIds:ids,checks:ids.map(id=>({name:id,passed:true}))},ids.map(id=>'PASS '+id).join('\n'))};
 const outputs=[],readers={PPTX:['Microsoft PowerPoint','pptx'],DOCX:['Microsoft Word','docx'],PDF:['Preview','pdf'],HTML:['Safari','html']};
 for(const [format,[application,extension]] of Object.entries(readers)){const path='reader/output.'+extension,screenshot='reader/'+format+'.png',bytes=format==='PPTX'||format==='DOCX'?officeDocument(format):format==='PDF'?Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n'):Buffer.from('<!DOCTYPE html><html><body>actual exported HTML</body></html>\n');add(path,bytes);add(screenshot,png(format));outputs.push({format,path,sha256:hash(evidence[path]),application,version:'16.0',opened:true,screenshot});}
 const reader={...record('reader','maviso reader-output validation',{outputs},'PASS G05-OPEN\nPASS G05-INTEGRITY'),outputs};
 const nativeCommand='scripts/native-final-gates.sh',nativeResults={},gates=[];
 for(const name of gateNames){
  const status=name==='document-review'?'document_review_preflight_passed':name==='shipped-lifecycle'?'passed':'partial_ui_passed';
  const screenshots=name==='acceptance-gaps'?['1.png','2.png','3.png','4.png','5.png']:[];
  const checks=[{name:name+' acceptance',passed:true}];
  if(name==='shipped-lifecycle')checks.push(...['launch 1 executes the actual shipped bundle','shipped process terminated by SIGKILL, not a same-process rebuild','launch 2 executes the actual shipped bundle','cold relaunch uses a distinct shipped process','recovery does not restore stale write authority','cancelling overwrite preserves the owned sentinel byte-for-byte','confirmed TXT preserves readable markers after explicit semantic-loss approval','successful save retires the owned recovery checkpoint','owned shipped descendants cleaned'].map(name=>({name,passed:true})));
  const rawResult={status,checks,screenshots};
  if(name==='shipped-lifecycle')rawResult.shippedExecutable='/frozen/Maviso.app/Contents/MacOS/Maviso';
  const resultPath='gates/'+name+'/'+(name==='shipped-lifecycle'?'shipped-lifecycle-results.json':'results.json'),rawBytes=json(rawResult);
  add('raw/native-final-gates/'+resultPath,rawBytes);
  const result={...rawResult,...binding};
  if(name==='shipped-lifecycle')result.shippedAppSHA256=appSHA256;
  add('artifacts/native-final-gates/'+resultPath,json(result));
  for(const shot of screenshots)add('artifacts/native-final-gates/gates/'+name+'/'+shot,png(name+shot));
  add('artifacts/native-final-gates/logs/'+name+'.log',Buffer.from('native gate '+name+' completed\n'));
  nativeResults[name]=result;
  gates.push({name,status,checks:checks.length,passed:checks.length,screenshots:screenshots.length,result:resultPath,sha256:hash(rawBytes)});
 }
 const nativeResult='artifacts/native-final-gates/gate-summary.json',rawNativeResult='raw/native-final-gates/gate-summary.json',nativeLog='artifacts/native-final-gates/native.log';
 const rawSummary={status:'passed',sourceCommit,gates};
 add(rawNativeResult,json(rawSummary));add(nativeResult,json({status:'passed',exitCode:0,command:nativeCommand,...binding,sourceCommit,gates}));
 add(nativeLog,Buffer.from('MAVISO_EXECUTION_ENVELOPE '+JSON.stringify({schemaVersion:1,runId,headSha:sourceCommit,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,appSHA256,archiveSHA256,command:nativeCommand})+'\nALL SECRET-FREE NATIVE GATES PASSED\n'));
 const http=Array.from({length:15},(_,index)=>({count:index+1,maximum:17,method:index<2?'GET':'POST',path:index<2?'/compatible-mode/v1/models':'/compatible-mode/v1/chat/completions'})),httpOutcomes=http.map((entry,index)=>({...entry,phase:'response_headers',httpStatus:index===13?404:200,errorCategory:index===13?'not_found':null,elapsedMs:index+1}));httpOutcomes[12]={...httpOutcomes[12],phase:'transport_failure',httpStatus:null,errorCategory:'cancelled'};
 const results={...binding,status:'passed',checks:formalChecks.map(name=>({name,passed:true})),screenshots:['1.png','2.png','3.png','4.png','5.png'],ownedWorkerStopped:true,liveModelGate:{status:'passed',maximum:17,provider:'openai-compatible',baseURL:modelBase,origin:modelOrigin,model:'qwen3.8-flash',http,httpOutcomes,credentialStore:'unique temporary real Keychain item',credentialCleanup:'deleted and absent',workerStopped:true,keychainCreated:true,keychainReadCount:2,keychainSuccessfulUpdates:1}};
 const invalidKey={...binding,status:'passed',maximumModelRequests:1,provider:'openai-compatible',baseURL:modelBase,origin:modelOrigin,model:'qwen3.8-flash',http:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models'}],httpOutcomes:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models',phase:'response_headers',httpStatus:401,errorCategory:'authentication',elapsedMs:1}],credentialCleanup:'deleted and absent',workerStopped:true,checks:[{name:'O01 real Qwen invalid key returns 401 and stops without retry',passed:true}]};
 const generationRace={...binding,...generationRaceEvidence()};
 const native='artifacts/native-integration';add(native+'/results.json',json(results));results.screenshots.forEach((name,index)=>add(native+'/'+name,png('formal'+index)));add(native+'/integration-gates/invalid-key/invalid-credential-results.json',json(invalidKey));add(native+'/integration-gates/generation-race/generation-race-results.json',json(generationRace));add(native+'/secret-literal-scan.txt',Buffer.from('passed\n'));add(native+'/keychain-cleanup.txt',Buffer.from('true\n'));add(native+'/keychain-recovery.txt',Buffer.from('recovered_and_absent\n'));for(const name of ['invalid-key','generation-race'])add(native+'/integration-gates/'+name+'/keychain-recovery.txt',Buffer.from('confirmed_absent\n'));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),rawKey=publicKey.export({format:'der',type:'spki'}).subarray(-32),trust={keyID:hash(rawKey).slice(0,16),publicKeyBase64:rawKey.toString('base64')};
 const update={schemaVersion:1,keyID:trust.keyID,bundleIdentifier:'app.maviso.Maviso',version:'0.1.5',build:'40',executable:'Maviso',assetName:'Maviso-macos26-arm64.zip',archiveSHA256},payload=Buffer.from(['MAVISO-UPDATE',...Object.keys(update).map(key=>update[key]),''].join('\n'));update.signature=sign(null,payload,privateKey).toString('base64');add('dist/Maviso-update.json',json(update));
 const packet={schemaVersion:1,mode:'local-frozen-candidate',candidate,run,environment,sourceSnapshot,evidenceFiles,tests,scenarios:scenarioRecords,reader,native:{...binding,status:'passed',exitCode:0,command:nativeCommand,result:nativeResult,log:nativeLog,harness:{path:'native/harness',sha256:hash(evidence['native/harness'])}}};
 const receiptBinding={tag:candidate.tag,sourceCommit,sourceTree,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,appSHA256,archiveSHA256,runId};
 for(const name of zeroByteLogNames)add(zeroByteRawPrefix+name,Buffer.alloc(0));
 packet.zeroByteReceipts={schemaVersion:1,contract:'maviso-zero-byte-receipts/v1',candidate:{...receiptBinding},receipts:zeroByteLogNames.map(name=>({path:zeroByteRawPrefix+name,candidate:{...receiptBinding},bytes:0,sha256:zeroByteSHA256,classification:'receipt_only',testPassClaimed:false}))};
 const input={packet,evidence,evidenceSHA256:evidenceFiles,actualAppSHA256:appSHA256,actualArchiveSHA256:archiveSHA256,archiveProduct:{bundleIdentifier:'app.maviso.Maviso',executable:'Maviso',version:'0.1.5',build:'40',packageType:'APPL',proofOnly:false,appSHA256}};
 return{temp,repository,evidenceRoot,input,options:{repository,trust},archive,app,update};
}
function refreshEvidence(input,path){const digest=hash(input.evidence[path]);input.packet.evidenceFiles[path]=digest;input.evidenceSHA256[path]=digest;}
function removeEvidence(input,path){delete input.evidence[path];delete input.packet.evidenceFiles[path];delete input.evidenceSHA256[path];}
function editEvidenceJSON(input,path,change){const result=JSON.parse(input.evidence[path]);change(result);input.evidence[path]=json(result);refreshEvidence(input,path);}
function editResult(input,record,change){editEvidenceJSON(input,record.result,change);}
const nativeSummaryPath='artifacts/native-final-gates/gate-summary.json',rawNativeSummaryPath='raw/native-final-gates/gate-summary.json';
function nativeRawResultPath(name){return 'raw/native-final-gates/gates/'+name+'/'+(name==='shipped-lifecycle'?'shipped-lifecycle-results.json':'results.json');}
function writeNativeSummary(input,summary){input.evidence[nativeSummaryPath]=json(summary);refreshEvidence(input,nativeSummaryPath);input.evidence[rawNativeSummaryPath]=json({status:'passed',sourceCommit:summary.sourceCommit,gates:summary.gates});refreshEvidence(input,rawNativeSummaryPath);}
function editNativeSummary(input,change){const summary=JSON.parse(input.evidence[nativeSummaryPath]);change(summary);writeNativeSummary(input,summary);}
function editNativeRawResult(input,name,change){const path=nativeRawResultPath(name);editEvidenceJSON(input,path,change);const summary=JSON.parse(input.evidence[nativeSummaryPath]);summary.gates.find(gate=>gate.name===name).sha256=hash(input.evidence[path]);writeNativeSummary(input,summary);}
function materialize(f){for(const [path,bytes] of Object.entries(f.input.evidence)){const target=join(f.evidenceRoot,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,bytes);}writeFileSync(join(f.evidenceRoot,'candidate.json'),json(f.input.packet));return join(f.evidenceRoot,'candidate.json');}

test('valid local frozen candidate binds Git source, final App/ZIP, every scenario, logs, readers and Ed25519 update',()=>{const f=fixture();try{const result=verifyLocalFrozenCandidateEvidence(f.input,f.options);assert.equal(result.status,'verified');assert.equal(result.mode,'local-frozen-candidate');assert.equal(result.localRunId,runId);assert.equal(result.scenarioCount,Object.values(scenarios).flat().length);assert.equal(result.appSHA256,hash(f.app));assert.equal(result.archiveSHA256,hash(f.archive));assert.equal(result.zeroByteReceipts.status,'receipt_only');assert.equal(result.zeroByteReceipts.testPassClaimed,false);assert.ok(Object.keys(result.evidenceSHA256).length>=30);}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('real partial native preflight statuses and passed counts survive verification',()=>{const f=fixture();try{const verified=verifyLocalFrozenCandidateEvidence(f.input,f.options);assert.equal(verified.status,'verified');const summary=JSON.parse(f.input.evidence[nativeSummaryPath]);assert.equal(summary.status,'passed');for(const name of partialGateNames){const entry=summary.gates.find(gate=>gate.name===name),raw=JSON.parse(f.input.evidence[nativeRawResultPath(name)]);assert.equal(entry.status,'partial_ui_passed');assert.equal(raw.status,entry.status);assert.equal(entry.passed,raw.checks.length);assert.equal(entry.sha256,hash(f.input.evidence[nativeRawResultPath(name)]));}assert.equal(summary.gates.find(gate=>gate.name==='document-review').status,'document_review_preflight_passed');assert.equal(summary.gates.find(gate=>gate.name==='shipped-lifecycle').status,'passed');
 editNativeRawResult(f.input,'editor',result=>{result.status='passed';});editEvidenceJSON(f.input,'artifacts/native-final-gates/gates/editor/results.json',result=>{result.status='passed';});editNativeSummary(f.input,summary=>{summary.gates.find(gate=>gate.name==='editor').status='passed';});assert.equal(verifyLocalFrozenCandidateEvidence(f.input,f.options).status,'verified');}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('local frozen verifier rejects a failed formal result even with perfect cleanup markers',()=>{
 const f=fixture();try{
  editEvidenceJSON(f.input,'artifacts/native-integration/results.json',result=>{result.status='failed';});
  assert.equal(f.input.evidence['artifacts/native-integration/keychain-cleanup.txt'].toString().trim(),'true');
  assert.equal(f.input.evidence['artifacts/native-integration/keychain-recovery.txt'].toString().trim(),'recovered_and_absent');
  assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options),/Native acceptance did not pass/);
 }finally{rmSync(f.temp,{recursive:true,force:true});}
});
test('native gate verifier rejects failed, unknown, missing and inconsistent status/hash/count/check evidence',()=>{
 const changes=[
  x=>editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').status='failed';}),
  x=>editNativeRawResult(x,'editor',result=>{result.status='failed';}),
  x=>{editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').status='unknown';});editNativeRawResult(x,'editor',result=>{result.status='unknown';});},
  x=>editNativeSummary(x,summary=>{delete summary.gates.find(gate=>gate.name==='editor').status;}),
  x=>editNativeRawResult(x,'editor',result=>{delete result.status;}),
  x=>editNativeSummary(x,summary=>{delete summary.gates.find(gate=>gate.name==='editor').sha256;}),
  x=>editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').sha256='0'.repeat(64);}),
  x=>editNativeSummary(x,summary=>{delete summary.gates.find(gate=>gate.name==='editor').passed;}),
  x=>editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').passed=false;}),
  x=>editNativeSummary(x,summary=>{delete summary.gates.find(gate=>gate.name==='editor').checks;}),
  x=>editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').checks=0;}),
  x=>editNativeSummary(x,summary=>{delete summary.gates.find(gate=>gate.name==='editor').screenshots;}),
  x=>editNativeRawResult(x,'editor',result=>{delete result.checks;}),
  x=>editNativeRawResult(x,'editor',result=>{result.checks=[];}),
  x=>editNativeRawResult(x,'editor',result=>{result.checks[0].passed=false;}),
  x=>{editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='shipped-lifecycle').status='partial_ui_passed';});editNativeRawResult(x,'shipped-lifecycle',result=>{result.status='partial_ui_passed';});},
  x=>{editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='document-review').status='passed';});editNativeRawResult(x,'document-review',result=>{result.status='passed';});},
  x=>{editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').status='document_review_preflight_passed';});editNativeRawResult(x,'editor',result=>{result.status='document_review_preflight_passed';});},
  x=>{editNativeRawResult(x,'editor',result=>{result.status='passed';});},
  x=>editNativeSummary(x,summary=>{summary.gates.pop();}),
  x=>editNativeSummary(x,summary=>{summary.gates[0]=structuredClone(summary.gates[1]);}),
  x=>editNativeSummary(x,summary=>{summary.gates.find(gate=>gate.name==='editor').result='../escape.json';}),
  x=>removeEvidence(x,nativeRawResultPath('editor')),
  x=>editEvidenceJSON(x,'artifacts/native-final-gates/gates/editor/results.json',result=>{result.runId='87654321-4321-4abc-8def-1234567890ab';})
 ];
 for(const [index,change] of changes.entries()){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options),'negative native gate case '+index);}finally{rmSync(f.temp,{recursive:true,force:true});}}
});
test('local file verifier independently hashes evidence, ZIP product and signed update metadata',async()=>{const f=fixture();try{const packet=materialize(f),result=await verifyLocalFrozenCandidate(packet,f.evidenceRoot,f.options);assert.equal(result.status,'verified');assert.equal(result.archiveSHA256,hash(f.archive));}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('frozen source remains valid after checkout advances but rejects wrong commit, tree, bytes and snapshot hash',()=>{const f=fixture();try{writeFileSync(join(f.repository,'source.txt'),'new source\n');execFileSync('git',['add','source.txt'],{cwd:f.repository});execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','new source'],{cwd:f.repository});assert.doesNotThrow(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));
 const head=execFileSync('git',['rev-parse','HEAD'],{cwd:f.repository,encoding:'utf8'}).trim(),tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:f.repository,encoding:'utf8'}).trim();
 for(const change of [(x)=>{x.packet.sourceSnapshot.files[0].sha256='0'.repeat(64);},(x)=>{x.packet.candidate.sourceSnapshotSHA256='0'.repeat(64);},(x)=>{x.packet.candidate.sourceTree='1'.repeat(40);},(x)=>{x.packet.candidate.sourceCommit=head;x.packet.candidate.sourceTree=tree;x.packet.sourceSnapshot.sourceCommit=head;}]){const changed=structuredClone(f.input);change(changed);assert.throws(()=>verifyLocalFrozenCandidateEvidence(changed,f.options));}}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('rejects stale or wrong final App and ZIP hashes',()=>{for(const change of [(x)=>{x.actualAppSHA256='0'.repeat(64);},(x)=>{x.packet.candidate.appSHA256='0'.repeat(64);},(x)=>{x.actualArchiveSHA256='0'.repeat(64);},(x)=>{x.packet.candidate.archiveSHA256='0'.repeat(64);},(x)=>{x.archiveProduct.appSHA256='0'.repeat(64);},(x)=>{x.archiveProduct.packageType='BNDL';}]){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}});
test('rejects missing scenarios, scenario IDs, result checks and command logs',()=>{for(const change of [(x)=>{delete x.packet.scenarios.C01;},(x)=>{editResult(x,x.packet.scenarios.G06,result=>{result.scenarioIds=[];});},(x)=>{editResult(x,x.packet.scenarios.O04,result=>{result.checks[0].passed=false;});},(x)=>{editResult(x,x.packet.scenarios.C01,result=>{result.checks[0].name='C01-NEW-EXTRA';});},(x)=>{x.evidence[x.packet.scenarios.C01.log]=x.evidence[x.packet.scenarios.C01.log].toString().replace('PASS C01-NEW\n','PASS C01-NEW-EXTRA\n');refreshEvidence(x,x.packet.scenarios.C01.log);},(x)=>{x.packet.evidenceFiles['run.json']='0'.repeat(64);},(x)=>{removeEvidence(x,x.packet.tests.node.log);},(x)=>{removeEvidence(x,x.packet.scenarios.C08.log);},(x)=>{removeEvidence(x,x.packet.tests.swift.result);},(x)=>{x.evidence[x.packet.tests.node.log]=Buffer.from('no execution envelope\n');refreshEvidence(x,x.packet.tests.node.log);},(x)=>{x.evidence[x.packet.native.log]=Buffer.from('no native execution envelope\n');refreshEvidence(x,x.packet.native.log);}]){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}});
test('rejects fake/missing run IDs, stale log envelopes, incomplete environment and inconsistent test counts',()=>{for(const change of [(x)=>{delete x.packet.run.id;},(x)=>{x.packet.run.id='fake';},(x)=>{x.packet.run.id='123';},(x)=>{x.packet.run.id='00000000-0000-0000-4000-8000-000000000000';},(x)=>{editResult(x,x.packet.tests.node,result=>{result.runId='87654321-4321-4abc-8def-1234567890ab';});},(x)=>{delete x.packet.environment.swiftVersion;},(x)=>{editResult(x,x.packet.tests.node,result=>{result.failed=1;});},(x)=>{editResult(x,x.packet.tests.swift,result=>{result.tests=2;});}]){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}});
test('rejects invalid Ed25519 signature, wrong trust key, wrong signed ZIP and mocked reader output',()=>{
 for(const change of [
  (x)=>{const update=JSON.parse(x.evidence['dist/Maviso-update.json']);update.signature=Buffer.alloc(64,7).toString('base64');x.evidence['dist/Maviso-update.json']=json(update);refreshEvidence(x,'dist/Maviso-update.json');},
  (x)=>{x.packet.candidate.archiveSHA256='0'.repeat(64);},
  (x)=>{editResult(x,x.packet.reader,result=>{result.outputs[0].version='16.0 (MOCK)';});},
  (x)=>{editResult(x,x.packet.reader,result=>{delete result.outputs[3];});},
  (x)=>{let path;editResult(x,x.packet.reader,result=>{path=result.outputs[0].path;});x.evidence[path]=Buffer.from('replaced export\n');refreshEvidence(x,path);},
  (x)=>{editResult(x,x.packet.native,result=>{result.command='unbound native command';});},
  (x)=>{editEvidenceJSON(x,'artifacts/native-integration/results.json',result=>{result.runId='87654321-4321-4abc-8def-1234567890ab';});},
  (x)=>{editEvidenceJSON(x,'artifacts/native-final-gates/gates/shipped-lifecycle/shipped-lifecycle-results.json',result=>{result.shippedAppSHA256='0'.repeat(64);});}
 ]){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}
 const f=fixture();try{f.options.trust.keyID='0'.repeat(16);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}
});
test('local CLI rejects missing evidence inventory bytes without reading release/publish.json',async()=>{const f=fixture();try{const packet=materialize(f);rmSync(join(f.evidenceRoot,f.input.packet.tests.node.log));const result=spawnSync('/opt/homebrew/bin/node',['scripts/release-verify.mjs','--local-frozen-candidate',packet,f.evidenceRoot],{cwd:process.cwd(),encoding:'utf8',timeout:30000});assert.notEqual(result.status,0);assert.match(result.stderr,/Local frozen-candidate verification failed/);assert.doesNotMatch(result.stderr,/publish\.json/);}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('four exact zero-byte lifecycle receipts verify as receipt_only, never test passes',async()=>{const f=fixture();try{const packet=materialize(f),result=await verifyLocalFrozenCandidate(packet,f.evidenceRoot,f.options);assert.equal(result.status,'verified');assert.equal(result.zeroByteReceipts.status,'receipt_only');assert.equal(result.zeroByteReceipts.count,4);assert.equal(result.zeroByteReceipts.testPassClaimed,false);assert.deepEqual(new Set(result.zeroByteReceipts.paths),new Set(zeroByteLogNames.map(name=>zeroByteRawPrefix+name)));for(const path of result.zeroByteReceipts.paths)assert.equal(result.evidenceSHA256[path],zeroByteSHA256);}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('packets without empty lifecycle logs do not require a zero-byte contract',()=>{const f=fixture();try{for(const name of zeroByteLogNames)removeEvidence(f.input,zeroByteRawPrefix+name);delete f.input.packet.zeroByteReceipts;assert.equal(verifyLocalFrozenCandidateEvidence(f.input,f.options).status,'verified');}finally{rmSync(f.temp,{recursive:true,force:true});}});
test('file verifier rejects missing, tampered, symlink, nonregular, oversized and unreceipted zero-byte logs',async()=>{
 const mutations=[path=>rmSync(path),path=>writeFileSync(path,'tampered\n'),(path,temp)=>{rmSync(path);symlinkSync(join(temp,'outside-empty-log'),path);},path=>{rmSync(path);mkdirSync(path);},path=>truncateSync(path,134217729)];
 for(const [index,mutate] of mutations.entries()){const f=fixture();try{writeFileSync(join(f.temp,'outside-empty-log'),'');const packet=materialize(f),path=join(f.evidenceRoot,zeroByteRawPrefix+zeroByteLogNames[index%zeroByteLogNames.length]);mutate(path,f.temp);await assert.rejects(()=>verifyLocalFrozenCandidate(packet,f.evidenceRoot,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}
 const f=fixture();try{materialize(f);const path=zeroByteRawPrefix+'shipped-lifecycle-launch-3.stdout.log';f.input.evidence[path]=Buffer.alloc(0);refreshEvidence(f.input,path);writeFileSync(join(f.evidenceRoot,path),'');writeFileSync(join(f.evidenceRoot,'candidate.json'),json(f.input.packet));await assert.rejects(()=>verifyLocalFrozenCandidate(join(f.evidenceRoot,'candidate.json'),f.evidenceRoot,f.options),/not a bounded regular file/);}finally{rmSync(f.temp,{recursive:true,force:true});}
});
test('zeroByteReceipts require exact version, four unique safe paths and complete candidate bindings',()=>{const wrongBindings={tag:'v9.9.9',sourceCommit:'1'.repeat(40),sourceTree:'2'.repeat(40),sourceSnapshotSHA256:'3'.repeat(64),appSHA256:'4'.repeat(64),archiveSHA256:'5'.repeat(64),runId:'87654321-4321-4abc-8def-1234567890ab'};const changes=[];
 for(const key of Object.keys(wrongBindings)){changes.push(x=>{x.packet.zeroByteReceipts.candidate[key]=wrongBindings[key];},x=>{x.packet.zeroByteReceipts.receipts[0].candidate[key]=wrongBindings[key];});}
 changes.push(x=>{x.packet.zeroByteReceipts.schemaVersion=2;},x=>{x.packet.zeroByteReceipts.contract='maviso-zero-byte-receipts/v2';},x=>{x.packet.zeroByteReceipts.receipts.pop();},x=>{x.packet.zeroByteReceipts.receipts[1]=structuredClone(x.packet.zeroByteReceipts.receipts[0]);},x=>{x.packet.zeroByteReceipts.extra=true;},x=>{x.packet.zeroByteReceipts.receipts[0].path='raw/../../escape.log';},x=>{x.packet.zeroByteReceipts.receipts[0].path='/tmp/escape.log';},x=>{x.packet.zeroByteReceipts.receipts[0].path=zeroByteRawPrefix+'other.log';});
 for(const change of changes){const f=fixture();try{const changed=structuredClone(f.input);change(changed);assert.throws(()=>verifyLocalFrozenCandidateEvidence(changed,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}
});
test('zeroByteReceipts reject wrong bytes/digests, classifications and false test-pass claims',()=>{for(const change of [x=>{x.packet.zeroByteReceipts.receipts[0].sha256='0'.repeat(64);},x=>{x.packet.zeroByteReceipts.receipts[0].bytes=1;},x=>{x.packet.zeroByteReceipts.receipts[0].classification='passed';},x=>{x.packet.zeroByteReceipts.receipts[0].testPassClaimed=true;},x=>{x.packet.zeroByteReceipts.receipts[0].extra=true;},x=>{delete x.packet.zeroByteReceipts.receipts[0].candidate;}]){const f=fixture();try{const changed=structuredClone(f.input);change(changed);assert.throws(()=>verifyLocalFrozenCandidateEvidence(changed,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}});
test('missing declarations and every other empty evidence file fail closed',()=>{for(const change of [x=>removeEvidence(x,zeroByteRawPrefix+zeroByteLogNames[0]),x=>{delete x.packet.zeroByteReceipts;},x=>{const path='raw/unreceipted-empty.log';x.evidence[path]=Buffer.alloc(0);refreshEvidence(x,path);},x=>{const path=x.packet.tests.node.log;x.evidence[path]=Buffer.alloc(0);refreshEvidence(x,path);}]){const f=fixture();try{change(f.input);assert.throws(()=>verifyLocalFrozenCandidateEvidence(f.input,f.options));}finally{rmSync(f.temp,{recursive:true,force:true});}}});
