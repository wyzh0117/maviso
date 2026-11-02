import test from'node:test';import assert from'node:assert/strict';import{mkdtemp,writeFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{WorkerService,parseRequest}from'../../workers/tasks/src/service.ts';
const tools={sofficePath:'soffice',ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'};
test('worker requires one private initialization and exposes no shell or arbitrary read method',async()=>{const root=await mkdtemp(join(tmpdir(),'maviso-rpc-'));try{const events:unknown[]=[],service=new WorkerService(e=>events.push(e));await assert.rejects(service.handle('document.new',{}));await service.handle('initialize',{dataRoot:root,tools});await assert.rejects(service.handle('initialize',{dataRoot:'/tmp/else',tools}));await assert.rejects(service.handle('shell.exec',{command:'anything'}));const opened=await service.handle('document.new',{title:'Test'}) as any;assert(opened.documentRef);assert(!JSON.stringify(opened).includes(root));const privateRoot=await service.handle('document.root',{documentRef:opened.documentRef})as any;assert(privateRoot.root.startsWith(await (await import('node:fs/promises')).realpath(root)));await assert.rejects(service.handle('tasks.start',{kind:'arbitrary',input:{}}));}finally{await rm(root,{recursive:true,force:true})}});
test('protocol rejects oversized malformed and prototype-shaped request input',()=>{assert.throws(()=>parseRequest('{'));assert.throws(()=>parseRequest(JSON.stringify({id:'x',method:'constructor',params:{}})));assert.throws(()=>parseRequest(JSON.stringify({id:'x',method:'document.new',params:[]})));assert.throws(()=>parseRequest(' '.repeat(24*1024*1024+1)));assert.deepEqual(parseRequest('{"id":"1","method":"document.new","params":{}}'),{id:'1',method:'document.new',params:{}})});
test('no-model failure is typed and generated requests cannot address another document identity',async()=>{const root=await mkdtemp(join(tmpdir(),'maviso-tasks-'));try{const service=new WorkerService();await service.handle('initialize',{dataRoot:root,tools});const doc=await service.handle('document.new',{})as any;await assert.rejects(service.handle('tasks.start',{kind:'chat',documentRef:doc.documentRef,input:{snapshot:doc.snapshot}}),{code:'authentication'});const wrong=structuredClone(doc.snapshot);wrong.id='other';await assert.rejects(service.handle('tasks.start',{kind:'generate',documentRef:doc.documentRef,input:{id:'req',snapshot:wrong,plan:{}}}));}finally{await rm(root,{recursive:true,force:true})}});

test('native catalog RPC discovers models for an unsaved no-model draft without returning its credential',async()=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-catalog-')),priorFetch=globalThis.fetch,calls:any[]=[];
 globalThis.fetch=(async(url: string|URL|Request,init:RequestInit={})=>{calls.push({url:String(url),init});return new Response(JSON.stringify({object:'list',data:[{id:'model-a',name:'Model A'},{id:'model-b'}]}))}) as typeof fetch;
 try{
  const events:unknown[]=[],service=new WorkerService(e=>events.push(e));await service.handle('initialize',{dataRoot:root,tools});
  const connection={id:'draft-model',name:'Model setup',provider:'openai-compatible',protocol:'openai',baseURL:'https://models.example/v1',model:'',credentialOrigin:'https://models.example',timeoutMs:60000,maxOutputTokens:4096};
  const result=await service.handle('models.catalog',{connection,credential:'synthetic-secret',draftToken:'f1e64516-52f7-47c4-8de4-0e37198b792e'}) as any;
  assert.deepEqual(result,[{id:'model-a',name:'Model A'},{id:'model-b'}]);assert.equal(calls.length,1);assert.equal(calls[0].url,'https://models.example/v1/models');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'),'Bearer synthetic-secret');
  assert.equal(JSON.stringify(result).includes('synthetic-secret'),false);assert.equal(JSON.stringify(events).includes('synthetic-secret'),false);
 }finally{globalThis.fetch=priorFetch;await rm(root,{recursive:true,force:true})}
});

test('native draft cancellation aborts the in-flight provider catalog fetch',async()=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-catalog-cancel-')),priorFetch=globalThis.fetch;
 let began!:()=>void;const started=new Promise<void>(resolve=>{began=resolve});let aborted=false;
 globalThis.fetch=(async(_url: string|URL|Request,init:RequestInit={})=>new Promise<Response>((_resolve,reject)=>{
  const signal=init.signal as AbortSignal;began();
  if(signal.aborted){aborted=true;reject(signal.reason);return;}
  signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
 })) as typeof fetch;
 try{
  const service=new WorkerService();await service.handle('initialize',{dataRoot:root,tools});
  const connection={id:'draft-model',name:'Model setup',provider:'openai-compatible',protocol:'openai',baseURL:'https://models.example/v1',model:'',credentialOrigin:'https://models.example',timeoutMs:60000,maxOutputTokens:4096};
  const token='f1e64516-52f7-47c4-8de4-0e37198b792e';
  const request=service.handle('models.catalog',{connection,credential:'synthetic-secret',draftToken:token});
  await started;
  assert.deepEqual(await service.handle('models.catalog.cancel',{draftToken:token}),{cancelled:true});
  await assert.rejects(request,(error:any)=>error.code==='cancelled');
  assert.equal(aborted,true,'the actual fetch signal must be aborted, not merely ignored by the renderer');
  assert.deepEqual(await service.handle('models.catalog.cancel',{draftToken:token}),{cancelled:false});
 }finally{globalThis.fetch=priorFetch;await rm(root,{recursive:true,force:true})}
});

test('document.open emits request-scoped stage progress without exposing paths or source text',async()=>{const root=await mkdtemp(join(tmpdir(),'maviso-progress-rpc-'));try{const input=join(root,'source.txt'),events:any[]=[],requestId='4df23b5b-08e7-4d2d-b3ce-12b1e8ca1f58';await writeFile(input,'private synthetic text');const service=new WorkerService(event=>events.push(event));await service.handle('initialize',{dataRoot:join(root,'data'),tools});await service.handle('document.open',{inputPath:input,requestId});const progress=events.filter(event=>event.type==='document.progress');assert.deepEqual(progress.map(event=>event.payload),['checking','reading','detecting','parsing','checking-references','preserving','publishing','complete'].map(stage=>({requestId,stage})));assert.equal(JSON.stringify(progress).includes(input),false);assert.equal(JSON.stringify(progress).includes('private synthetic text'),false);}finally{await rm(root,{recursive:true,force:true})}});


test('worker canonicalizes its approved data root before allocating document and renderer paths',async t=>{
 const {realpath,mkdir,symlink}=await import('node:fs/promises');
 const root=await realpath(await mkdtemp(join(tmpdir(),'maviso-canonical-data-')));t.after(()=>rm(root,{recursive:true,force:true}));
 const actual=join(root,'actual'),alias=join(root,'approved-alias');await mkdir(actual);await symlink(actual,alias);
 const service=new WorkerService();t.after(()=>service.shutdown());await service.handle('initialize',{dataRoot:alias,tools});
 const doc=await service.handle('document.new',{}) as any;
 const stored=await service.handle('document.root',{documentRef:doc.documentRef}) as any;
 assert.equal(stored.root,join(actual,doc.documentRef),'renderer and document store share one canonical approved root');
});
