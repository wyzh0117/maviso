import{createAcceptanceFetch}from'./acceptance-policy.ts';
import{isAbsolute,join}from'node:path';import{mkdir}from'node:fs/promises';
import{freezeSnapshot,type GenerationRequest}from'../../../packages/contracts/src/index.ts';
import{ModelAdapter,type ModelConnection}from'../../../packages/models/src/index.ts';
import{generate}from'../../../packages/generation/src/index.ts';
import{captureMedia,captureResource}from'../../../packages/media/src/index.ts';
import{JobManager,type WorkerEvent}from'./jobs.ts';import{DocumentStore,type DocumentTools}from'./documents.ts';import{runChat,runDiscovery}from'./ai.ts';
export const MAX_MESSAGE_BYTES=24*1024*1024;
const methods=new Set(['initialize','document.new','document.open','document.save','document.checkpoint','document.recover','document.discardRecovery','document.root','media.import','outputs.save','tasks.start','tasks.get','tasks.cancel','shutdown']);
export interface PrivateRequest{id:string;method:string;params:Record<string,any>}
export function parseRequest(line:string):PrivateRequest{if(Buffer.byteLength(line)>MAX_MESSAGE_BYTES)throw new Error('Message exceeds limit');const value=JSON.parse(line);if(!value||typeof value.id!=='string'||value.id.length>100||!value.id||!methods.has(value.method)||!value.params||typeof value.params!=='object'||Array.isArray(value.params))throw new Error('Invalid private request');return value;}
const noAuth=()=>Object.assign(new Error('Configure a model credential before this operation.'),{code:'authentication'});
const IMAGE_PROBE='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=';
export class WorkerService{
 #store?:DocumentStore;#tools?:DocumentTools;#jobs:JobManager;#fetch:typeof fetch=fetch;#observer:(event:WorkerEvent)=>void;
 constructor(observer:(event:WorkerEvent)=>void=()=>{}){this.#observer=observer;this.#jobs=new JobManager(observer);}
 get jobs(){return this.#jobs;}
 async handle(method:string,p:Record<string,any>):Promise<unknown>{if(!methods.has(method))throw new Error('Unknown private method');
  if(method==='initialize'){if(this.#store)throw new Error('Already initialized');if(typeof p.dataRoot!=='string'||!isAbsolute(p.dataRoot)||!p.tools||['sofficePath','ffmpegPath','ffprobePath'].some(k=>typeof p.tools[k]!=='string'))throw new Error('Invalid private initialization');if(p.acceptancePolicy)this.#fetch=createAcceptanceFetch(p.acceptancePolicy,fetch,event=>this.#observer({type:'acceptance.http',payload:event}));await mkdir(p.dataRoot,{recursive:true,mode:0o700});this.#tools=structuredClone(p.tools);this.#store=new DocumentStore(p.dataRoot,this.#tools!);return{recovery:await this.#store.recovery()};}
  if(!this.#store||!this.#tools)throw new Error('Worker not initialized');const store=this.#store,tools=this.#tools;
  switch(method){
   case'document.new':return store.create(typeof p.title==='string'?p.title.slice(0,1000):undefined);
   case'document.open':return store.open(p.inputPath,p.resourceRoot);
   case'document.root':return{root:store.entry(p.documentRef).root};
   case'document.save':return store.save(p.documentRef,p.snapshot,p.targetPath,p.format,p.expectedHash);
   case'document.checkpoint':return store.checkpoint(p.documentRef,p.snapshot);
   case'document.recover':return store.recover(p.documentRef);
   case'document.discardRecovery':return store.discardRecovery(p.documentRef);
   case'media.import':return store.importMedia(p.documentRef,p.inputPaths);
   case'outputs.save':return store.exportOutputs(p.documentRef,p.requestId,p.targetDirectory);
   case'tasks.get':return this.#jobs.get(p.jobId);
   case'tasks.cancel':this.#jobs.cancel(p.jobId);return this.#jobs.get(p.jobId);
   case'shutdown':this.#jobs.cancelAll();return{stopped:true};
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
      case'generate':{const request=input as GenerationRequest;ctx.stage('planning');const result=await generate(request,adapter??{complete:async()=>{throw noAuth();}}, {documentRoot:entry!.root,outputDir:join(entry!.root,'outputs',request.id),...tools,signal:ctx.signal,onProgress:stage=>ctx.stage(stage)});if(ctx.signal.aborted)throw new DOMException('Cancelled','AbortError');await store.recordOutput(entry!.documentRef,result);return result;}
     }throw new Error('Unknown task');
    },{key,inputVersion:input.snapshot?.version});
   }
  }throw new Error('Unknown method');
 }
}
