import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorkerService} from '../../workers/tasks/src/service.ts';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';
import {CONTENT_OVERFLOW_DIAGNOSIS_FILE,MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES,serializeContentOverflowDiagnosis,writeContentOverflowDiagnosisFile} from '../../workers/tasks/src/content-overflow-diagnosis-sink.ts';
import {samplePlan,sampleRequest} from '../fixtures/generation/sample.ts';
import type {GenerationPlan,GenerationRequest} from '../../packages/contracts/src/index.ts';

const tools={sofficePath:'unused-soffice',ffmpegPath:'unused-ffmpeg',ffprobePath:'unused-ffprobe'};
const FORBIDDEN_KEYS=/^(?:messages?|headers?|authorization|api[-_]?key|credential|credentials|connection|connectionId|baseURL|baseUrl|secret|prompt|providerBody|documentRoot)$/i;
function overflowFixture():{request:GenerationRequest;plan:GenerationPlan}{
 const request=sampleRequest(),plan=samplePlan(),text='国'.repeat(2000);
 request.id='content-overflow-fixture';request.connectionId='synthetic-formal-connection';request.snapshot.sections[0].blocks[0].html='<p>'+text+'</p>';
 return{request,plan};
}
function fakeFetch(plan:unknown){let calls=0;const fetchImpl=async()=>{calls++;return new Response(JSON.stringify({model:'offline-overflow',choices:[{message:{content:JSON.stringify(plan)},finish_reason:'stop'}]}),{status:200,headers:{'content-type':'application/json'}});};return{fetchImpl,calls:()=>calls};}
function connection(){return{id:'synthetic-formal-connection',name:'Synthetic formal',provider:'openai-compatible',protocol:'openai',baseURL:'https://acceptance.example/v1',model:'offline-overflow',credentialOrigin:'https://acceptance.example',timeoutMs:5000,maxOutputTokens:4096};}
async function temporary(t:any){const root=await mkdtemp(join(tmpdir(),'maviso-content-overflow-worker-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;}
async function startAndWait(service:WorkerService,doc:any,request:GenerationRequest,plan?:GenerationPlan,withCredential=false){
 const started=await service.handle('tasks.start',{kind:'generate',documentRef:doc.documentRef,input:{...request,...(plan?{plan}:{})},...(withCredential?{connection:connection(),credential:'SYNTHETIC_SECRET_SENTINEL'}:{})}) as any;
 try{await service.jobs.wait(started.jobId);}catch{}return service.jobs.get(started.jobId);
}
function collectForbidden(value:unknown,path='',found:string[]=[]):string[]{
 if(Array.isArray(value)){value.forEach((entry,index)=>collectForbidden(entry,path+'['+index+']',found));return found;}
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){if(FORBIDDEN_KEYS.test(key))found.push(path+key);collectForbidden(child,path+key+'.',found);}
 return found;
}
function assertWellFormed(value:unknown):void{
 if(typeof value==='string'){for(let index=0;index<value.length;index++){const code=value.charCodeAt(index);if(code>=0xD800&&code<=0xDBFF){assert.ok(index+1<value.length&&value.charCodeAt(index+1)>=0xDC00&&value.charCodeAt(index+1)<=0xDFFF);index++;}else assert.ok(code<0xDC00||code>0xDFFF);}return;}
 if(Array.isArray(value)){value.forEach(assertWellFormed);return;}
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){assertWellFormed(key);assertWellFormed(child);}
}
function baseDiagnosis():any{return{schema:'maviso.formal.content-overflow.v1',capturedAt:'2026-12-03T00:00:00.000Z',code:'content_overflow',requestId:'overflow-sink',inputVersion:17,format:'pptx',targetPages:1,pageCount:1,collection:{mode:'original-throw-plus-pure-projected-replay',algorithm:'layoutPage.units.v1',unit:'inch',projectedReplay:true},guard:{version:'content-overflow.strict-guard.v1',comparison:'endY > maxContentY',maxContentY:6.65},firstFailure:{pageId:'page',pageIndex:0,itemIndex:0,kind:'text',projected:false,y:1.4125,measuredHeight:7,availableBefore:5.2375,endY:8.4125,overflowBy:1.7625,text:{codePoints:4,utf16CodeUnits:4,units:4.2,lines:20,window:'abc😀',windowStart:0,windowTruncated:false}},pages:[],totalOverflowItems:1,overflowItemsTruncated:false,unevaluatedTail:{itemsAfterFirstFailureNotActuallyLaidOut:0,pagesAfterFirstFailureNotActuallyLaidOut:0,firstUncheckedPageIndex:null},truncated:false,limits:{maxFileBytes:MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES},limitations:[]};}

test('formal fake-200 overflow writes one bounded private diagnosis and never retries',async t=>{
 const root=await temporary(t),home=join(root,'WorkerHome');await mkdir(home,{mode:0o700});const {request,plan}=overflowFixture(),fake=fakeFetch(plan),previousFetch=globalThis.fetch,previousHome=process.env.HOME;globalThis.fetch=fake.fetchImpl as typeof fetch;process.env.HOME=home;
 const service=new WorkerService();try{
  await service.handle('initialize',{dataRoot:join(root,'data'),tools,acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}});
  const doc=await service.handle('document.new',{}) as any;request.snapshot.id=doc.snapshot.id;
  const job=await startAndWait(service,doc,request,undefined,true),file=join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE);
  assert.equal(fake.calls(),1);assert.equal(job.status,'failed');assert.equal(job.error!.code,'content_overflow');assert.equal(job.error!.retryable,false);assert.equal(job.result,undefined);
  assert.equal(job.error!.message,safeJobError(Object.assign(new Error('raw'),{code:'content_overflow'})).message);
  const info=await stat(file);assert.equal(info.mode&0o777,0o600);assert.ok(info.size>0&&info.size<=MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);
  const raw=await readFile(file,'utf8'),diagnosis=JSON.parse(raw);assert.equal(diagnosis.firstFailure.pageId,'page-a');assert.equal(diagnosis.firstFailure.itemIndex,0);assert.equal(diagnosis.firstFailure.kind,'text');assert.equal(diagnosis.firstFailure.projected,false);
  assert.ok(diagnosis.firstFailure.overflowBy>0);assert.equal(diagnosis.guard.maxContentY,6.65);assert.equal(diagnosis.collection.algorithm,'layoutPage.units.v1');
  assert.ok(!raw.includes('SYNTHETIC_SECRET_SENTINEL')&&!raw.includes('synthetic-formal-connection')&&!raw.includes('Bearer ')&&!raw.includes('acceptance.example'));
  assert.deepEqual(collectForbidden(diagnosis),[]);assertWellFormed(diagnosis);
 }finally{await service.shutdown();globalThis.fetch=previousFetch;process.env.HOME=previousHome;}
});

