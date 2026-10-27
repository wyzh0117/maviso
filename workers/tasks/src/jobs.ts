import {randomUUID} from 'node:crypto';
import type {JobEvent,JobRecord} from '../../../packages/contracts/src/index.ts';
export interface WorkerEvent {type:'job.updated'|'job.delta'|'acceptance.http';payload:any}
export interface JobContext {signal:AbortSignal;stage:(name:string,progress?:JobEvent['progress'])=>void;delta:(text:string)=>void}
type Entry={record:JobRecord;controller:AbortController;promise:Promise<unknown>;resolve:(value:unknown)=>void;reject:(error:Error)=>void;key?:string};
const messages:Record<string,string>={resource_grant_required:'此文件包含相对资源；请选择并授权资源所在文件夹。',cancelled:'Task cancelled.',timeout:'请求超时；可以重试。',authentication:'连接鉴权失败，请检查模型凭据。',rate_limit:'服务暂时限流，请稍后重试。',insufficient_balance:'模型账户额度不足。',network:'网络请求未完成；输入已保留。',incomplete_stream:'回复在完成前中断，请重试。',invalid_response:'模型返回格式不符合要求，未应用结果。',unsupported:'此连接不支持该能力。',ENOSPC:'磁盘空间不足，上一份文件已保留。',EACCES:'没有访问该位置的权限，请重新选择。',conflict:'文件已被其他应用修改，请重新载入或另存副本。'};
export function safeJobError(error:unknown):NonNullable<JobRecord['error']>{
 const value=error as {code?:string;name?:string};const code=value?.name==='AbortError'?'cancelled':typeof value?.code==='string'&&Object.hasOwn(messages,value.code)?value.code:'task_failed';
 return {code,message:messages[code]??'任务未完成；请保留来源文件后重试。',retryable:['timeout','network','rate_limit','incomplete_stream','task_failed'].includes(code)};
}
export class JobManager {
 #jobs=new Map<string,Entry>();#observer:(event:WorkerEvent)=>void;
 constructor(observer:(event:WorkerEvent)=>void=()=>{}){this.#observer=observer;}
 #emit(entry:Entry){entry.record.updatedAt=new Date().toISOString();try{this.#observer({type:'job.updated',payload:structuredClone(entry.record)});}catch{/* observers cannot change task execution */}}
 #running(entry:Entry){return entry.record.status==='running'||entry.record.status==='queued';}
 start(kind:string,run:(context:JobContext)=>Promise<unknown>,options:{key?:string;inputVersion?:number}={}):JobRecord{
  if(options.key)for(const entry of this.#jobs.values())if(entry.key===options.key&&this.#running(entry))return structuredClone(entry.record);
  const now=new Date().toISOString();let resolve!:(v:unknown)=>void,reject!:(e:Error)=>void;
  const promise=new Promise<unknown>((yes,no)=>{resolve=yes;reject=no;});promise.catch(()=>{});
  const entry:Entry={record:{jobId:randomUUID(),kind,inputVersion:options.inputVersion,stage:'queued',status:'queued',createdAt:now,updatedAt:now},controller:new AbortController(),promise,resolve,reject,key:options.key};
  this.#jobs.set(entry.record.jobId,entry);this.#emit(entry);
  const context:JobContext={signal:entry.controller.signal,stage:(name,progress)=>{
    if(!this.#running(entry))return;
    if(progress&&(!Number.isFinite(progress.completed)||progress.completed<0||!progress.unit||(progress.total!==undefined&&(!Number.isFinite(progress.total)||progress.total<progress.completed))))throw new Error('Invalid actual progress');
    entry.record.stage=name;entry.record.progress=progress;this.#emit(entry);
  },delta:text=>{if(entry.record.status==='running'&&typeof text==='string')try{this.#observer({type:'job.delta',payload:{jobId:entry.record.jobId,text}});}catch{}}};
  queueMicrotask(async()=>{
    if(!this.#running(entry))return;entry.record.status='running';entry.record.stage='starting';this.#emit(entry);
    try{const result=await run(context);if(!this.#running(entry))return;entry.record.status='succeeded';entry.record.stage='complete';entry.record.result=structuredClone(result);entry.resolve(structuredClone(result));}
    catch(error){if(!this.#running(entry))return;entry.record.error=safeJobError(error);entry.record.status=entry.record.error.code==='cancelled'?'cancelled':'failed';entry.record.stage=entry.record.status;entry.reject(Object.assign(new Error(entry.record.error.message),{code:entry.record.error.code}));}
    finally{this.#emit(entry);this.#prune();}
  });return structuredClone(entry.record);
 }
 #prune(){if(this.#jobs.size<=200)return;for(const [id,e]of this.#jobs){if(this.#jobs.size<=200)break;if(!this.#running(e))this.#jobs.delete(id);}}
 #entry(id:string):Entry{const e=this.#jobs.get(id);if(!e)throw new Error('Unknown job');return e;}
 get(id:string):JobRecord{return structuredClone(this.#entry(id).record);}
 list():JobRecord[]{return [...this.#jobs.values()].map(e=>structuredClone(e.record));}
 wait(id:string):Promise<unknown>{return this.#entry(id).promise;}
 cancel(id:string):void{const e=this.#entry(id);if(!this.#running(e))return;e.record.status='cancelled';e.record.stage='cancelled';e.record.error={code:'cancelled',message:messages.cancelled,retryable:true};e.controller.abort();e.reject(Object.assign(new Error(messages.cancelled),{code:'cancelled'}));this.#emit(e);}
 cancelAll():void{for(const id of this.#jobs.keys())this.cancel(id);}
}
