import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorkerService} from '../../workers/tasks/src/service.ts';
import {PLAN_DIAGNOSIS_FILE,MAX_PLAN_DIAGNOSIS_BYTES,serializePlanDiagnosis,writePlanDiagnosisFile} from '../../workers/tasks/src/plan-diagnosis-sink.ts';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';
import {formalEvidenceRequest,formalEvidencePlan,formalPlanWithBody,FORMAL_ENTITY_WEB_TITLE} from '../fixtures/generation/formal-evidence.ts';

const tools={sofficePath:'unused-soffice',ffmpegPath:'unused-ffmpeg',ffprobePath:'unused-ffprobe'};
const FORBIDDEN_KEYS=/^(?:messages?|headers?|authorization|api[-_]?key|credential|credentials|connection|connectionId|baseURL|baseUrl|secret)$/i;

function fakeFetch(plan:unknown){
 let calls=0;
 const fetchImpl=async()=>{calls++;return new Response(JSON.stringify({model:'synthetic-plan',choices:[{message:{content:JSON.stringify(plan)},finish_reason:'stop'}]}),{status:200,headers:{'content-type':'application/json'}});};
 return {fetchImpl,calls:()=>calls};
}

function connection(){return {id:'synthetic-formal-connection',name:'Synthetic formal',provider:'openai-compatible',protocol:'openai',baseURL:'https://acceptance.example/v1',model:'synthetic-plan',credentialOrigin:'https://acceptance.example',timeoutMs:5000,maxOutputTokens:4096};}

async function withWorker(t:any,options:{formal:boolean;home?:string;plan:unknown},run:(service:WorkerService,doc:any,request:any)=>Promise<void>){
 const root=await mkdtempRoot(),previousFetch=globalThis.fetch,previousHome=process.env.HOME,fake=fakeFetch(options.plan);
 globalThis.fetch=fake.fetchImpl as typeof fetch;
 if(options.home!==undefined)process.env.HOME=options.home;
 const service=new WorkerService();
 try{
  const policy=options.formal?{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}:undefined;
  await service.handle('initialize',{dataRoot:join(root,'data'),tools,...(policy?{acceptancePolicy:policy}:{})});
  const doc=await service.handle('document.new',{}) as any;
  const request=formalEvidenceRequest();request.snapshot.id=doc.snapshot.id;request.connectionId=connection().id;
  await run(service,doc,request);
  assert.equal(fake.calls(),1,'one 200 response must produce exactly one model request; diagnosis never retries');
 }finally{
  await service.shutdown();globalThis.fetch=previousFetch;process.env.HOME=previousHome;await rm(root,{recursive:true,force:true});
 }
}
async function mkdtempRoot(){const {mkdtemp}=await import('node:fs/promises');return mkdtemp(join(tmpdir(),'maviso-plan-diagnosis-'));}

async function generateJob(service:WorkerService,doc:any,request:any,activeConnection=connection()){
 const started=await service.handle('tasks.start',{kind:'generate',documentRef:doc.documentRef,input:{...request},connection:activeConnection,credential:'SYNTHETIC_SECRET_SENTINEL'}) as any;
 try{await service.jobs.wait(started.jobId);}catch{}
 return service.jobs.get(started.jobId);
}

function collectForbiddenKeys(value:unknown,path:string,found:string[]):void{
 if(Array.isArray(value)){value.forEach((entry,index)=>collectForbiddenKeys(entry,path+'['+index+']',found));return;}
 if(!value||typeof value!=='object')return;
 for(const [key,child] of Object.entries(value as Record<string,unknown>)){if(FORBIDDEN_KEYS.test(key))found.push(path?path+'.'+key:key);collectForbiddenKeys(child,path?path+'.'+key:key,found);}
}

function assertWellFormedStrings(value:unknown):void{
 if(typeof value==='string'){
  for(let index=0;index<value.length;index++){
   const code=value.charCodeAt(index);
   if(code>=0xD800&&code<=0xDBFF){assert.ok(index+1<value.length&&value.charCodeAt(index+1)>=0xDC00&&value.charCodeAt(index+1)<=0xDFFF,'high surrogate must have its pair');index++;}
   else assert.ok(code<0xDC00||code>0xDFFF,'low surrogate must follow its pair');
  }
  return;
 }
 if(Array.isArray(value)){value.forEach(assertWellFormedStrings);return;}
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){assertWellFormedStrings(key);assertWellFormedStrings(child);}
}

function diagnosisWithRaw(raw:string){
 return {schema:'maviso.formal.plan-rejection.v1',capturedAt:'2026-12-02T00:00:00.000Z',code:'unsupported_body',requestId:'x',firstFailure:{pageId:'page',pageIndex:0,itemIndex:0,raw,normalized:raw,rawTruncated:false,normalizedTruncated:false},allFailures:[],limitations:[]};
}

