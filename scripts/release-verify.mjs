// A fail-closed release gate: no network calls, no credentials, no release mutation.
import assert from 'node:assert/strict';
import {lstat,open,readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,sep,basename,dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateSync} from 'node:zlib';
const MODEL_BASE='https://maas.qianwenaiapi.com/compatible-mode/v1',MODEL_ORIGIN='https://maas.qianwenaiapi.com',MODEL='qwen3.8-flash',MODELS_PATH='/compatible-mode/v1/models',CHAT_PATH='/compatible-mode/v1/chat/completions';
const formalChecks=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const nativeGateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
const recoveryStates=new Set(['confirmed_absent','recovered_and_absent']);
const sha256=/^[a-f0-9]{64}$/;
const CRC_TABLE=Uint32Array.from({length:256},(_,index)=>{let value=index;for(let bit=0;bit<8;bit++)value=(value&1)?((value>>>1)^0xedb88320):(value>>>1);return value>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=CRC_TABLE[(crc^byte)&255]^(crc>>>8);return(crc^0xffffffff)>>>0;}
function validatePNG(bytes,label){
 assert(bytes.length>1024&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),label+' is not a valid PNG');
 let offset=8,chunks=0,header=null,idatClosed=false,ended=false,palette=false;const idat=[];let idatBytes=0;
 while(offset<bytes.length){
  assert(offset+12<=bytes.length,label+' has a truncated PNG chunk');
  const size=bytes.readUInt32BE(offset),end=offset+12+size;assert(end<=bytes.length,label+' has a truncated PNG chunk');
  const type=bytes.toString('ascii',offset+4,offset+8);assert(/^[A-Za-z]{4}$/.test(type),label+' has an invalid PNG chunk type');
  assert(type[0]<'A'||type[0]>'Z'||['IHDR','PLTE','IDAT','IEND'].includes(type),label+' has an unknown critical PNG chunk');
  assert(crc32(bytes.subarray(offset+4,offset+8+size))===bytes.readUInt32BE(offset+8+size),label+' has an invalid PNG chunk CRC');
  const data=bytes.subarray(offset+8,offset+8+size);
  if(chunks===0)assert(type==='IHDR'&&size===13,label+' has no valid leading IHDR');
  if(type==='IHDR'){assert(!header&&size===13,label+' has duplicate or invalid IHDR');header={width:data.readUInt32BE(0),height:data.readUInt32BE(4),depth:data[8],color:data[9],compression:data[10],filter:data[11],interlace:data[12]};}
  else assert(header,label+' has image data before IHDR');
  if(type==='PLTE'){assert(!palette&&idat.length===0&&!ended&&size>0&&size<=768&&size%3===0&&header.color!==0&&header.color!==4,label+' has an invalid PNG palette');palette=true;}
  if(type==='IDAT'){assert(!ended&&!idatClosed,label+' has non-consecutive PNG image data');assert(header.color!==3||palette,label+' has indexed PNG data without PLTE');idat.push(data);idatBytes+=size;}
  else if(idat.length>0)idatClosed=true;
  if(type==='IEND'){assert(size===0&&end===bytes.length,label+' has invalid PNG trailing data');ended=true;}
  offset=end;chunks++;assert(chunks<=100000,label+' has excessive PNG chunks');
 }
 assert(header&&ended&&idatBytes>0,label+' is missing PNG image data or IEND');
 const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]},channels={0:1,2:3,3:1,4:2,6:4};
 assert(depths[header.color]?.includes(header.depth)&&header.compression===0&&header.filter===0&&[0,1].includes(header.interlace),label+' has invalid PNG image parameters');
 const passes=header.interlace?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
 const rows=[];let expected=0;
 for(const [x,y,dx,dy] of passes){const width=header.width>x?Math.ceil((header.width-x)/dx):0,height=header.height>y?Math.ceil((header.height-y)/dy):0;if(!width||!height)continue;const stride=Math.ceil(width*channels[header.color]*header.depth/8);rows.push({height,stride});expected+=height*(stride+1);}
 assert(expected>0&&expected<=536870912,label+' has unreasonable PNG image data');
 let raw;try{raw=inflateSync(Buffer.concat(idat,idatBytes),{maxOutputLength:expected+1});}catch{throw new Error(label+' has invalid compressed PNG image data');}
 assert(raw.length===expected,label+' has inconsistent PNG image data length');let cursor=0;
 for(const row of rows)for(let line=0;line<row.height;line++){assert(raw[cursor]<=4,label+' has an invalid PNG scanline filter');cursor+=row.stride+1;}
 assert(cursor===raw.length,label+' has inconsistent PNG scanlines');return header;
}
function plain(value,label){assert(typeof value==='string'&&value.length>0,label);return value;}
async function evidencePath(root,relativePath,label){
 assert(typeof relativePath==='string'&&relativePath.length>0&&!isAbsolute(relativePath)&&!relativePath.includes('\0'),label+' has an invalid path');
 const parts=relativePath.split('/');assert(parts.every(part=>part&&part!=='.'&&part!=='..'),label+' escapes its evidence directory');
 const target=resolve(root,...parts);assert(target.startsWith(root+sep),label+' escaped the downloaded artifact');
 let current=root;
 for(const part of parts){current=join(current,part);const stat=await lstat(current);assert(!stat.isSymbolicLink(),label+' contains a symbolic link');if(current!==target)assert(stat.isDirectory(),label+' has a non-directory parent');}
 return target;
}
async function openEvidence(root,relativePath,label,maximum){
 const path=await evidencePath(root,relativePath,label),target=await lstat(path);assert(target.isFile()&&!target.isSymbolicLink(),label+' is not a regular file');
 const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await handle.stat({bigint:true});assert(before.isFile()&&before.size>0n&&before.size<=BigInt(maximum),label+' is not a bounded regular file');
  return {path,handle,before};
 }catch(error){await handle.close();throw error;}
}
function unchanged(path,before,label){
 return lstat(path,{bigint:true}).then(after=>{assert(after.isFile()&&['dev','ino','size','mtimeNs','ctimeNs'].every(field=>after[field]===before[field]),label+' changed during verification');});
}
async function readEvidence(root,relativePath,label,digests,maximum=134217728){
 const {path,handle,before}=await openEvidence(root,relativePath,label,maximum),hash=createHash('sha256'),chunks=[];
 try{for await(const chunk of handle.createReadStream({autoClose:false})){hash.update(chunk);chunks.push(chunk);}await unchanged(path,before,label);}
 finally{await handle.close();}
 const digest=hash.digest('hex');digests[relativePath]=digest;return Buffer.concat(chunks);
}
async function hashEvidence(root,relativePath,label,digests,maximum=2000000000){
 const {path,handle,before}=await openEvidence(root,relativePath,label,maximum),hash=createHash('sha256');
 try{for await(const chunk of handle.createReadStream({autoClose:false}))hash.update(chunk);await unchanged(path,before,label);}
 finally{await handle.close();}
 const digest=hash.digest('hex');digests[relativePath]=digest;return digest;
}
async function readJSONEvidence(root,relativePath,label,digests){return JSON.parse((await readEvidence(root,relativePath,label,digests)).toString('utf8'));}
async function readTextEvidence(root,relativePath,label,digests){return (await readEvidence(root,relativePath,label,digests,1048576)).toString('utf8');}
async function verifyScreenshots(root,base,names,label,digests,minimum=0){
 assert(Array.isArray(names)&&names.length>=minimum,label+' screenshot list is incomplete');
 const paths=new Set(),images=new Set();
 for(const name of names){
  assert(typeof name==='string'&&name===basename(name)&&name!=='.'&&name!=='..',label+' has an unsafe screenshot name');
  const relativePath=base?join(base,name):name,bytes=await readEvidence(root,relativePath,label+' screenshot '+name,digests,67108864),digest=digests[relativePath];
  const image=validatePNG(bytes,label+' screenshot '+name);
  assert(image.width>=320&&image.height>=200&&image.width<=16384&&image.height<=16384,label+' screenshot dimensions are invalid');
  assert(!paths.has(relativePath),label+' contains duplicate screenshot evidence');paths.add(relativePath);images.add(digest);
 }
 return images.size;
}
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
export function verifyModelLedgerEvidence(input){
 const {results:e,invalidKey,generationRace}=input??{};
 assert(e?.status==='passed','Native acceptance did not pass');passedChecks(e,'Native acceptance',formalChecks);
 formalModelEvidence(e.liveModelGate);
 assert(e.liveModelGate.credentialStore==='unique temporary real Keychain item'&&e.liveModelGate.credentialCleanup==='deleted and absent'&&e.liveModelGate.workerStopped===true&&e.ownedWorkerStopped===true,'Formal credential or worker cleanup unverified');
 assert(e.liveModelGate.keychainCreated===true&&e.liveModelGate.keychainReadCount>=1&&e.liveModelGate.keychainSuccessfulUpdates>=1,'Real Keychain create/read/update evidence missing');
 assert(invalidKey?.status==='passed'&&invalidKey.maximumModelRequests===1,'Real invalid-key acceptance missing');exactTarget(invalidKey,'Invalid-key acceptance');passedChecks(invalidKey,'Invalid-key acceptance',['O01 real Qwen invalid key returns 401 and stops without retry']);
 const invalidHTTP=sequentialHTTP(invalidKey.http,1),invalidOutcomes=matchedHTTPOutcomes(invalidHTTP,invalidKey.httpOutcomes,1,'Invalid-key acceptance');
 assert(invalidHTTP.length===1&&invalidHTTP[0].method==='GET'&&invalidOutcomes[0].phase==='response_headers'&&invalidOutcomes[0].httpStatus===401&&invalidOutcomes[0].errorCategory==='authentication','Invalid-key request/outcome accounting is invalid');
 assert(invalidKey.credentialCleanup==='deleted and absent'&&invalidKey.workerStopped===true,'Invalid-key cleanup unverified');
 assert(generationRace?.status==='passed'&&generationRace.maximumModelRequests===6,'Real generation-race acceptance missing');exactTarget(generationRace,'Generation-race acceptance');passedChecks(generationRace,'Generation-race acceptance',['G04 real Qwen credential is confined to its owned Keychain item','G04 delayed generation cancels terminally without a result and retains the prior preview/task','G04 edited-plan regeneration replaces the preview locally without another model dispatch']);
 const raceHTTP=sequentialHTTP(generationRace.http,6),raceOutcomes=matchedHTTPOutcomes(raceHTTP,generationRace.httpOutcomes,6,'Generation-race acceptance',true);
 assert(raceHTTP.every(x=>x.method==='POST'&&x.path===CHAT_PATH)&&generationRace.realNetworkRequests===raceHTTP.length,'Generation-race HTTP accounting is invalid');
 assert(raceOutcomes.every(x=>x.phase==='transport_failure'||x.httpStatus>=200&&x.httpStatus<300),'Generation-race contains an unexpected provider failure');
 assert(generationRace.credentialCleanup==='deleted and absent'&&generationRace.workerStopped===true,'Generation-race cleanup unverified');
 return {status:'verified',formalLiveRequests:e.liveModelGate.http.length,invalidKeyRequests:invalidHTTP.length,generationRaceRequests:raceHTTP.length};
}
export function verifyReleaseEvidence(input){
 const {manifest:m,run:r,results:e,literalScan,keychainCleanup,keychainRecovery,keychainRecoveries,actualArchiveSHA256,coreTests,nativeGates,invalidKey,generationRace,evidenceDigests}=input;
 assert(m&&/^v\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(m.tag),'Invalid immutable release version');
 assert(/^[a-f0-9]{40}$/.test(m.sourceCommit),'Release requires an exact source commit');
 assert(Number.isSafeInteger(m.acceptanceRunId)&&m.acceptanceRunId>0,'Invalid acceptance run');
 assert(/^[a-f0-9]{64}$/.test(m.archiveSHA256),'Release requires expected archive SHA-256');
 assert(r?.id===m.acceptanceRunId&&r.status==='completed'&&r.conclusion==='success','Acceptance workflow did not complete successfully');
 assert(r.repository?.id===1435368889&&r.repository.full_name==='wyzh0117/maviso'&&r.repository.private===true,'Unexpected repository or visibility');
 assert(r.head_sha===m.sourceCommit&&r.head_branch==='main'&&r.path==='.github/workflows/application.yml'&&['push','workflow_dispatch'].includes(r.event),'Artifact is not the trusted full application acceptance run');
 assert(Array.isArray(e.screenshots)&&e.screenshots.length>=5,'Actual native UI evidence missing');
 verifyModelLedgerEvidence({results:e,invalidKey,generationRace});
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
 assert(actualArchiveSHA256===m.archiveSHA256,'Download archive differs from approved acceptance bytes');
 if(evidenceDigests){assert(evidenceDigests&&typeof evidenceDigests==='object'&&!Array.isArray(evidenceDigests),'Evidence digest inventory missing');const entries=Object.entries(evidenceDigests);assert(entries.length>=8&&entries.every(([path,digest])=>typeof path==='string'&&path.length>0&&sha256.test(digest)),'Evidence digest inventory is invalid');assert(new Set(entries.map(([,digest])=>digest)).size>=5,'Actual screenshot evidence is not distinct');}
 const verified={tag:m.tag,sourceCommit:m.sourceCommit,acceptanceRunId:m.acceptanceRunId,archiveSHA256:m.archiveSHA256};
 if(evidenceDigests)verified.evidenceSHA256=evidenceDigests;
 return verified;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]==='--model-ledgers'&&process.argv.length===3){
  try{
   const chunks=[];let bytes=0;for await(const chunk of process.stdin){bytes+=chunk.length;assert(bytes<=134217728,'Model ledger input is too large');chunks.push(chunk);}
   const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   console.log(JSON.stringify(verifyModelLedgerEvidence(input)));
  }catch(error){console.error('Model ledger verification failed:',error.message);process.exitCode=1;}
 }else try{
  assert(process.argv.length===5,'Usage: release-verify.mjs [--model-ledgers | manifest.json run.json downloaded-artifact-directory]');
  const directory=resolve(process.argv[4]),artifactRoot=await lstat(directory);
  assert(artifactRoot.isDirectory()&&!artifactRoot.isSymbolicLink(),'Downloaded artifact root is not a plain directory');
  const digests={},json=async relativePath=>readJSONEvidence(directory,relativePath,'Release evidence '+relativePath,digests);
  const text=async relativePath=>readTextEvidence(directory,relativePath,'Release evidence '+relativePath,digests);
  const summary=await json('artifacts/native-final-gates/gate-summary.json'),nativeResults={};
  for(const gate of summary.gates){
   const relativePath=join('artifacts/native-final-gates',gate.result);
   assert(!isAbsolute(gate.result)&&gate.result.split('/').every(part=>part&&part!=='.'&&part!=='..'),'Native gate result escaped its evidence directory');
   const result=await json(relativePath);nativeResults[gate.name]=result;
   await verifyScreenshots(directory,dirname(relativePath),result.screenshots??[],'Native gate '+gate.name,digests);
  }
  const recovery=async relativePath=>text(join('artifacts/native-integration',relativePath,'keychain-recovery.txt'));
  const nativeEvidence='artifacts/native-integration',results=await json(join(nativeEvidence,'results.json'));
  await verifyScreenshots(directory,nativeEvidence,results.screenshots,'Native acceptance',digests,5);
  const invalidKey=await json(join(nativeEvidence,'integration-gates/invalid-key/invalid-credential-results.json'));
  const generationRace=await json(join(nativeEvidence,'integration-gates/generation-race/generation-race-results.json'));
  await verifyScreenshots(directory,join(nativeEvidence,'integration-gates/invalid-key'),invalidKey.screenshots??[],'Invalid-key acceptance',digests);
  await verifyScreenshots(directory,join(nativeEvidence,'integration-gates/generation-race'),generationRace.screenshots??[],'Generation-race acceptance',digests);
  const actualArchiveSHA256=await hashEvidence(directory,'dist/Maviso-macos26-arm64.zip','Accepted release archive',digests);
  const result=verifyReleaseEvidence({manifest:JSON.parse(await readFile(process.argv[2],'utf8')),run:JSON.parse(await readFile(process.argv[3],'utf8')),results,literalScan:await text(join(nativeEvidence,'secret-literal-scan.txt')),keychainCleanup:await text(join(nativeEvidence,'keychain-cleanup.txt')),keychainRecovery:await recovery(''),keychainRecoveries:{'invalid-key':await recovery('integration-gates/invalid-key'),'generation-race':await recovery('integration-gates/generation-race')},actualArchiveSHA256,coreTests:await json('artifacts/core-tests/results.json'),nativeGates:{summary,results:nativeResults},invalidKey,generationRace,evidenceDigests:digests});
  console.log(JSON.stringify(result));
 }catch(error){console.error('Release verification failed:',error.message);process.exitCode=1;}
}
