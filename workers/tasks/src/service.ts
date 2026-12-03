import{createAcceptanceFetch}from'./acceptance-policy.ts';
import{crc32,deflateSync}from'node:zlib';
import{isAbsolute,join}from'node:path';import{mkdir,realpath}from'node:fs/promises';
import{performance}from'node:perf_hooks';
import{freezeSnapshot,type GenerationRequest}from'../../../packages/contracts/src/index.ts';
import{ModelAdapter,type ModelConnection}from'../../../packages/models/src/index.ts';
import{generate}from'../../../packages/generation/src/index.ts';
import{captureMedia,captureResource}from'../../../packages/media/src/index.ts';
import{discardOfficePreview,previewOfficeDocument,type OfficePreviewFormat}from'../../../packages/document/src/office-preview.ts';
import{JobManager,type WorkerEvent}from'./jobs.ts';import{DocumentStore,type DocumentTools}from'./documents.ts';import{runChat,runDiscovery}from'./ai.ts';import{writePlanDiagnosisFile}from'./plan-diagnosis-sink.ts';import type{PlanRejectionDiagnosis}from'../../../packages/generation/src/plan-diagnosis.ts';import{writeContentOverflowDiagnosisFile}from'./content-overflow-diagnosis-sink.ts';import type{ContentOverflowDiagnosis}from'../../../packages/generation/src/content-overflow-diagnosis.ts';
export const MAX_MESSAGE_BYTES=24*1024*1024;
const methods=new Set(['initialize','document.new','document.open','document.preview','document.preview.discard','document.save','document.checkpoint','document.recover','document.discardRecovery','document.root','media.import','outputs.save','models.catalog','models.catalog.cancel','tasks.start','tasks.get','tasks.cancel','shutdown']);
export interface PrivateRequest{id:string;method:string;params:Record<string,any>}
export function parseRequest(line:string):PrivateRequest{if(Buffer.byteLength(line)>MAX_MESSAGE_BYTES)throw new Error('Message exceeds limit');const value=JSON.parse(line);if(!value||typeof value.id!=='string'||value.id.length>100||!value.id||!methods.has(value.method)||!value.params||typeof value.params!=='object'||Array.isArray(value.params))throw new Error('Invalid private request');return value;}
const noAuth=()=>Object.assign(new Error('Configure a model credential before this operation.'),{code:'authentication'});
function imageProbe():string{const width=512,height=512,row=Buffer.alloc(1+width*4);for(let x=0;x<width;x++)Buffer.from([40,110,220,255]).copy(row,1+x*4);const pixels=Buffer.alloc(row.length*height);for(let y=0;y<height;y++)row.copy(pixels,y*row.length);const chunk=(type:Buffer,data:Buffer)=>{const length=Buffer.alloc(4);length.writeUInt32BE(data.length);const checksum=Buffer.alloc(4);checksum.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([length,type,data,checksum])};const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk(Buffer.from('IHDR'),header),chunk(Buffer.from('IDAT'),deflateSync(pixels)),chunk(Buffer.from('IEND'),Buffer.alloc(0))]).toString('base64')}
const IMAGE_PROBE=imageProbe();
export class WorkerService{
 #store?:DocumentStore;#tools?:DocumentTools;#dataRoot?:string;#jobs:JobManager;#fetch:typeof fetch=fetch;#observer:(event:WorkerEvent)=>void;#formalAcceptance=false;#planDiagnosticSink=(diagnosis:PlanRejectionDiagnosis):void=>{if(!this.#formalAcceptance)return;writePlanDiagnosisFile(process.env.HOME,diagnosis);};#contentOverflowDiagnosticSink=(diagnosis:ContentOverflowDiagnosis):void=>{if(!this.#formalAcceptance)return;writeContentOverflowDiagnosisFile(process.env.HOME,diagnosis);};#catalogControllers=new Map<string,AbortController>();#previewControllers=new Set<AbortController>();#previewOperations=new Set<Promise<unknown>>();#previewArtifacts=new Map<string,Promise<void>|null>();#discardedPreviews=new Set<string>();#stopping=false;#shutdownPromise?:Promise<void>;
 constructor(observer:(event:WorkerEvent)=>void=()=>{}){this.#observer=observer;this.#jobs=new JobManager(observer);}
 get jobs(){return this.#jobs;}
 async handle(method:string,p:Record<string,any>,requestReceivedAt=performance.now()):Promise<unknown>{if(!methods.has(method))throw new Error('Unknown private method');if(this.#stopping&&method!=='shutdown')throw new Error('Worker is shutting down');
  if(method==='initialize'){if(this.#store)throw new Error('Already initialized');if(typeof p.dataRoot!=='string'||!isAbsolute(p.dataRoot)||!p.tools||['sofficePath','ffmpegPath','ffprobePath'].some(k=>typeof p.tools[k]!=='string'))throw new Error('Invalid private initialization');this.#formalAcceptance=false;const nextFetch=p.acceptancePolicy?createAcceptanceFetch(p.acceptancePolicy,fetch,event=>this.#observer({type:'acceptance.http',payload:event}),event=>this.#observer({type:'acceptance.httpOutcome',payload:event})):fetch,formalAcceptance=p.acceptancePolicy?.scope==='formal-keychain-ui-v1';await mkdir(p.dataRoot,{recursive:true,mode:0o700});const dataRoot=await realpath(p.dataRoot),tools=structuredClone(p.tools),store=new DocumentStore(dataRoot,tools),recovery=await store.recovery();this.#fetch=nextFetch;this.#dataRoot=dataRoot;this.#tools=tools;this.#store=store;this.#formalAcceptance=formalAcceptance;return{recovery};}
  if(!this.#store||!this.#tools)throw new Error('Worker not initialized');const store=this.#store,tools=this.#tools;
  switch(method){
   case'document.new':return store.create(typeof p.title==='string'?p.title.slice(0,1000):undefined);
   case'document.open':{
    const requestId=typeof p.requestId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.requestId)?p.requestId.toLowerCase():undefined;
    return store.open(p.inputPath,p.resourceRoot,requestId?stage=>this.#observer({type:'document.progress',payload:{requestId,stage}}):undefined);
   }
   case'document.preview':{
    if(Object.keys(p).some(key=>!['inputPath','format','timeoutMs'].includes(key))||typeof p.inputPath!=='string'||!isAbsolute(p.inputPath)||!['pptx','docx'].includes(p.format)||(p.timeoutMs!==undefined&&(!Number.isSafeInteger(p.timeoutMs)||p.timeoutMs<1||p.timeoutMs>120_000)))throw new Error('Invalid native-approved preview request');
    if(!Number.isFinite(requestReceivedAt))throw new Error('Invalid worker request receipt time');
    const timeoutMs=p.timeoutMs??120_000,controller=new AbortController();
    const operation=previewOfficeDocument({inputPath:p.inputPath,dataRoot:this.#dataRoot!,format:p.format as OfficePreviewFormat,sofficePath:tools.sofficePath,timeoutMs,deadlineAt:requestReceivedAt+timeoutMs,signal:controller.signal}).then(result=>{this.#previewArtifacts.set(result.previewRef,null);return result;});
    this.#previewControllers.add(controller);this.#previewOperations.add(operation);
    try{return await operation;}finally{this.#previewControllers.delete(controller);this.#previewOperations.delete(operation);}
   }
   case'document.preview.discard':{
    if(Object.keys(p).some(key=>key!=='previewRef')||typeof p.previewRef!=='string')throw new Error('Invalid office preview reference');
    await this.#discardPreview(p.previewRef);return{discarded:true};
   }
   case'document.root':return{root:store.entry(p.documentRef).root};
   case'document.save':if(p.allowTextLoss!==undefined&&typeof p.allowTextLoss!=='boolean')throw new Error('Invalid text-loss confirmation');return store.save(p.documentRef,p.snapshot,p.targetPath,p.format,p.expectedHash,p.allowTextLoss===true);
   case'document.checkpoint':return store.checkpoint(p.documentRef,p.snapshot);
   case'document.recover':return store.recover(p.documentRef);
   case'document.discardRecovery':return store.discardRecovery(p.documentRef);
   case'media.import':return store.importMedia(p.documentRef,p.inputPaths);
   case'outputs.save':return store.exportOutputs(p.documentRef,p.requestId,p.targetDirectory);
   case'models.catalog.cancel':{
    if(typeof p.draftToken!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.draftToken))throw new Error('Invalid catalog cancellation token');
    const controller=this.#catalogControllers.get(p.draftToken);if(!controller)return{cancelled:false};
    controller.abort();this.#catalogControllers.delete(p.draftToken);return{cancelled:true};
   }
   case'models.catalog':{
    const connection=p.connection as ModelConnection|undefined,credential=p.credential,draftToken=p.draftToken;
    if(typeof draftToken!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(draftToken))throw new Error('Invalid catalog draft token');
    if(this.#catalogControllers.has(draftToken))throw new Error('Catalog draft token is already active');
    if(!connection||typeof connection!=='object'||Array.isArray(connection)||typeof credential!=='string'||!credential)throw noAuth();
    if(['apiKey','credential','secret','accessToken'].some(field=>field in connection))throw new Error('Credential fields are not allowed in public model configuration.');
    // Catalog endpoints do not need a selected model; the temporary value stays worker-only
    // and is never included in the `/models` request or returned to the renderer.
    const adapterConfig={...connection,model:typeof connection.model==='string'&&connection.model.trim()?connection.model:'__catalog_discovery__'};
    p.credential=undefined;
    const controller=new AbortController();this.#catalogControllers.set(draftToken,controller);
    try{return await new ModelAdapter(adapterConfig,credential,{fetch:this.#fetch}).listModels(controller.signal);}
    finally{this.#catalogControllers.delete(draftToken);}
   }
   case'tasks.get':return this.#jobs.get(p.jobId);
   case'tasks.cancel':this.#jobs.cancel(p.jobId);return this.#jobs.get(p.jobId);
   case'shutdown':await this.shutdown();return{stopped:true};
   case'tasks.start':{
    if(!['model.check','chat','discover','generate','media.capture'].includes(p.kind)||!p.input||typeof p.input!=='object')throw new Error('Unknown task or invalid input');
    const input=structuredClone(p.input),entry=p.documentRef?store.entry(p.documentRef):undefined;
    if(p.kind!=='model.check'&&!entry)throw new Error('Document session is required');
    if(input.snapshot){input.snapshot=freezeSnapshot(input.snapshot);if(input.snapshot.id!==entry?.snapshot.id)throw new Error('Document identity mismatch');}
    if(p.kind==='generate'&&(!/^[\w-]{1,100}$/.test(input.id)||!input.snapshot))throw new Error('Invalid generation request ID');
    const needsModel=p.kind!=='media.capture'&&!(p.kind==='generate'&&input.plan);
    if(needsModel&&(!p.connection||typeof p.credential!=='string'||!p.credential))throw noAuth();
    if(needsModel&&input.connectionId!==p.connection.id)throw new Error('Credential connection mismatch');
    const adapter=needsModel?new ModelAdapter(p.connection as ModelConnection,p.credential,{fetch:this.#fetch}):undefined;
    // Do not retain the original credential-bearing request after constructing the adapter.
    p.credential=undefined;
    const key=['generate','media.capture','model.check'].includes(p.kind)?p.kind+':'+(entry?.documentRef??p.connection?.id??'')+':'+(input.id??input.assetId??input.connectionId??''):undefined;
    return this.#jobs.start(p.kind,async ctx=>{
     switch(p.kind){case'model.check':ctx.stage('checking-capabilities');return adapter!.checkCapabilities({signal:ctx.signal,includeImage:true,imageDataURL:IMAGE_PROBE});
      case'chat':return runChat(input,adapter!,ctx);
      case'discover':return runDiscovery(input,adapter!,ctx);
      case'media.capture':return ['image','web'].includes(input.kind)?captureResource(input,entry!.root,{...tools,signal:ctx.signal},state=>ctx.stage(state)):captureMedia(input,entry!.root,{...tools,signal:ctx.signal},state=>ctx.stage(state));
      case'generate':{const request=input as GenerationRequest;ctx.stage('planning');const result=await generate(request,adapter??{complete:async()=>{throw noAuth();}}, {documentRoot:entry!.root,outputDir:join(entry!.root,'outputs',request.id),...tools,signal:ctx.signal,onProgress:stage=>ctx.stage(stage),onPlanRejected:this.#formalAcceptance?this.#planDiagnosticSink:undefined,onContentOverflow:this.#formalAcceptance?this.#contentOverflowDiagnosticSink:undefined});if(ctx.signal.aborted)throw new DOMException('Cancelled','AbortError');await store.recordOutput(entry!.documentRef,result);return result;}
     }throw new Error('Unknown task');
    },{key,inputVersion:input.snapshot?.version});
   }
  }throw new Error('Unknown method');
 }
 async #discardPreview(previewRef:string):Promise<void>{
  const ref=previewRef.toLowerCase(),existing=this.#previewArtifacts.get(ref);
  if(this.#discardedPreviews.has(ref))return;
  if(existing===undefined)throw new Error('Office preview is not owned by this worker session');
  if(existing)return existing;
  // Release active ownership only after cleanup succeeds. Bounded tombstones
  // make recent duplicates idempotent; older ones fail closed as unowned.
  const operation=discardOfficePreview(this.#dataRoot!,ref,{allowMissing:true}).then(()=>{
   this.#previewArtifacts.delete(ref);this.#discardedPreviews.add(ref);
   if(this.#discardedPreviews.size>128)this.#discardedPreviews.delete(this.#discardedPreviews.values().next().value!);
  }).catch(error=>{this.#previewArtifacts.set(ref,null);throw error;});
  this.#previewArtifacts.set(ref,operation);return operation;
 }
 async shutdown():Promise<void>{
  if(this.#shutdownPromise)return this.#shutdownPromise;
  this.#stopping=true;this.#jobs.cancelAll();
  for(const controller of this.#catalogControllers.values())controller.abort();this.#catalogControllers.clear();
  for(const controller of this.#previewControllers)controller.abort();
  const pending=[...this.#previewOperations];
  this.#shutdownPromise=Promise.allSettled(pending).then(async()=>{
   const results=await Promise.allSettled([...this.#previewArtifacts.keys()].map(ref=>this.#discardPreview(ref)));
   const failures=results.filter(result=>result.status==='rejected');
   if(failures.length)throw new AggregateError(failures.map(result=>result.reason),'Office preview cleanup failed');
  }).catch(error=>{this.#shutdownPromise=undefined;throw error;});
  return this.#shutdownPromise;
 }
}