async function checkInitializationRetry(attempts:{scope:'formal'|'other'|'none';fail:boolean}[],expectDiagnosis:boolean){
 const root=await mkdtempRoot(),home=join(root,'WorkerHome'),blocked=join(root,'not-a-directory');await mkdir(home,{recursive:true,mode:0o700});await writeFile(blocked,'blocking file');
 const previousFetch=globalThis.fetch,previousHome=process.env.HOME,fake=fakeFetch(formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE));globalThis.fetch=fake.fetchImpl as typeof fetch;process.env.HOME=home;
 const service=new WorkerService();
 try{
  for(const attempt of attempts){
   const policy=attempt.scope==='none'?undefined:attempt.scope==='formal'?{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}:{maximumModelRequests:6,allowedModelOrigin:'https://maas.qianwenaiapi.com',allowedModelPathPrefix:'/compatible-mode/v1',scope:'generation-race-v1'};
   const params={dataRoot:attempt.fail?blocked:join(root,'data'),tools,...(policy?{acceptancePolicy:policy}:{})};
   if(attempt.fail)await assert.rejects(service.handle('initialize',params),(error:any)=>{assert.equal(error.code,'EEXIST');return true;});
   else await service.handle('initialize',params);
  }
  const doc=await service.handle('document.new',{}) as any,request=formalEvidenceRequest(),base=connection();request.snapshot.id=doc.snapshot.id;request.connectionId=base.id;
  const activeConnection=attempts.at(-1)!.scope==='other'?{...base,baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',credentialOrigin:'https://maas.qianwenaiapi.com'}:base;
  const job=await generateJob(service,doc,request,activeConnection),path=join(home,PLAN_DIAGNOSIS_FILE);
  assert.equal(job.status,'failed');assert.equal(job.error!.code,'unsupported_body');assert.equal(job.error!.message,'页面正文包含来源之外的改写或新增内容，未生成成品。请重新生成。');assert.equal(job.error!.retryable,true);
  assert.equal(fake.calls(),1,'retry initialization must not change model retry behavior');
  if(expectDiagnosis){const parsed=JSON.parse(await readFile(path,'utf8'));assert.equal(parsed.firstFailure.pageId,'page-decoded');assertWellFormedStrings(parsed);}
  else await assert.rejects(stat(path),{code:'ENOENT'},'a failed formal attempt must not leak its callback or write capability');
 }finally{await service.shutdown();globalThis.fetch=previousFetch;process.env.HOME=previousHome;await rm(root,{recursive:true,force:true});}
}

test('formal scope writes one bounded 0600 diagnosis without credentials or connection fields',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 await withWorker(t,{formal:true,home,plan:formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE)},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'unsupported_body');
  assert.equal(job.error!.message,safeJobError(Object.assign(new Error('x'),{code:'unsupported_body'})).message);
  const path=join(home,PLAN_DIAGNOSIS_FILE),details=await stat(path);
  assert.equal((details.mode&0o777),0o600,'the formal diagnosis must be owner read/write only');
  assert.ok(details.size>0&&details.size<=MAX_PLAN_DIAGNOSIS_BYTES);
  const parsed=JSON.parse(await readFile(path,'utf8'));
  assert.equal(parsed.schema,'maviso.formal.plan-rejection.v1');
  assert.equal(parsed.code,'unsupported_body');
  assert.equal(parsed.firstFailure.pageId,'page-decoded');
  assert.equal(parsed.firstFailure.flags.htmlEntities,true);
  assert.ok(parsed.firstFailure.nearestEvidence.some((entry:any)=>entry.bodyWindow.includes('&amp;')),'the diagnosis must include the concrete entity mismatch');
  const text=await readFile(path,'utf8');
  assert.ok(!text.includes('SYNTHETIC_SECRET_SENTINEL'),'the credential must never reach the diagnosis');
  assert.ok(!text.includes('synthetic-formal-connection'),'connection configuration must never reach the diagnosis');
  assert.ok(!text.includes('Bearer '));
  assert.ok(!text.includes('"messages"')&&!text.includes('"headers"'));
  const forbidden:string[]=[];collectForbiddenKeys(parsed,'',forbidden);
  assert.deepEqual(forbidden,[]);
 });
});

test('non-formal production execution never writes the formal diagnosis file',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 await withWorker(t,{formal:false,home,plan:formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE)},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'unsupported_body');
  await assert.rejects(()=>stat(join(home,PLAN_DIAGNOSIS_FILE)),{code:'ENOENT'});
 });
});

