import {randomUUID} from 'node:crypto';
import type {JobEvent,JobRecord} from '../../../packages/contracts/src/index.ts';
export interface WorkerEvent {type:'job.updated'|'job.delta'|'acceptance.http'|'acceptance.httpOutcome'|'document.progress';payload:any}
export interface JobContext {signal:AbortSignal;stage:(name:string,progress?:JobEvent['progress'])=>void;delta:(text:string)=>void}
type Entry={record:JobRecord;controller:AbortController;promise:Promise<unknown>;resolve:(value:unknown)=>void;reject:(error:Error)=>void;key?:string};
const messages:Record<string,string>={
  content_overflow:'当前页数放不下这些内容。请增加页数或调整页面规划，必留内容未删减。',
  title_overflow:'页标题放不下。请缩短标题，或调整页面规划。',
  source_overflow:'来源说明超出页面范围。请减少单页的来源数量，或调整页面规划。',
  vision_unavailable:'当前模型无法使用选定的图像参考。请选择支持图像的模型，或取消勾选参考图后重试。未生成新成品。',
  media_hash_mismatch:'媒体文件与核验版本不一致。请重新核验或移除该媒体后再生成。',
  invalid_request:'服务拒绝了请求参数或模型名称，请检查配置。',not_found:'指定模型或资源不存在。',forbidden:'服务拒绝访问该模型或资源。',service_unavailable:'模型服务暂时不可用，请稍后重试。',http_error:'服务返回了未成功的 HTTP 状态。',acceptance_budget:'本次验收的请求上限已达到，未继续发送。',acceptance_recipient:'本次验收不允许向该地址发送请求。',resource_grant_required:'此文件包含相对资源；请选择并授权资源所在文件夹。',text_loss_confirmation_required:'保存为纯文本会移除格式、链接、表格、媒体或来源语义；确认后可继续保存，或取消并另存为 HTML/Markdown。',cancelled:'Task cancelled.',timeout:'请求超时；可以重试。',authentication:'连接鉴权失败，请检查模型凭据。',rate_limit:'服务暂时限流，请稍后重试。',insufficient_balance:'模型账户额度不足。',network:'网络请求未完成；输入已保留。',redirect_refused:'公开网页跳转或地址未通过安全校验，未继续访问。',incomplete_stream:'回复在完成前中断，请重试。',invalid_response:'模型返回格式不符合要求，未应用结果。',unsupported:'此连接不支持该能力。',import_pdf_extract_failed:'PDF 无法提取：文件可能损坏、受密码或复制权限保护，或超出导入上限。原文件未修改。',import_unsupported_pdf:'无法导入此 PDF：当前环境缺少 PDF 文字层提取组件。原文件未修改。',import_unsupported_pptx:'Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_doc_parse_failed:'无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_docx_parse_failed:'无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_pptx_parse_failed:'无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_unsupported_format:'当前支持 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层导入。',ENOSPC:'磁盘空间不足，上一份文件已保留。',EACCES:'没有访问该位置的权限，请重新选择。',conflict:'文件已被其他应用修改，请重新载入或另存副本。',invalid_plan:'模型返回的页面规划不符合要求，未生成成品。请检查页数、必留内容和页面安排后重新生成。'};
export function safeJobError(error:unknown):NonNullable<JobRecord['error']>{
 const value=error as {code?:string;name?:string;status?:unknown;message?:unknown};
 const officeMessage=typeof value?.message==='string'?value.message:'';
 const officePreviewFailure=value?.code==='office_preview_failed'&&/^Office preview (?:version|convert) failed \(exit (?:[0-9]{1,3}|unknown); signal (?:SIG[A-Z0-9]{1,10}|none); (?:permission-denial-marker|unclassified-stderr|no-stderr)\)$/.test(officeMessage);
 const code=value?.name==='AbortError'?'cancelled':officePreviewFailure?'office_preview_failed':typeof value?.code==='string'&&Object.hasOwn(messages,value.code)?value.code:'task_failed';
 const expected:Record<string,number[]>={invalid_request:[400],authentication:[401],insufficient_balance:[402],forbidden:[403],not_found:[404],timeout:[408],rate_limit:[429]};
 const status=typeof value?.status==='number'&&Number.isInteger(value.status)?value.status:undefined;
 const httpStatus=status!==undefined&&(expected[code]?.includes(status)||(code==='service_unavailable'&&status>=500&&status<=599)||(code==='http_error'&&status>=400&&status<=599))?status:undefined;
 const message=officePreviewFailure?officeMessage:messages[code]??'任务未完成；请保留来源文件后重试。';
 return {code,message,retryable:officePreviewFailure?false:['timeout','network','rate_limit','service_unavailable','incomplete_stream','task_failed','invalid_plan'].includes(code),...(httpStatus===undefined?{}:{httpStatus})};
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