test('non-formal and non-overflow failures never install a diagnostic write capability',async t=>{
 for(const scope of [undefined,'generation-race-v1','invalid-key-v1']){
  const root=await temporary(t),home=join(root,'WorkerHome');await mkdir(home,{mode:0o700});const {request,plan}=overflowFixture(),previousHome=process.env.HOME;process.env.HOME=home;const service=new WorkerService();
  try{await service.handle('initialize',{dataRoot:join(root,'data'),tools,...(scope?{acceptancePolicy:{maximumModelRequests:scope==='invalid-key-v1'?1:6,allowedModelOrigin:'https://maas.qianwenaiapi.com',allowedModelPathPrefix:'/compatible-mode/v1',scope}}:{})});const doc=await service.handle('document.new',{}) as any;request.snapshot.id=doc.snapshot.id;
   const job=await startAndWait(service,doc,request,plan);assert.equal(job.error!.code,'content_overflow');await assert.rejects(stat(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE)),{code:'ENOENT'});
  }finally{await service.shutdown();process.env.HOME=previousHome;}
 }
 const root=await temporary(t),home=join(root,'WorkerHome');await mkdir(home,{mode:0o700});const {request,plan}=overflowFixture();plan.pages.pop();const previousHome=process.env.HOME;process.env.HOME=home;const service=new WorkerService();
 try{await service.handle('initialize',{dataRoot:join(root,'data'),tools,acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}});const doc=await service.handle('document.new',{}) as any;request.snapshot.id=doc.snapshot.id;const job=await startAndWait(service,doc,request,plan);assert.equal(job.error!.code,'invalid_plan');await assert.rejects(stat(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE)),{code:'ENOENT'});}finally{await service.shutdown();process.env.HOME=previousHome;}
});

test('failed initialization retries commit only the successful formal scope',async()=>{
 for(const finalScope of ['none','formal'] as const){
  const root=await mkdtemp(join(tmpdir(),'maviso-overflow-scope-retry-')),home=join(root,'WorkerHome'),blocked=join(root,'blocked');await mkdir(home);await writeFile(blocked,'x');const previousHome=process.env.HOME;process.env.HOME=home;const service=new WorkerService();
  try{
   await assert.rejects(service.handle('initialize',{dataRoot:blocked,tools,acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:finalScope==='formal'?'generation-race-v1':'formal-keychain-ui-v1'}}));
   await service.handle('initialize',{dataRoot:join(root,'data'),tools,...(finalScope==='formal'?{acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}}:{})});
   const {request,plan}=overflowFixture(),doc=await service.handle('document.new',{}) as any;request.snapshot.id=doc.snapshot.id;const job=await startAndWait(service,doc,request,plan);assert.equal(job.error!.code,'content_overflow');
   if(finalScope==='formal')assert.equal(JSON.parse(await readFile(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE),'utf8')).code,'content_overflow');else await assert.rejects(stat(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE)),{code:'ENOENT'});
  }finally{await service.shutdown();process.env.HOME=previousHome;await rm(root,{recursive:true,force:true});}
 }
});