test('ordinary emoji truncation survives the actual worker diagnosis and sink path',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 const body='a'.repeat(599)+'😀'+'tail';
 await withWorker(t,{formal:true,home,plan:formalPlanWithBody(4,body)},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);assert.equal(job.error!.code,'unsupported_body');
  const bytes=await readFile(join(home,PLAN_DIAGNOSIS_FILE));assert.ok(bytes.length<MAX_PLAN_DIAGNOSIS_BYTES);
  const parsed=JSON.parse(bytes.toString('utf8'));assert.notEqual(parsed.truncated,true,'an ordinary diagnosis must not claim root size truncation');
  assert.equal(parsed.firstFailure.raw,body);assert.equal(parsed.allFailures[0].raw,'a'.repeat(599)+'😀…[truncated]');
  assert.equal(parsed.allFailures[0].rawTruncated,true);assertWellFormedStrings(parsed);
 });
});

test('diagnosis write failure leaves the original unsupported_body error, status and request count unchanged',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const missingHome=join(root,'missing-home');
 await withWorker(t,{formal:true,home:missingHome,plan:formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE)},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'unsupported_body');
  assert.equal(job.error!.message,'页面正文包含来源之外的改写或新增内容，未生成成品。请重新生成。');
  assert.equal(job.error!.retryable,true,'explicit user retry remains allowed; the worker must not auto-retry');
  await assert.rejects(()=>stat(join(missingHome,PLAN_DIAGNOSIS_FILE)),{code:'ENOENT'});
 });
});

test('an unsafe diagnosis destination changes neither the error nor the target',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 await mkdir(join(home,PLAN_DIAGNOSIS_FILE));
 await withWorker(t,{formal:true,home,plan:formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE)},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'unsupported_body');
  assert.equal(job.error!.message,'页面正文包含来源之外的改写或新增内容，未生成成品。请重新生成。');
  const target=await stat(join(home,PLAN_DIAGNOSIS_FILE));
  assert.equal(target.isDirectory(),true,'the unsafe target must not be replaced');
 });
});

test('formal edited-plan rejection writes the diagnosis without a model request',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 const previousHome=process.env.HOME;process.env.HOME=home;
 const service=new WorkerService();
 try{
  await service.handle('initialize',{dataRoot:join(root,'data'),tools,acceptancePolicy:{maximumModelRequests:17,allowedModelOrigin:'https://acceptance.example',scope:'formal-keychain-ui-v1'}});
  const doc=await service.handle('document.new',{}) as any;
  const request=formalEvidenceRequest();request.snapshot.id=doc.snapshot.id;request.plan=formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE);
  const started=await service.handle('tasks.start',{kind:'generate',documentRef:doc.documentRef,input:{...request}}) as any;
  try{await service.jobs.wait(started.jobId);}catch{}
  const job=service.jobs.get(started.jobId);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'unsupported_body');
  const parsed=JSON.parse(await readFile(join(home,PLAN_DIAGNOSIS_FILE),'utf8'));
  assert.equal(parsed.firstFailure.pageId,'page-decoded');
  assert.equal(parsed.firstFailure.flags.htmlEntities,true);
 }finally{await service.shutdown();process.env.HOME=previousHome;await rm(root,{recursive:true,force:true});}
});

test('other plan failures and successful callback-free validation do not fabricate a diagnosis',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 const invalid=formalEvidencePlan();invalid.pages.pop();
 await withWorker(t,{formal:true,home,plan:invalid},async(service,doc,request)=>{
  const job=await generateJob(service,doc,request);
  assert.equal(job.status,'failed');
  assert.equal(job.error!.code,'invalid_plan');
  await assert.rejects(()=>stat(join(home,PLAN_DIAGNOSIS_FILE)),{code:'ENOENT'});
 });
});

test('oversized diagnosis is deterministically truncated to valid bounded JSON',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 const huge=diagnosisWithRaw('a'.repeat(599)+'😀'+'国'.repeat(400000));
 const serialized=serializePlanDiagnosis(huge);
 assert.equal(serialized.truncated,true);
 assert.ok(Buffer.byteLength(serialized.json,'utf8')<=MAX_PLAN_DIAGNOSIS_BYTES);
 assert.equal(writePlanDiagnosisFile(home,huge),true);
 const path=join(home,PLAN_DIAGNOSIS_FILE),details=await stat(path);
 assert.ok(details.size<=MAX_PLAN_DIAGNOSIS_BYTES);
 assert.equal((details.mode&0o777),0o600);
 const parsed=JSON.parse(await readFile(path,'utf8'));
 assert.equal(parsed.truncated,true);
 assert.equal(parsed.truncation.maxBytes,MAX_PLAN_DIAGNOSIS_BYTES);
 assert.equal(parsed.code,'unsupported_body');
 assert.equal(parsed.firstFailure.rawTruncated,true);
 assert.ok(parsed.firstFailure.raw.includes('😀'),'slim truncation must not split or silently lose the boundary scalar');
 assertWellFormedStrings(parsed);
});

