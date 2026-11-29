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
  invalid_request:'服务拒绝了请求参数或模型名称，请检查配置。',not_found:'指定模型或资源不存在。',forbidden:'服务拒绝访问该模型或资源。',service_unavailable:'模型服务暂时不可用，请稍后重试。',http_error:'服务返回了未成功的 HTTP 状态。',acceptance_budget:'本次验收的请求上限已达到，未继续发送。',acceptance_recipient:'本次验收不允许向该地址发送请求。',resource_grant_required:'此文件包含相对资源；请选择并授权资源所在文件夹。',text_loss_confirmation_required:'保存为纯文本会移除格式、链接、表格、媒体或来源语义；确认后可继续保存，或取消并另存为 HTML/Markdown。',cancelled:'Task cancelled.',timeout:'请求超时；可以重试。',authentication:'连接鉴权失败，请检查模型凭据。',rate_limit:'服务暂时限流，请稍后重试。',insufficient_balance:'模型账户额度不足。',network:'网络请求未完成；输入已保留。',redirect_refused:'公开网页跳转或地址未通过安全校验，未继续访问。',incomplete_stream:'回复在完成前中断，请重试。',invalid_response:'模型返回格式不符合要求，未应用结果。',unsupported:'此连接不支持该能力。',import_pdf_extract_failed:'PDF 无法提取：文件可能损坏、受密码或复制权限保护，或超出导入上限。原文件未修改。',import_unsupported_pdf:'无法导入此 PDF：当前环境缺少 PDF 文字层提取组件。原文件未修改。',import_unsupported_pptx:'Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_doc_parse_failed:'无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_docx_parse_failed:'无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_pptx_parse_failed:'无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层。',import_unsupported_format:'当前支持 DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层导入。',ENOSPC:'磁盘空间不足，上一份文件已保留。',EACCES:'没有访问该位置的权限，请重新选择。',conflict:'文件已被其他应用修改，请重新载入或另存副本。',invalid_visual_design:'模型返回的视觉方案不符合要求，未生成成品。请调整视觉要求后重试。',invented_url:'页面规划包含未采用的来源链接，未生成成品。请重新生成。',unsupported_number:'页面规划包含来源和生成要求中没有的数值，未生成成品。请核对后重新生成。',invalid_review:'页面规划的核对标记与来源不一致，未生成成品。请重新生成。',unsupported_body:'页面正文包含来源之外的改写或新增内容，未生成成品。请重新生成。',empty_page:'页面规划包含没有可见内容的页面，未生成成品。请调整页数或页面安排后重试。',missing_required:'页面规划遗漏了必须保留的内容，未生成成品。请重新生成。',incomplete_plan:'模型未完整返回页面规划，未生成成品。请重试。',invalid_json:'模型未返回完整有效的页面规划，未生成成品。请重试。',missing_visual_design:'模型未返回参考图要求的视觉方案，未生成成品。请重试或调整视觉参考。',stale_snapshot:'页面规划与当前文档版本不一致，未生成成品。请重新生成。',reference_limit:'最多选择四张不同的参考图，且总大小不得超过 8 MiB。',reference_root_required:'无法安全读取参考图，未发送任何图片。请重新选择参考图。',reference_unverified:'参考图缺少完整解码核验，未发送任何图片。请重新核验后重试。',reference_hash_mismatch:'参考图与核验版本不一致，未发送任何图片。请重新核验后重试。',reference_type:'参考图仅支持 PNG、JPEG 或 GIF。请转换所选图片后重试。',unsafe_path:'媒体路径不安全，未读取或生成任何成品。',missing_media:'引用的媒体文件缺失或类型不匹配，未生成成品。请重新关联媒体。',invalid_media:'媒体文件不是受支持的大小合理的普通文件，未生成成品。',image_hash_mismatch:'图片与核验版本不一致，未生成成品。请重新核验后重试。',invalid_image:'图片无法完整解码或格式不受支持，未生成成品。',unverified_media:'媒体缺少完整核验报告，未生成成品。请重新核验后重试。',unsupported_media:'媒体容器格式不受支持，未生成成品。',unsupported_table:'文档包含无法保留的表格结构，未生成成品。',invalid_table:'文档表格结构无效，未生成成品。',table_overflow:'表格超出页面范围，未生成成品。请调整页面规划后重试。',unrepresented_block:'内容块无法保留为可见成品，未生成成品。请调整内容后重试。',invalid_font:'生成要求中的字体不可用，未生成成品。请选择其他字体。',pptx_verification:'PowerPoint 成品未通过结构核验，未发布结果。',pptx_overflow:'PowerPoint 页面内容溢出，未发布结果。请调整页面规划后重试。',output_exists:'成品目录已存在，未覆盖现有文件。请使用新的生成任务。',unsafe_output:'成品路径不安全，未写入或发布任何文件。',output_changed:'成品在发布前发生变化，未发布结果。请重试。',tool_unavailable:'随包文档或媒体工具不可用，未生成成品。',pdf_failed:'PDF 转换未产生有效结果，未发布成品。',rendered_page_mismatch:'PDF 预览页数与规划不一致，未发布成品。请调整页面规划后重试。',preview_failed:'PDF 预览图片无效，未发布成品。',invalid_plan:'模型返回的页面规划不符合要求，未生成成品。请检查页数、必留内容和页面安排后重新生成。'};
export function safeJobError(error:unknown):NonNullable<JobRecord['error']>{
 const value=error as {code?:string;name?:string;status?:unknown;message?:unknown};
 const officeMessage=typeof value?.message==='string'?value.message:'';
 const officePreviewFailure=value?.code==='office_preview_failed'&&/^Office preview (?:version|convert) failed \(exit (?:[0-9]{1,3}|unknown); signal (?:SIG[A-Z0-9]{1,10}|none); (?:permission-denial-marker|unclassified-stderr|no-stderr)\)$/.test(officeMessage);
 const code=value?.name==='AbortError'?'cancelled':officePreviewFailure?'office_preview_failed':typeof value?.code==='string'&&Object.hasOwn(messages,value.code)?value.code:'task_failed';
 const expected:Record<string,number[]>={invalid_request:[400],authentication:[401],insufficient_balance:[402],forbidden:[403],not_found:[404],timeout:[408],rate_limit:[429]};
 const status=typeof value?.status==='number'&&Number.isInteger(value.status)?value.status:undefined;
 const httpStatus=status!==undefined&&(expected[code]?.includes(status)||(code==='service_unavailable'&&status>=500&&status<=599)||(code==='http_error'&&status>=400&&status<=599))?status:undefined;
 const message=officePreviewFailure?officeMessage:messages[code]??'任务未完成；请保留来源文件后重试。';
 return {code,message,retryable:officePreviewFailure?false:['timeout','network','rate_limit','service_unavailable','incomplete_stream','task_failed','invalid_plan','invalid_visual_design','invented_url','unsupported_number','invalid_review','unsupported_body','empty_page','missing_required','incomplete_plan','invalid_json','missing_visual_design','stale_snapshot','pdf_failed','rendered_page_mismatch','preview_failed','tool_unavailable'].includes(code),...(httpStatus===undefined?{}:{httpStatus})};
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