test('missing HOME and unsafe existing targets preserve the original job error and target',async t=>{
 for(const kind of ['missing','directory','symlink'] as const){
  const root=await temporary(t),home=kind==='missing'?join(root,'missing'):join(root,'WorkerHome');if(kind!=='missing')await mkdir(home);const {request,plan}=overflowFixture(),previousHome=process.env.HOME;process.env.HOME=home;
  const target=join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE),outside=join(root,'outside');if(kind==='directory')await mkdir(target);if(kind==='symlink'){await writeFile(outside,'keep');await symlink(outside,target);}
  const service=new WorkerService();try{await service.handle('initialize',{dataRoot:join(root,'data'),tools,acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}});const doc=await service.handle('document.new',{}) as any;request.snapshot.id=doc.snapshot.id;const job=await startAndWait(service,doc,request,plan);assert.equal(job.error!.code,'content_overflow');assert.equal(job.error!.message,safeJobError(Object.assign(new Error('x'),{code:'content_overflow'})).message);
   if(kind==='directory')assert.equal((await stat(target)).isDirectory(),true);if(kind==='symlink')assert.equal(await readFile(outside,'utf8'),'keep');
  }finally{await service.shutdown();process.env.HOME=previousHome;}
 }
});

test('oversized Unicode diagnosis degrades to bounded valid JSON with accurate truncation markers',async t=>{
 const root=await temporary(t),home=join(root,'WorkerHome');await mkdir(home);const huge=baseDiagnosis();huge.firstFailure.text.window='a'.repeat(233)+'👨‍👩‍👧‍👦'+'国'.repeat(400000);huge.discardedPadding='x'.repeat(MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);
 const serialized=serializeContentOverflowDiagnosis(huge);assert.equal(serialized.truncated,true);assert.ok(Buffer.byteLength(serialized.json,'utf8')<=MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);
 assert.equal(writeContentOverflowDiagnosisFile(home,huge),true);const bytes=await readFile(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE));assert.ok(bytes.length<=MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);assert.equal((await stat(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE))).mode&0o777,0o600);
 const parsed=JSON.parse(bytes.toString('utf8'));assert.equal(parsed.truncated,true);assert.equal(parsed.truncation.reason,'maximum-file-bytes');assert.equal(parsed.firstFailure.pageId,'page');assert.equal(parsed.firstFailure.overflowBy,1.7625);assert.equal(parsed.firstFailure.text.windowTruncated,true);assert.ok(parsed.firstFailure.text.window.includes('😀')||parsed.firstFailure.text.window.includes('👨'));assertWellFormed(parsed);
 assert.equal(writeContentOverflowDiagnosisFile(home,baseDiagnosis()),false,'the first diagnosis must not be overwritten');
});

test('exact UTF-8 boundary and isolated surrogates retain honest truncation state',()=>{
 const exact=baseDiagnosis();exact.requestId='x';exact.requestId+='x'.repeat(MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES-Buffer.byteLength(JSON.stringify(exact,null,2),'utf8'));
 assert.equal(Buffer.byteLength(JSON.stringify(exact,null,2),'utf8'),MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);
 const ordinary=serializeContentOverflowDiagnosis(exact);assert.equal(ordinary.truncated,false);assert.equal(Buffer.byteLength(ordinary.json,'utf8'),MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);
 const over=serializeContentOverflowDiagnosis({...exact,requestId:exact.requestId+'x'}),parsed=JSON.parse(over.json);assert.equal(over.truncated,true);assert.ok(Buffer.byteLength(over.json,'utf8')<=MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES);assert.equal(parsed.firstFailure.text.windowTruncated,false,'a complete short window must not gain a false truncation marker');
 const isolated=baseDiagnosis();isolated.firstFailure.text.window='left\uD800right\uDC00😀';const safe=serializeContentOverflowDiagnosis(isolated);assert.equal(safe.truncated,false);const safeParsed=JSON.parse(safe.json);assert.equal(safeParsed.firstFailure.text.window,'left\uFFFDright\uFFFD😀');assert.equal(safeParsed.firstFailure.text.windowTruncated,false);assertWellFormed(safeParsed);
});

test('sink rejects a symlinked HOME and malformed schema without touching outside files',async t=>{
 const root=await temporary(t),home=join(root,'WorkerHome'),alias=join(root,'home-alias');await mkdir(home);await symlink(home,alias,'dir');
 assert.equal(writeContentOverflowDiagnosisFile(alias,baseDiagnosis()),false);assert.equal(writeContentOverflowDiagnosisFile(home,{...baseDiagnosis(),code:'invalid_plan'}),false);assert.deepEqual(await readFile(join(home,CONTENT_OVERFLOW_DIAGNOSIS_FILE),'utf8').catch((error:any)=>error.code),'ENOENT');
});