test('ordinary direct input replaces isolated surrogate values and keys without false truncation',()=>{
 const diagnosis=diagnosisWithRaw('left\uD800right\uDC00😀') as any;diagnosis.requestId='request\uD800';diagnosis['key\uDC00']='value\uD800';
 const serialized=serializePlanDiagnosis(diagnosis);assert.equal(serialized.truncated,false);
 const parsed=JSON.parse(serialized.json);assert.equal(parsed.firstFailure.raw,'left\uFFFDright\uFFFD😀');assert.equal(parsed.firstFailure.rawTruncated,false);
 assert.equal(parsed['key\uFFFD'],'value\uFFFD');assertWellFormedStrings(parsed);
});

test('the exact 256 KiB UTF-8 boundary stays ordinary and one byte over gets a true slim marker',()=>{
 const overhead=Buffer.byteLength(JSON.stringify(diagnosisWithRaw(''),null,2),'utf8'),raw='x'.repeat(Math.floor((MAX_PLAN_DIAGNOSIS_BYTES-overhead)/2)),exactValue=diagnosisWithRaw(raw);
 exactValue.requestId+='x'.repeat(MAX_PLAN_DIAGNOSIS_BYTES-Buffer.byteLength(JSON.stringify(exactValue,null,2),'utf8'));
 assert.equal(Buffer.byteLength(JSON.stringify(exactValue,null,2),'utf8'),MAX_PLAN_DIAGNOSIS_BYTES);
 const exact=serializePlanDiagnosis(exactValue);assert.equal(exact.truncated,false);assert.equal(Buffer.byteLength(exact.json,'utf8'),MAX_PLAN_DIAGNOSIS_BYTES);
 const over=serializePlanDiagnosis({...exactValue,requestId:exactValue.requestId+'x'});assert.equal(over.truncated,true);assert.ok(Buffer.byteLength(over.json,'utf8')<=MAX_PLAN_DIAGNOSIS_BYTES);
 const parsed=JSON.parse(over.json);assert.equal(parsed.truncated,true);assert.equal(parsed.truncation.maxBytes,MAX_PLAN_DIAGNOSIS_BYTES);assert.equal(parsed.firstFailure.rawTruncated,true);assertWellFormedStrings(parsed);
 const short=diagnosisWithRaw('short😀') as any;short.discardedPadding='x'.repeat(MAX_PLAN_DIAGNOSIS_BYTES);short.allFailures=[{pageId:'p',pageIndex:0,itemIndex:0,raw:'tiny',normalized:'tiny',rawTruncated:false,normalizedTruncated:false}];
 const shortSlim=serializePlanDiagnosis(short),shortParsed=JSON.parse(shortSlim.json);assert.equal(shortSlim.truncated,true);assert.equal(shortParsed.firstFailure.rawTruncated,false);assert.equal(shortParsed.firstFailure.normalizedTruncated,false);assert.equal(shortParsed.allFailures[0].rawTruncated,false,'root slimming must not falsely mark an untouched field');assert.equal(shortParsed.allFailuresTruncated,false,'retaining the complete short list must not claim list truncation');
});

test('failed formal initialization never leaks into no-policy or other-scope retries',async()=>{
 await checkInitializationRetry([{scope:'formal',fail:true},{scope:'none',fail:false}],false);
 await checkInitializationRetry([{scope:'formal',fail:true},{scope:'other',fail:false}],false);
});

test('repeated initialization failures and reverse scope retries commit only the successful scope',async()=>{
 await checkInitializationRetry([{scope:'formal',fail:true},{scope:'formal',fail:true},{scope:'none',fail:false}],false);
 await checkInitializationRetry([{scope:'formal',fail:true},{scope:'formal',fail:false}],true);
 await checkInitializationRetry([{scope:'none',fail:true},{scope:'formal',fail:false}],true);
});

test('the sink refuses a symlinked target and never writes outside the formal HOME',async t=>{
 const root=await mkdtempRoot();t.after(()=>rm(root,{recursive:true,force:true}));
 const home=join(root,'WorkerHome');await mkdir(home,{recursive:true,mode:0o700});
 const outside=join(root,'outside.json');await writeFile(outside,'outside sentinel');
 await symlink(outside,join(home,PLAN_DIAGNOSIS_FILE));
 const result=writePlanDiagnosisFile(home,{schema:'maviso.formal.plan-rejection.v1',code:'unsupported_body',firstFailure:{pageId:'p',pageIndex:0,itemIndex:0,raw:'x',normalized:'x'}});
 assert.equal(result,false);
 assert.equal(await readFile(outside,'utf8'),'outside sentinel');
});
