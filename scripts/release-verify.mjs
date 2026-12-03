// A fail-closed release gate: no network calls, no credentials, no release mutation.
import assert from 'node:assert/strict';
import {lstat,open,readFile} from 'node:fs/promises';
import {constants,readFileSync} from 'node:fs';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {resolve,join,sep,basename,dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateSync} from 'node:zlib';
const MODEL_BASE='https://maas.qianwenaiapi.com/compatible-mode/v1',MODEL_ORIGIN='https://maas.qianwenaiapi.com',MODEL='qwen3.8-flash',MODELS_PATH='/compatible-mode/v1/models',CHAT_PATH='/compatible-mode/v1/chat/completions';
const formalChecks=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const nativeGateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
function assertNativeGateStatus(name,status,label){
 const allowed=name==='document-review'?['document_review_preflight_passed']:name==='shipped-lifecycle'?['passed']:nativeGateNames.includes(name)?['passed','partial_ui_passed']:[];
 assert(allowed.includes(status),label+' has an invalid native gate status: '+name+'/'+String(status));return status;
}
const localRequirements={
 C01:['C01-NEW','C01-IMPORT-FORMATS','C01-MIXED-PDF','C01-PARSE-FAILURE','C01-ORIGINAL-HASH','C01-MANUAL'],
 C02:['C02-STRUCTURE','C02-TABLE','C02-UNDO-REDO','C02-COLD'],C03:['C03-FORMAT','C03-SELECTION','C03-IME','C03-WEBVIEW-HIT'],
 C04:['C04-CHAPTER','C04-QUESTION','C04-LINKS','C04-NORESULT'],C05:['C05-NAV','C05-READER','C05-QUOTE','C05-FAILURE-PRESERVE'],
 C06:['C06-DISCOVERED','C06-COLLECTED','C06-ADOPTED','C06-DUPLICATE','C06-DELETE-REOPEN','C06-EXCLUSION'],
 C07:['C07-LOCAL','C07-PLAYBACK','C07-TRIM','C07-VERIFY','C07-FAILURE','C07-WEB'],
 C08:['C08-FORMATS','C08-CANCEL-OVERWRITE','C08-TXT-CANCEL','C08-MEDIA','C08-EXTERNAL-CONFLICT','C08-PERMISSION','C08-COLD-MOVE'],
 G01:['G01-REQUIREMENTS','G01-INVALID','G01-RETENTION'],G02:['G02-GENERATE','G02-STATES','G02-FAILURE-RECOVERY'],
 G03:['G03-PREVIEW','G03-MANUAL-LAYOUT'],G04:['G04-REGENERATE','G04-IDENTITY','G04-CANCEL','G04-LATE-ISOLATION'],
 G05:['G05-EXPORT','G05-OPEN','G05-INTEGRITY'],G06:['G06-STYLE-HASH'],
 O01:['O01-GATEKEEPER','O01-CONFIGURE','O01-ISOLATION','O01-INVALID-KEY','O01-RESTART','O01-CLEANUP'],
 O02:['O02-STATE','O02-ZOOM-OVERLAY','O02-PERSISTENCE'],O03:['O03-UNSAVED','O03-ABNORMAL','O03-EXPLICIT-RESTORE'],
 O04:['O04-CANCEL','O04-NETWORK','O04-INTEGRITY']
};
const updateManifestFields=['schemaVersion','keyID','bundleIdentifier','version','build','executable','assetName','archiveSHA256','signature'];
const localArchiveName='Maviso-macos26-arm64.zip',localAppPath='Maviso.app/Contents/MacOS/Maviso';
const zeroByteContract='maviso-zero-byte-receipts/v1',zeroByteSHA256='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const zeroByteRawPrefix='raw/native-final-gates/gates/shipped-lifecycle/',zeroByteLogNames=['shipped-lifecycle-launch-1.stdout.log','shipped-lifecycle-launch-1.stderr.log','shipped-lifecycle-launch-2.stdout.log','shipped-lifecycle-launch-2.stderr.log'];
const zeroBytePaths=new Set(zeroByteLogNames.map(name=>zeroByteRawPrefix+name));
const localRunID=/^[0-9]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const recoveryStates=new Set(['confirmed_absent','recovered_and_absent']);
 const sha256=/^[a-f0-9]{64}$/;
 const boundedInt=value=>value.length<=19&&BigInt(value)<=9_223_372_036_854_775_807n;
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
async function openEvidence(root,relativePath,label,maximum,allowEmpty=false){
 const path=await evidencePath(root,relativePath,label),target=await lstat(path,{bigint:true});assert(target.isFile()&&!target.isSymbolicLink(),label+' is not a regular file');
 const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await handle.stat({bigint:true});assert(before.isFile()&&(allowEmpty?before.size>=0n:before.size>0n)&&before.size<=BigInt(maximum),label+' is not a bounded regular file');
  assert(before.dev===target.dev&&before.ino===target.ino,label+' changed before reopening');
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
async function readZeroByteEvidence(root,relativePath,label,digests){
 const {path,handle,before}=await openEvidence(root,relativePath,label,0,true),hash=createHash('sha256');
 try{const chunk=Buffer.alloc(1);const read=await handle.read(chunk,0,1,null);assert(read.bytesRead===0,label+' is not empty');await unchanged(path,before,label);}
 finally{await handle.close();}
 const digest=hash.digest('hex');assert(digest===zeroByteSHA256,label+' has an invalid empty-file digest');digests[relativePath]=digest;return Buffer.alloc(0);
}
function exactReceiptBinding(value,binding,label){assert(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===Object.keys(binding).length&&Object.keys(binding).every(key=>value[key]===binding[key]),label+' candidate binding mismatch');}
function zeroByteReceiptPaths(packet){
 if(packet.zeroByteReceipts===undefined)return new Map();
 const contract=packet.zeroByteReceipts,binding={tag:packet.candidate.tag,sourceCommit:packet.candidate.sourceCommit,sourceTree:packet.candidate.sourceTree,sourceSnapshotSHA256:packet.candidate.sourceSnapshotSHA256,appSHA256:packet.candidate.appSHA256,archiveSHA256:packet.candidate.archiveSHA256,runId:packet.run.id};
 assert(contract&&typeof contract==='object'&&!Array.isArray(contract)&&Object.keys(contract).length===4&&contract.schemaVersion===1&&contract.contract===zeroByteContract,'Invalid zeroByteReceipts contract');exactReceiptBinding(contract.candidate,binding,'zeroByteReceipts contract');
 assert(Array.isArray(contract.receipts)&&contract.receipts.length===4,'zeroByteReceipts must contain exactly four receipts');
 const paths=new Map();
 for(const receipt of contract.receipts){
  assert(receipt&&typeof receipt==='object'&&!Array.isArray(receipt)&&Object.keys(receipt).length===6,'Invalid zeroByteReceipt record fields');
  assert(typeof receipt.path==='string'&&zeroBytePaths.has(receipt.path),'Unsafe zeroByteReceipt path');assert(!paths.has(receipt.path),'Duplicate zeroByteReceipt path');
  exactReceiptBinding(receipt.candidate,binding,'zeroByteReceipt '+receipt.path);assert(receipt.bytes===0&&receipt.sha256===zeroByteSHA256&&receipt.classification==='receipt_only'&&receipt.testPassClaimed===false,'zeroByteReceipt is not an exact empty-file receipt');
  paths.set(receipt.path,receipt);
 }
 assert(paths.size===4&&zeroByteLogNames.every(name=>paths.has(zeroByteRawPrefix+name)),'zeroByteReceipts lifecycle log set is incomplete');return paths;
}
function verifyZeroByteReceiptBytes(packet,evidence,digests){
 const paths=zeroByteReceiptPaths(packet);if(!paths.size)return null;
 for(const [path,receipt] of paths)assert(Object.hasOwn(evidence,path)&&Buffer.isBuffer(evidence[path])&&evidence[path].length===0&&digests[path]===receipt.sha256,'zeroByteReceipt raw bytes are missing or not empty: '+path);
 return{status:'receipt_only',schemaVersion:1,contract:zeroByteContract,count:paths.size,testPassClaimed:false,paths:[...paths.keys()]};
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
 exactTarget(gate,'Formal live acceptance');assert(gate.status==='passed'&&gate.maximum===17,'Bounded real model acceptance missing');
 const http=sequentialHTTP(gate.http,17),outcomes=matchedHTTPOutcomes(http,gate.httpOutcomes,17,'Formal live acceptance',true);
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
const generationRaceScenarios=['prior','cancelled','cancelRetry','duplicate','stale','fresh'];
const generationRaceChecks=[
 'G04 real Qwen credential is confined to its owned Keychain item',
 'G04 prior generation publishes an actual rendered preview',
 'G04 delayed generation cancels terminally without a result and retains the prior preview/task',
 'G04 injected late completion after cancel cannot replace the prior preview',
 'G04 cancelled snapshot retry publishes a fresh result and rejects the old late completion',
 'G04 duplicate generate submission creates one task/request and no concurrent second start',
 'G04 organizer edit and stale snapshot completion cannot publish over newer state',
 'G04 fresh generation publishes only the current organizer snapshot',
 'G04 edited-plan regeneration replaces the preview locally without another model dispatch',
 'G04 exactly six real provider dispatches are linked to required scenarios'
];
function generationRaceRecord(scenarios,name,label){
 const value=scenarios?.[name];assert(value&&typeof value==='object'&&!Array.isArray(value),label+' is missing scenario '+name);return value;
}
export function verifyGenerationRaceEvidence(generationRace){
 const label='Generation-race acceptance';
 assert(generationRace?.status==='passed'&&generationRace.expectedModelRequests===6&&generationRace.maximumModelRequests===6,label+' must prove exactly six model requests');
 exactTarget(generationRace,label);passedChecks(generationRace,label,generationRaceChecks);
 const requiredScenarioNames=[...generationRaceScenarios,'lateCompletion','regenerated'];
 const scenarios=generationRace.scenarios;
 assert(scenarios&&typeof scenarios==='object'&&!Array.isArray(scenarios)&&Object.keys(scenarios).length===requiredScenarioNames.length&&requiredScenarioNames.every(name=>Object.hasOwn(scenarios,name)),label+' scenario ledger is incomplete or contains unbound scenarios');
 const observedHTTPCount=Array.isArray(generationRace.http)?generationRace.http.length:'missing';
 assert(observedHTTPCount===6,label+' observed '+observedHTTPCount+' HTTP dispatches; exactly six real POST dispatches are required');
 const http=sequentialHTTP(generationRace.http,6),outcomes=matchedHTTPOutcomes(http,generationRace.httpOutcomes,6,label,true);
 assert(http.every((entry,index)=>entry.count===index+1&&entry.method==='POST'&&entry.path===CHAT_PATH),label+' must contain exactly six real POST dispatches');
 assert(generationRace.realNetworkRequests===6,label+' must report exactly six real network requests');
 assert(outcomes[1].phase==='transport_failure'&&outcomes[1].httpStatus===null&&outcomes[1].errorCategory==='cancelled',label+' cancellation outcome is not linked to the cancelled scenario');
 assert(outcomes.every((outcome,index)=>index===1||outcome.phase==='response_headers'&&outcome.httpStatus>=200&&outcome.httpStatus<300),label+' contains an unexpected provider failure');
 const counts=generationRace.counts;
 assert(counts&&counts.generateTaskDispatches===7&&counts.modelGenerationDispatches===6&&counts.localPlanRegenerations===1&&counts.observedModelHTTPDispatches===6&&counts.cancelRequests===1&&counts.injectedLateCompletions===2&&counts.maximumConcurrentGenerateStarts===1&&counts.activeGenerateStarts===0,label+' dispatch and local-regeneration counts are inconsistent');
 const requestIDs=new Set(),taskIDs=new Set();
 for(const [index,name] of generationRaceScenarios.entries()){
  const scenario=generationRaceRecord(scenarios,name,label);
  assert(typeof scenario.requestId==='string'&&scenario.requestId.length>0&&typeof scenario.taskId==='string'&&scenario.taskId.length>0,label+' has incomplete request/task identity for '+name);
  assert(!requestIDs.has(scenario.requestId)&&!taskIDs.has(scenario.taskId),label+' reuses an unrelated task or request identity');requestIDs.add(scenario.requestId);taskIDs.add(scenario.taskId);
  assert(scenario.localPlan===false&&scenario.httpCount===index+1&&scenario.httpDispatchDelta===1,label+' scenario '+name+' is not linked to its ordered remote dispatch');
  assert(Number.isSafeInteger(scenario.inputVersion)&&scenario.inputVersion>0,label+' scenario '+name+' has no input snapshot version');
 }
 const prior=scenarios.prior,cancelled=scenarios.cancelled,retry=scenarios.cancelRetry,duplicate=scenarios.duplicate,stale=scenarios.stale,fresh=scenarios.fresh;
 for(const scenario of [prior,cancelled,retry,duplicate,stale,fresh])assert(scenario.taskStatus==='succeeded'||scenario.taskStatus==='cancelled',label+' has an invalid task state');
 assert(prior.taskStatus==='succeeded'&&prior.resultId===prior.requestId&&prior.previewRequestId===prior.requestId,label+' prior preview is not bound to its successful result');
 assert(cancelled.taskStatus==='cancelled'&&cancelled.resultId===null&&cancelled.previewRequestId===prior.requestId&&cancelled.dispatchObservedBeforeCancel===true,label+' cancellation was not observed after dispatch while retaining the prior preview');
 const snapshotHash=/^[a-f0-9]{64}$/;
 assert(snapshotHash.test(cancelled.inputSnapshotSHA256)&&retry.inputSnapshotSHA256===cancelled.inputSnapshotSHA256&&retry.inputVersion===cancelled.inputVersion,label+' retry did not reuse the exact cancelled input snapshot');
 assert(retry.retryOfRequestId===cancelled.requestId&&retry.retryOfTaskId===cancelled.taskId&&retry.requestId!==cancelled.requestId&&retry.taskId!==cancelled.taskId,label+' retry is not a new task for the cancelled request');
 assert(retry.taskStatus==='succeeded'&&retry.resultId===retry.requestId&&retry.previewRequestId===retry.requestId&&retry.preRetryPreviewRequestId===prior.requestId&&retry.preRetryPriorTaskStatus==='succeeded'&&retry.postRetryLatePreviewRequestId===retry.requestId&&retry.postRetryLateTaskStatus==='cancelled',label+' cancelled-snapshot retry did not publish fresh output while rejecting the old late result');
 assert(duplicate.taskStatus==='succeeded'&&duplicate.resultId===duplicate.requestId&&duplicate.previewRequestId===duplicate.requestId&&duplicate.submissionAttempts===2&&duplicate.taskDispatchDelta===1&&duplicate.modelDispatchDelta===1&&duplicate.secondSubmissionHTTPDelta===0&&duplicate.maximumConcurrentStarts===1,label+' duplicate submission created more than one task or dispatch');
 assert(stale.taskStatus==='succeeded'&&stale.resultId===stale.requestId&&stale.published===false&&stale.retainedPreviewRequestId===duplicate.requestId&&stale.newerDocumentVersion>stale.inputVersion,label+' stale completion was not isolated from the newer document state');
 assert(fresh.taskStatus==='succeeded'&&fresh.resultId===fresh.requestId&&fresh.previewRequestId===fresh.requestId&&fresh.previewStale===false,label+' fresh generation did not publish its current snapshot');
 const late=scenarios.lateCompletion,regenerated=scenarios.regenerated;
 assert(late.requestId===cancelled.requestId&&late.taskId===cancelled.taskId&&late.httpDispatchDelta===0&&late.injectionCount===2&&late.persistedStatus==='cancelled'&&late.postRetryRetainedPreviewRequestId===retry.requestId,label+' late completion was not isolated before and after retry');
 assert(typeof regenerated.requestId==='string'&&regenerated.requestId.length>0&&typeof regenerated.taskId==='string'&&regenerated.taskId.length>0&&regenerated.requestId!==regenerated.taskId&&!requestIDs.has(regenerated.requestId)&&!taskIDs.has(regenerated.taskId)&&regenerated.localPlan===true&&regenerated.taskStatus==='succeeded'&&regenerated.httpCount===6&&regenerated.taskDispatchDelta===1&&regenerated.modelDispatchDelta===0&&regenerated.httpDispatchDelta===0&&regenerated.resultId===regenerated.requestId&&regenerated.previewRequestId===regenerated.requestId,label+' local edited-plan regeneration is not proven to use zero model requests');
 assert(generationRace.credentialCleanup==='deleted and absent'&&generationRace.workerStopped===true,label+' cleanup unverified');
 return{status:'verified',generationRaceRequests:6};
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
 const race=verifyGenerationRaceEvidence(generationRace);
 return {status:'verified',formalLiveRequests:e.liveModelGate.http.length,invalidKeyRequests:invalidHTTP.length,generationRaceRequests:race.generationRaceRequests};
}
function sourceSnapshotDigest(commit,files){
 const hash=createHash('sha256').update('MAVISO-SOURCE-SNAPSHOT\n1\n'+commit+'\n');
 for(const file of files)hash.update(file.path+'\0'+file.mode+'\0'+file.sha256+'\n');
 return hash.digest('hex');
}
function verifySourceSnapshotEvidence(snapshot,candidate,options={}){
 assert(snapshot?.schemaVersion===1&&snapshot.sourceCommit===candidate.sourceCommit,'Source snapshot commit mismatch');
 assert(Array.isArray(snapshot.files)&&snapshot.files.length>0,'Source snapshot inventory missing');
 const paths=new Set();
 for(const file of snapshot.files){
  assert(typeof file.path==='string'&&file.path.length>0&&!isAbsolute(file.path)&&!/[\\\0]/.test(file.path)&&file.path.split('/').every(part=>part&&part!=='.'&&part!=='..'),'Unsafe source snapshot path');
  assert(!paths.has(file.path)&&['100644','100755','120000'].includes(file.mode)&&sha256.test(file.sha256),'Invalid or duplicate source snapshot entry');paths.add(file.path);
 }
 assert(sourceSnapshotDigest(candidate.sourceCommit,snapshot.files)===candidate.sourceSnapshotSHA256,'Immutable source snapshot hash mismatch');
 const repository=options.repository??resolve(import.meta.dirname,'..');
 const tree=execFileSync('/usr/bin/git',['rev-parse',candidate.sourceCommit+'^{tree}'],{cwd:repository,encoding:'utf8'}).trim();
 assert(candidate.sourceTree===tree,'Source snapshot tree does not match its commit');
 const raw=execFileSync('/usr/bin/git',['ls-tree','-r','-z','--full-tree',candidate.sourceCommit],{cwd:repository,maxBuffer:64*1024*1024});
 const entries=raw.toString('utf8').split('\0').filter(Boolean).map(row=>{const match=/^(100644|100755|120000) blob ([a-f0-9]{40})\t(.+)$/.exec(row);assert(match,'Unsupported source tree entry');return{mode:match[1],oid:match[2],path:match[3]};});
 assert(entries.length===snapshot.files.length,'Source snapshot is incomplete');
 const readBlob=options.readBlob??(oid=>execFileSync('/usr/bin/git',['cat-file','blob',oid],{cwd:repository,maxBuffer:128*1024*1024}));
 for(let i=0;i<entries.length;i++){
  const actual=entries[i],expected=snapshot.files[i];assert(actual.path===expected.path&&actual.mode===expected.mode,'Source snapshot ordering or mode differs from Git');
  assert(createHash('sha256').update(readBlob(actual.oid)).digest('hex')===expected.sha256,'Source snapshot bytes differ from commit: '+actual.path);
 }
 return candidate.sourceSnapshotSHA256;
}
function localRelativePath(value,label){assert(typeof value==='string'&&value.length>0&&!isAbsolute(value)&&!value.includes('\0')&&value.split('/').every(part=>part&&part!=='.'&&part!=='..'),label+' has an unsafe evidence path');return value;}
function localBinding(value,candidate,run,label){assert(value&&['sourceCommit','sourceSnapshotSHA256','appSHA256','archiveSHA256'].every(key=>value[key]===candidate[key])&&value.runId===run.id,label+' is not bound to the frozen candidate and local run');}
function localExecution(log,record,label){
 assert(typeof log==='string'&&log.length>0,label+' log missing');const lines=log.split(/\r?\n/),prefix='MAVISO_EXECUTION_ENVELOPE ';
 assert(lines[0]?.startsWith(prefix),label+' log is missing its leading execution envelope');
 const envelopes=lines.filter(line=>line.startsWith(prefix));assert(envelopes.length===1,label+' log has ambiguous execution envelopes');
 const expected={schemaVersion:1,runId:record.runId,headSha:record.sourceCommit,sourceSnapshotSHA256:record.sourceSnapshotSHA256,appSHA256:record.appSHA256,archiveSHA256:record.archiveSHA256,command:record.command};
 assert(JSON.stringify(JSON.parse(envelopes[0].slice(prefix.length)))===JSON.stringify(expected),label+' execution envelope differs from its result');
}
function localRecord(record,label,candidate,run,files){
 assert(record&&typeof record==='object'&&!Array.isArray(record),label+' result missing');localBinding(record,candidate,run,label);
 assert(record.status==='passed'&&record.exitCode===0,label+' did not pass');
 for(const key of ['result','log'])assert(localRelativePath(record[key],label+' '+key)&&Object.hasOwn(files,record[key]),label+' '+key+' is absent from the evidence inventory');
 const result=JSON.parse(files[record.result].toString('utf8')),log=files[record.log].toString('utf8');
 localBinding(result,candidate,run,label+' result');assert(result.status==='passed'&&result.exitCode===0&&result.command===record.command,label+' result status or command mismatch');
 localExecution(log,result,label);return{result,log};
}
function localScreenshots(files,base,names,label,minimum=0){
 assert(Array.isArray(names)&&names.length>=minimum,label+' screenshots incomplete');const paths=new Set(),images=new Set();
 for(const name of names){
  assert(typeof name==='string'&&name===basename(name)&&name!=='.'&&name!=='..',label+' has an unsafe screenshot name');
  const path=join(base,name);assert(Object.hasOwn(files,path),label+' screenshot is absent from the evidence inventory');assert(!paths.has(path),label+' has duplicate screenshots');paths.add(path);
  const image=validatePNG(files[path],label+' screenshot '+name);assert(image.width>=320&&image.height>=200&&image.width<=16384&&image.height<=16384,label+' screenshot dimensions invalid');images.add(createHash('sha256').update(files[path]).digest('hex'));
 }
 return images.size;
}
function localEnvironment(environment,candidate,run){
 const fields=['platform','arch','osVersion','nodeVersion','nodeExecutable','swiftVersion','xcodeVersion','runId','sourceCommit','sourceSnapshotSHA256','appSHA256','archiveSHA256'];
 assert(environment&&typeof environment==='object'&&!Array.isArray(environment)&&Object.keys(environment).length===fields.length&&fields.every(key=>typeof environment[key]==='string'&&environment[key].length>0),'Local run environment is incomplete');
 assert(environment.platform==='darwin'&&environment.arch==='arm64'&&isAbsolute(environment.nodeExecutable)&&/^v\d+\.\d+\.\d+$/.test(environment.nodeVersion),'Local run did not use the required macOS arm64 Node environment');
 assert(environment.runId===run.id&&environment.sourceCommit===candidate.sourceCommit&&environment.sourceSnapshotSHA256===candidate.sourceSnapshotSHA256&&environment.appSHA256===candidate.appSHA256&&environment.archiveSHA256===candidate.archiveSHA256,'Local run environment is not bound to the candidate');
}
function validateReaderOutput(format,bytes,label){
 assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=134217728,label+' output is missing or unbounded');
 if(format==='PDF'){
  assert(bytes.subarray(0,5).toString('ascii')==='%PDF-'&&bytes.subarray(-2048).includes(Buffer.from('%%EOF')),label+' output is not a complete PDF');return;
 }
 if(format==='HTML'){
  const text=bytes.toString('utf8').replace(/^\uFEFF/,'').trim();assert(/^<!doctype\s+html\b/i.test(text)&&/<html(?:\s|>)/i.test(text)&&/<\/html>\s*$/i.test(text),label+' output is not a complete HTML document');return;
 }
 const python=`import io,stat,sys,zipfile,xml.etree.ElementTree as ET
format=sys.argv[1];data=io.BytesIO(sys.stdin.buffer.read())
with zipfile.ZipFile(data) as archive:
 entries=archive.infolist()
 if len(entries)>10000 or sum(entry.file_size for entry in entries)>268435456:raise SystemExit(65)
 required={'PPTX':['[Content_Types].xml','ppt/presentation.xml'],'DOCX':['[Content_Types].xml','word/document.xml']}[format]
 for name,limit in zip(required,[4194304,33554432]):
  matches=[entry for entry in entries if entry.filename==name]
  if len(matches)!=1:raise SystemExit(65)
  entry=matches[0]
  if not (stat.S_ISREG(entry.external_attr>>16) or stat.S_IFMT(entry.external_attr>>16)==0) or not 0<entry.file_size<=limit or entry.flag_bits&1 or entry.compress_type not in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED):raise SystemExit(65)
  with archive.open(entry) as raw:content=raw.read(limit+1)
  if len(content)!=entry.file_size:raise SystemExit(65)
  ET.fromstring(content)
`;
 const result=spawnSync('/usr/bin/python3',['-I','-c',python,format],{input:bytes,stdio:['pipe','pipe','pipe'],encoding:'utf8',timeout:30000,maxBuffer:4096});assert(!result.error&&result.status===0,label+' output is not a valid '+format+' document');
}
function verifyLocalUpdateManifest(manifest,candidate,archiveProduct,options={}){
 assert(manifest&&typeof manifest==='object'&&!Array.isArray(manifest)&&Object.keys(manifest).length===updateManifestFields.length&&updateManifestFields.every(key=>Object.hasOwn(manifest,key)),'Invalid local update manifest fields');
 assert(manifest.schemaVersion===1&&updateManifestFields.slice(1).every(key=>typeof manifest[key]==='string'),'Invalid local update manifest types');
 assert(manifest.bundleIdentifier==='app.maviso.Maviso'&&manifest.executable==='Maviso'&&manifest.assetName===localArchiveName&&sha256.test(manifest.archiveSHA256),'Invalid local update asset identity');
 assert(/^\d+\.\d+\.\d+$/.test(manifest.version)&&manifest.version.split('.').every(boundedInt)&&manifest.version===candidate.tag.slice(1).split('-')[0]&&/^[1-9]\d*$/.test(manifest.build)&&boundedInt(manifest.build),'Invalid local update version/build');
 assert(manifest.archiveSHA256===candidate.archiveSHA256,'Update manifest does not bind the final ZIP');
 assert(archiveProduct?.bundleIdentifier===manifest.bundleIdentifier&&archiveProduct.executable===manifest.executable&&archiveProduct.version===manifest.version&&String(archiveProduct.build)===manifest.build&&archiveProduct.packageType==='APPL'&&archiveProduct.proofOnly===false&&archiveProduct.appSHA256===candidate.appSHA256,'Final ZIP product or App digest differs from signed metadata');
 const trust=options.trust??(()=>{const source=readFileSync(resolve(import.meta.dirname,'../apps/macos/Sources/MavisoNative/UpdateTrust.swift'),'utf8');const key=[...source.matchAll(/^\s*public static let keyID="([a-f0-9]{16})"$/gm)],keys=[...source.matchAll(/^\s*public static let publicKeyBase64="([A-Za-z0-9+/]{43}=)"$/gm)];assert(key.length===1&&keys.length===1,'Cannot read pinned client update trust');return{keyID:key[0][1],publicKeyBase64:keys[0][1]};})();
 const rawKey=Buffer.from(trust.publicKeyBase64,'base64');assert(rawKey.length===32&&createHash('sha256').update(rawKey).digest('hex').slice(0,16)===trust.keyID&&manifest.keyID===trust.keyID,'Update key does not match the pinned client key');
 assert(/^[A-Za-z0-9+/]{86}==$/.test(manifest.signature),'Invalid update signature encoding');const signature=Buffer.from(manifest.signature,'base64');assert(signature.length===64&&signature.toString('base64')===manifest.signature,'Invalid update signature encoding');
 const key=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:rawKey.toString('base64url')},format:'jwk'}),payload=Buffer.from(['MAVISO-UPDATE',...updateManifestFields.slice(0,-1).map(name=>manifest[name]),''].join('\n'));
 assert(verify(null,payload,key,signature),'Update signature is not trusted by the client key');
}
export function verifyLocalFrozenCandidateEvidence(input,options={}){
 const p=input?.packet,candidate=p?.candidate,run=p?.run,files=input?.evidence;
 assert(p?.schemaVersion===1&&p.mode==='local-frozen-candidate','Not a local frozen-candidate packet');
 assert(candidate&&/^v\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(candidate.tag)&&/^[a-f0-9]{40}$/.test(candidate.sourceCommit)&&/^[a-f0-9]{40}$/.test(candidate.sourceTree)&&sha256.test(candidate.sourceSnapshotSHA256)&&sha256.test(candidate.appSHA256)&&sha256.test(candidate.archiveSHA256)&&candidate.appPath===localAppPath,'Invalid frozen candidate identity');
 assert(candidate.appSHA256!==candidate.archiveSHA256,'App and ZIP identities must be distinct');
 assert(run&&localRunID.test(run.id)&&run.id!=='00000000-0000-0000-4000-8000-000000000000'&&run.status==='completed'&&run.conclusion==='success','Missing, fake, or incomplete local run ID');
 const start=Date.parse(run.startedAt),finish=Date.parse(run.finishedAt);assert(Number.isFinite(start)&&Number.isFinite(finish)&&start<finish,'Local run timestamps are invalid');localEnvironment(p.environment,candidate,run);
 verifySourceSnapshotEvidence(p.sourceSnapshot,candidate,options);
 assert(files&&typeof files==='object'&&!Array.isArray(files),'Local evidence bytes missing');
 const inventory=p.evidenceFiles;assert(inventory&&typeof inventory==='object'&&!Array.isArray(inventory)&&input.evidenceSHA256&&typeof input.evidenceSHA256==='object'&&!Array.isArray(input.evidenceSHA256)&&Object.keys(inventory).length===Object.keys(files).length,'Local evidence inventory does not cover the supplied bytes');
 for(const [path,bytes] of Object.entries(files)){assert(Buffer.isBuffer(bytes)&&sha256.test(inventory[path])&&input.evidenceSHA256?.[path]===inventory[path]&&createHash('sha256').update(bytes).digest('hex')===inventory[path],'Local evidence inventory digest mismatch: '+path);}
 const zeroByteReceipts=verifyZeroByteReceiptBytes(p,files,input.evidenceSHA256);
 for(const [path,bytes] of Object.entries(files))assert(bytes.length>0||zeroByteReceipts?.paths.includes(path),'Unreceipted empty local evidence file: '+path);
 assert(Object.hasOwn(files,'run.json'),'Local run receipt missing');const runReceipt=JSON.parse(files['run.json'].toString('utf8'));assert(JSON.stringify(runReceipt)===JSON.stringify(run)&&JSON.stringify(JSON.parse(files['run.json'].toString('utf8')).environment)===JSON.stringify(p.environment),'Local run receipt differs from the packet');
 const records={node:localRecord(p.tests?.node,'Node tests',candidate,run,files),swift:localRecord(p.tests?.swift,'Swift tests',candidate,run,files),reader:localRecord(p.reader,'Reader outputs',candidate,run,files)};
 assert(p.scenarios&&typeof p.scenarios==='object'&&!Array.isArray(p.scenarios)&&Object.keys(p.scenarios).length===Object.keys(localRequirements).length,'Local scenario checklist is incomplete');
 for(const requirement of Object.keys(localRequirements))records[requirement]=localRecord(p.scenarios[requirement],'Scenario '+requirement,candidate,run,files);
 const node=records.node.result,nodeLog=records.node.log;assert(node.command==='npm test'&&['tests','passed','failed','cancelled','skipped','todo'].every(key=>Number.isSafeInteger(node[key])&&node[key]>=0)&&node.tests>0&&node.tests===node.passed+node.failed+node.cancelled+node.skipped+node.todo&&node.failed===0&&node.cancelled===0,'Node test counts are incomplete or failed');
 for(const key of ['tests','pass','fail','cancelled','skipped','todo']){const match=new RegExp('^ℹ '+key+' (\\d+)$','m').exec(nodeLog);assert(match&&Number(match[1])===node[key==='pass'?'passed':key==='fail'?'failed':key],'Node log summary differs from results: '+key);}
 const swift=records.swift.result;assert(swift.command==='swift test --package-path apps/macos --configuration release'&&Number.isSafeInteger(swift.tests)&&swift.tests>0&&swift.failures===0,'Swift test counts are incomplete or failed');assert(new RegExp('^\\s*Executed '+swift.tests+' tests, with 0 failures \\(','m').test(records.swift.log)||new RegExp('^[✔✖] Test run with '+swift.tests+' tests in \\d+ suites passed after','m').test(records.swift.log),'Swift log summary differs from results');
 for(const [requirement,ids] of Object.entries(localRequirements)){
  const record=records[requirement];assert(p.scenarios[requirement].requirement===requirement&&JSON.stringify(record.result.scenarioIds)===JSON.stringify(ids),requirement+' scenario checklist is incomplete or reordered');
  assert(Array.isArray(record.result.checks)&&record.result.checks.length===ids.length&&record.result.checks.every((check,index)=>check&&check.name===ids[index]&&check.passed===true),requirement+' scenario checks failed');
  const lines=new Set(record.log.split(/\r?\n/));for(const id of ids)assert(lines.has('PASS '+id),requirement+' log does not evidence '+id);
 }
 const summary=localRecord(p.native,'Native acceptance',candidate,run,files).result,nativeResults={};
 assert(summary.command==='scripts/native-final-gates.sh'&&summary.status==='passed'&&summary.sourceCommit===candidate.sourceCommit&&Array.isArray(summary.gates)&&summary.gates.length===nativeGateNames.length,'Native gate summary is incomplete or stale');
 assert(new Set(summary.gates.map(gate=>gate?.name)).size===nativeGateNames.length&&nativeGateNames.every(name=>summary.gates.some(gate=>gate?.name===name)),'Native gate summary is incomplete or duplicate');
 for(const name of nativeGateNames){
  const entry=summary.gates.find(gate=>gate?.name===name);assert(entry&&typeof entry==='object'&&!Array.isArray(entry),'Unsafe or missing native gate '+name);
  const expectedStatus=assertNativeGateStatus(name,entry.status,'Native gate '+name),expectedRelative='gates/'+name+'/'+(name==='shipped-lifecycle'?'shipped-lifecycle-results.json':'results.json');
  assert(localRelativePath(entry.result,'Native gate '+name)&&entry.result===expectedRelative,'Unsafe or missing native gate '+name);
  const rawPath='raw/native-final-gates/'+entry.result;assert(Object.hasOwn(files,rawPath)&&Buffer.isBuffer(files[rawPath]),'Native raw gate result missing for '+name);
  assert(sha256.test(entry.sha256)&&createHash('sha256').update(files[rawPath]).digest('hex')===entry.sha256,'Native gate summary hash mismatch for '+name);
  const raw=JSON.parse(files[rawPath].toString('utf8'));assert(raw.status===expectedStatus,'Native raw gate status differs from summary for '+name);passedChecks(raw,'Native raw gate '+name);
  const path=join('artifacts/native-final-gates',entry.result);assert(Object.hasOwn(files,path),'Native normalized gate result missing for '+name);const result=JSON.parse(files[path].toString('utf8'));localBinding(result,candidate,run,'Native gate '+name);
  assert(result.status===expectedStatus&&entry.status===expectedStatus,'Native gate evidence mismatch for '+name);passedChecks(result,'Native gate '+name);
  assert(Number.isInteger(entry.checks)&&entry.checks===raw.checks.length&&entry.checks===result.checks.length&&Number.isInteger(entry.passed)&&entry.passed===raw.checks.length&&entry.screenshots===(raw.screenshots?.length??0)&&entry.screenshots===(result.screenshots?.length??0),'Native gate evidence counts mismatch for '+name);nativeResults[name]=result;
  const log='artifacts/native-final-gates/logs/'+name+'.log';assert(files[log]?.length>0,'Native gate log missing for '+name);localScreenshots(files,dirname(path),result.screenshots??[],'Native gate '+name);
 }
 const harness=p.native.harness;assert(localRelativePath(harness?.path,'Native harness')&&Object.hasOwn(files,harness.path)&&sha256.test(harness.sha256)&&createHash('sha256').update(files[harness.path]).digest('hex')===harness.sha256,'Native acceptance harness digest mismatch');
 const nativeEvidence='artifacts/native-integration',results=JSON.parse(files[nativeEvidence+'/results.json'].toString('utf8'));localScreenshots(files,nativeEvidence,results.screenshots,'Native acceptance',5);
 const invalidKey=JSON.parse(files[nativeEvidence+'/integration-gates/invalid-key/invalid-credential-results.json'].toString('utf8')),generationRace=JSON.parse(files[nativeEvidence+'/integration-gates/generation-race/generation-race-results.json'].toString('utf8'));
 for(const [label,result] of [['Formal Qwen acceptance',results],['Invalid-key acceptance',invalidKey],['Generation-race acceptance',generationRace]])localBinding(result,candidate,run,label);
 verifyModelLedgerEvidence({results,invalidKey,generationRace});localScreenshots(files,nativeEvidence+'/integration-gates/invalid-key',invalidKey.screenshots??[],'Invalid-key acceptance');localScreenshots(files,nativeEvidence+'/integration-gates/generation-race',generationRace.screenshots??[],'Generation-race acceptance');
 for(const path of ['secret-literal-scan.txt','keychain-cleanup.txt','keychain-recovery.txt'])assert(files[nativeEvidence+'/'+path]?.length>0,'Native evidence missing '+path);
 assert(files[nativeEvidence+'/secret-literal-scan.txt'].toString('utf8').trim()==='passed'&&files[nativeEvidence+'/keychain-cleanup.txt'].toString('utf8').trim()==='true'&&recoveryStates.has(files[nativeEvidence+'/keychain-recovery.txt'].toString('utf8').trim()),'Native credential scan or cleanup failed');
 for(const name of ['invalid-key','generation-race'])assert(recoveryStates.has(files[nativeEvidence+'/integration-gates/'+name+'/keychain-recovery.txt'].toString('utf8').trim()),name+' Keychain absence unverified');
 const lifecycle=nativeResults['shipped-lifecycle'],requiredLifecycle=['launch 1 executes the actual shipped bundle','shipped process terminated by SIGKILL, not a same-process rebuild','launch 2 executes the actual shipped bundle','cold relaunch uses a distinct shipped process','recovery does not restore stale write authority','cancelling overwrite preserves the owned sentinel byte-for-byte','confirmed TXT preserves readable markers after explicit semantic-loss approval','successful save retires the owned recovery checkpoint','owned shipped descendants cleaned'];
 const lifecycleNames=new Set(lifecycle.checks.map(check=>check.name));for(const name of requiredLifecycle)assert(lifecycleNames.has(name),'Shipped lifecycle is missing '+name);assert(typeof lifecycle.shippedExecutable==='string'&&lifecycle.shippedExecutable.endsWith('/'+localAppPath)&&lifecycle.shippedAppSHA256===candidate.appSHA256,'Shipped lifecycle did not exercise the final App executable');
 const reader=records.reader.result;assert(reader.command==='maviso reader-output validation'&&Array.isArray(reader.outputs)&&reader.outputs.length===4,'Reader output checklist is incomplete');
 const formats=new Set(),readers={PPTX:'Microsoft PowerPoint',DOCX:'Microsoft Word',PDF:'Preview',HTML:'Safari'};
 for(const output of reader.outputs){
  assert(readers[output.format]&&!formats.has(output.format)&&output.application===readers[output.format]&&typeof output.version==='string'&&output.version.trim()&&!/mock|fake|fixture/i.test(output.version)&&output.opened===true&&sha256.test(output.sha256)&&localRelativePath(output.path,'Reader output')&&Object.hasOwn(files,output.path),'Reader output is incomplete or mocked: '+output.format);formats.add(output.format);
  assert(createHash('sha256').update(files[output.path]).digest('hex')===output.sha256,'Reader output digest mismatch: '+output.format);validateReaderOutput(output.format,files[output.path],'Reader '+output.format);const screenshot=localRelativePath(output.screenshot,'Reader screenshot');localScreenshots(files,dirname(screenshot),[basename(screenshot)],'Reader '+output.format,1);
 }
 assert(formats.size===4,'Reader outputs must cover PPTX, DOCX, PDF and HTML');
 const update=JSON.parse(files['dist/Maviso-update.json'].toString('utf8'));verifyLocalUpdateManifest(update,candidate,input.archiveProduct,options);
 assert(input.actualAppSHA256===candidate.appSHA256&&createHash('sha256').update(files[localAppPath]).digest('hex')===candidate.appSHA256,'Final App SHA-256 mismatch');
 assert(input.actualArchiveSHA256===candidate.archiveSHA256,'Final ZIP SHA-256 mismatch');
 const verified={status:'verified',mode:'local-frozen-candidate',tag:candidate.tag,sourceCommit:candidate.sourceCommit,sourceTree:candidate.sourceTree,sourceSnapshotSHA256:candidate.sourceSnapshotSHA256,localRunId:run.id,appSHA256:candidate.appSHA256,archiveSHA256:candidate.archiveSHA256,scenarioCount:Object.values(localRequirements).reduce((count,ids)=>count+ids.length,0),evidenceSHA256:Object.fromEntries(Object.entries(input.evidenceSHA256??{}))};if(zeroByteReceipts)verified.zeroByteReceipts=zeroByteReceipts;return verified;
}
function inspectLocalArchive(fd){
 const python=`import hashlib,json,os,plistlib,stat,sys,zipfile
with os.fdopen(3,'rb') as archive,zipfile.ZipFile(archive) as app_zip:
 entries=app_zip.infolist()
 if len(entries)>60000:raise SystemExit(65)
 def one(name,limit):
  matches=[entry for entry in entries if entry.filename==name]
  if len(matches)!=1:raise SystemExit(65)
  entry=matches[0]
  if not stat.S_ISREG(entry.external_attr>>16) or not 0<entry.file_size<=limit or entry.flag_bits&1 or entry.compress_type not in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED):raise SystemExit(65)
  with app_zip.open(entry) as raw:data=raw.read(limit+1)
  if len(data)!=entry.file_size:raise SystemExit(65)
  return data
 info=plistlib.loads(one('Maviso.app/Contents/Info.plist',1048576))
 executable=one('Maviso.app/Contents/MacOS/Maviso',134217728)
 print(json.dumps({'bundleIdentifier':info.get('CFBundleIdentifier'),'executable':info.get('CFBundleExecutable'),'version':info.get('CFBundleShortVersionString'),'build':info.get('CFBundleVersion'),'packageType':info.get('CFBundlePackageType'),'proofOnly':info.get('MavisoProofOnly'),'appSHA256':hashlib.sha256(executable).hexdigest()}))
`;
 const result=spawnSync('/usr/bin/python3',['-I','-c',python],{stdio:['ignore','pipe','pipe',fd],encoding:'utf8',timeout:30000,maxBuffer:16384});assert(!result.error&&result.status===0,'Final ZIP lacks bounded regular product metadata/executable');return JSON.parse(result.stdout);
}
async function hashLocalArchive(root,relativePath,digests){
 const {path,handle,before}=await openEvidence(root,relativePath,'Final local ZIP',2000000000),hash=createHash('sha256');let product;
 try{for await(const chunk of handle.createReadStream({autoClose:false}))hash.update(chunk);product=inspectLocalArchive(handle.fd);await unchanged(path,before,'Final local ZIP');}
 finally{await handle.close();}
 const sha256=hash.digest('hex');digests[relativePath]=sha256;return{sha256,product};
}
export async function verifyLocalFrozenCandidate(packetPath,directory,options={}){
 const root=resolve(directory),stat=await lstat(root);assert(stat.isDirectory()&&!stat.isSymbolicLink(),'Local evidence root is not a plain directory');
 const packet=await readLocalPacket(resolve(packetPath));
 assert(packet?.schemaVersion===1&&packet.mode==='local-frozen-candidate'&&packet.evidenceFiles&&typeof packet.evidenceFiles==='object'&&!Array.isArray(packet.evidenceFiles)&&Object.keys(packet.evidenceFiles).length>=30&&Object.keys(packet.evidenceFiles).length<=4096,'Local evidence inventory missing');
 const digests={},evidence={},zeroPaths=zeroByteReceiptPaths(packet);let evidenceBytes=0;
 for(const [path,expected] of Object.entries(packet.evidenceFiles)){assert(sha256.test(expected),'Invalid local evidence digest');const bytes=zeroPaths.has(path)?await readZeroByteEvidence(root,path,'Local zeroByteReceipt '+path,digests):await readEvidence(root,path,'Local evidence '+path,digests,134217728);evidenceBytes+=bytes.length;assert(evidenceBytes<=1073741824,'Local evidence inventory is too large');assert(digests[path]===expected,'Local evidence SHA-256 mismatch: '+path);evidence[path]=bytes;}
 const archive=await hashLocalArchive(root,'dist/'+localArchiveName,digests);
 assert(Object.hasOwn(evidence,localAppPath),'Final App is absent from the evidence inventory');
 return verifyLocalFrozenCandidateEvidence({packet,evidence,evidenceSHA256:digests,actualAppSHA256:createHash('sha256').update(evidence[localAppPath]).digest('hex'),actualArchiveSHA256:archive.sha256,archiveProduct:archive.product},{repository:resolve(import.meta.dirname,'..'),...options});
}
async function readLocalPacket(path){
 const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const before=await handle.stat({bigint:true});assert(before.isFile()&&before.size>0n&&before.size<=4194304n,'Local candidate packet is not a bounded regular file');const chunks=[];let size=0;for await(const chunk of handle.createReadStream({autoClose:false})){size+=chunk.length;assert(size<=4194304,'Local candidate packet grew beyond its bound');chunks.push(chunk);}await unchanged(path,before,'Local candidate packet');return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 finally{await handle.close();}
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
  const expected=assertNativeGateStatus(name,entry?.status,'Native gate '+name);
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
 if(process.argv[2]==='--generation-race'&&process.argv.length===3){
  try{
   const chunks=[];let bytes=0;for await(const chunk of process.stdin){bytes+=chunk.length;assert(bytes<=16777216,'Generation-race input is too large');chunks.push(chunk);}
   console.log(JSON.stringify(verifyGenerationRaceEvidence(JSON.parse(Buffer.concat(chunks).toString('utf8')))));
  }catch(error){console.error('Generation-race verification failed:',error.message);process.exitCode=1;}
 }else if(process.argv[2]==='--model-ledgers'&&process.argv.length===3){
  try{
   const chunks=[];let bytes=0;for await(const chunk of process.stdin){bytes+=chunk.length;assert(bytes<=134217728,'Model ledger input is too large');chunks.push(chunk);}
   const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   console.log(JSON.stringify(verifyModelLedgerEvidence(input)));
  }catch(error){console.error('Model ledger verification failed:',error.message);process.exitCode=1;}
 }else if(process.argv[2]==='--local-frozen-candidate'&&process.argv.length===5){
  try{console.log(JSON.stringify(await verifyLocalFrozenCandidate(process.argv[3],process.argv[4])));}
  catch(error){console.error('Local frozen-candidate verification failed:',error.message);process.exitCode=1;}
 }else try{
  assert(process.argv.length===5,'Usage: release-verify.mjs [--generation-race | --model-ledgers | --local-frozen-candidate candidate.json evidence-directory | manifest.json run.json downloaded-artifact-directory]');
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
