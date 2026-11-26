import { useEffect,useState,useRef } from 'react';
import type { DocumentSnapshot,JobRecord,MediaKind } from '../../../packages/contracts/src/index.ts';
import type { ChatMessage } from '../../../packages/models/src/types.ts';
import {settledChatDraft} from './state.ts';
import { on,messageOf } from './bridge.ts';
import type { JobCompletion } from './useJobs.ts';
import { Empty,Icon,Field } from './ui.tsx';
export type TaskRun=(kind:string,input:unknown,ref:string|undefined,slot:string,done:JobCompletion)=>Promise<JobRecord|undefined>;
export interface Resource {id:string;title:string;url:string;captureURL?:string;kind:MediaKind;summary:string;reason:string;thumbnail?:string;duration?:number}
export interface DiscoverResult {queries:string[];resources:Resource[];partial?:boolean}
export interface ConversationEntry {id:string;role:'user'|'assistant';text:string;context:{version:number;sectionId:string;scope:string}}
export interface ChatTab {id:string;kind:'chat';title:string;draft:string;scope:'section'|'document'|'selection';messages:ConversationEntry[];jobId?:string;stream?:string;error?:string}
function JobStatus({job,cancel}:{job?:JobRecord;cancel:(id:string)=>Promise<void>}){if(!job)return null;const active=['queued','running'].includes(job.status);return <div className={`job-inline ${job.status}`} role="status"><span>{job.message||job.stage} · {{queued:'排队中',running:'运行中',succeeded:'已完成',failed:'失败',cancelled:'已取消'}[job.status]}</span>{job.progress&&<small>{job.progress.completed}{job.progress.total===undefined?'':` / ${job.progress.total}`} {job.progress.unit}</small>}{active&&<button onClick={()=>cancel(job.jobId)}>取消</button>}{job.error&&<p>{job.error.message}</p>}</div>}
export function DiscoveryPane({doc,documentRef,sectionId,selectedText,connectionId,configure,run,jobs,cancel,collect,insert,openURL,collected}:{
  doc?:DocumentSnapshot;documentRef?:string;sectionId:string;selectedText:string;connectionId?:string;configure:()=>void;run:TaskRun;
  jobs:Record<string,JobRecord>;cancel:(id:string)=>Promise<void>;collect:(r:Resource)=>void;
  insert:(r:Resource)=>void;openURL:(url?:string)=>void;collected:(url:string)=>boolean;
}){
  const [scope,setScope]=useState<'section'|'document'|'selection'>('section');
  const [query,setQuery]=useState(''),[type,setType]=useState<MediaKind|'all'>('all');
  const [completed,setCompleted]=useState<{request:number;key:string;context:number;version:number;result:DiscoverResult}>();
  const [activeJob,setActiveJob]=useState<{request:number;key:string;context:number;jobId:string}>();
  const [starting,setStarting]=useState<{request:number;key:string;context:number}>(),[error,setError]=useState('');
  const section=doc?.sections.find(item=>item.id===sectionId);
  const key=JSON.stringify([doc?.id,scope,scope==='document'?null:sectionId,scope==='selection'?selectedText:null,type,query]);
  const observedKey=useRef(key),contextVersion=useRef(0),latestRequest=useRef(0);
  if(observedKey.current!==key){observedKey.current=key;contextVersion.current++;}
  const context=contextVersion.current;
  const result=completed?.key===key&&completed.context===context&&completed.request===latestRequest.current?completed.result:undefined;
  const job=activeJob?.key===key&&activeJob.context===context?jobs[activeJob.jobId]:undefined;
  const running=!!starting&&starting.key===key&&starting.context===context||job?.status==='queued'||job?.status==='running';
  useEffect(()=>{setError('')},[key]);
  async function search(){
    if(!doc||running||(scope==='selection'&&!selectedText.trim()))return;
    if(!connectionId){configure();return;}
    const request=++latestRequest.current,attempt={request,key,context};
    setStarting(attempt);setError('');setCompleted(undefined);setActiveJob(undefined);
    const version=doc.version;
    try{
      const j=await run('discover',{
        connectionId,snapshot:structuredClone(doc),sectionId,scope,query,type,
        selectedText:scope==='selection'?selectedText:undefined
      },documentRef,'discovery-'+request,value=>{
        if(observedKey.current!==key||contextVersion.current!==context||latestRequest.current!==request)return;
        const result=value as DiscoverResult;
        if(!Array.isArray(result?.resources))throw new Error('检索结果格式无效。');
        setCompleted({...attempt,version,result});
      });
      if(j&&observedKey.current===key&&contextVersion.current===context&&latestRequest.current===request)setActiveJob({...attempt,jobId:j.jobId});
    }catch(e){if(latestRequest.current===request&&observedKey.current===key&&contextVersion.current===context)setError(messageOf(e))}
    finally{if(latestRequest.current===request)setStarting(undefined)}
  }
  const failure=job?.error?.code==='unsupported'?'当前模型连接没有网页检索服务，请换用支持检索的连接，或手动打开网页。':job?.error?.code==='network'?'网页检索连接失败，请重试或手动打开网页。':job?.error?.code==='forbidden'?'检索服务限制访问，请重试或手动打开网页。':'';
  return <div className="discovery-pane">
    <div className="discovery-controls">
      <div className="context-bar"><span>发送范围</span><select aria-label="检索范围" value={scope} onChange={e=>setScope(e.target.value as typeof scope)}>
        <option value="section">当前章节</option><option value="document">整份整理稿</option><option value="selection">最近选中文字</option>
      </select></div>
      <div className="context-title">{scope==='selection'?selectedText||'请先选中文字':scope==='document'?doc?.title:section?.title||'请先打开文档'}{doc&&<small>V{doc.version}</small>}</div>
      <form className="discovery-search" onSubmit={e=>{e.preventDefault();void search()}}>
        <input aria-label="检索关键词" value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入问题或按当前范围检索"/>
        <button className="button primary" disabled={!doc||running||(scope==='selection'&&!selectedText.trim())} type="submit" aria-label="开始检索"><Icon name="search"/></button>
      </form>
      <div className="filter-row">{[['all','全部'],['web','网页'],['image','图片'],['video','视频'],['audio','音频']].map(([id,title])=>
        <button key={id} aria-pressed={type===id} onClick={()=>setType(id as typeof type)}>{title}</button>)}</div>
      {!connectionId&&<button className="text-button" onClick={configure}>配置模型连接</button>}
      <button className="text-button" onClick={()=>openURL()}>手动打开网页</button>
    </div>
    <JobStatus job={job} cancel={cancel}/>
    {running&&!job&&<p role="status">正在启动检索…</p>}
    {(error||failure)&&<p className="inline-error" role="alert">{error||failure}</p>}
    {(job?.status==='failed'||job?.status==='cancelled'||error)&&<button className="text-button" disabled={running} onClick={()=>void search()}>重试检索</button>}
    <div className="discovery-results">{result?<><div className="results-meta">{result.resources.length} 条资料 · 检索输入 V{completed?.version}{completed?.version!==doc?.version?' · 整理稿已更新':''}</div>
      {result.partial&&<p role="status">部分检索未完成，已保留可用来源。</p>}
      {result.queries.length>0&&<details className="query-list"><summary>采用的检索问题</summary>{result.queries.map((q,i)=><button key={i} onClick={()=>setQuery(q)}>{q}</button>)}</details>}
      {result.resources.map(r=><article className="resource-card" key={r.id}>
        <div className="resource-body">
          <div className="resource-meta"><Icon name={r.kind}/><span>{({web:'网页',image:'图片',video:'视频',audio:'音频'})[r.kind]} · {new URL(r.url).hostname}</span></div>
          <h3>{r.title}</h3><p className="resource-address" title={r.url}>{r.url}</p>
          {r.summary&&<p>{r.summary}</p>}<div className="resource-reason">{r.reason}</div>
        </div>
        <div className="resource-actions">
          <button onClick={()=>collect(r)} disabled={collected(r.url)}>{collected(r.url)?'已收藏':'加入媒体'}</button>
          <button onClick={()=>insert(r)} disabled={!section}>插入本节</button>
          <button onClick={()=>openURL(r.url)}>打开网页 <Icon name="right" size={12}/></button>
        </div>
      </article>)}
      {!result.resources.length&&<Empty icon="search" title="未找到有效网页">可调整关键词、资料类型或检索范围，也可手动打开地址。</Empty>}
    </>:<Empty icon="search" title="在当前范围查找资料"/>}</div>
  </div>;
}
export function ChatPane({tab,update,doc,documentRef,sectionId,selectedText,connectionId,modelName,configure,run,jobs,cancel,report}:{tab:ChatTab;update:(change:Partial<ChatTab>)=>void;doc?:DocumentSnapshot;documentRef?:string;sectionId:string;selectedText:string;connectionId?:string;modelName?:string;configure:()=>void;run:TaskRun;jobs:Record<string,JobRecord>;cancel:(id:string)=>Promise<void>;report:(m:string)=>void}){
 const [starting,setStarting]=useState(false);const stream=useRef(''),latestDraft=useRef(tab.draft);latestDraft.current=tab.draft;const job=tab.jobId?jobs[tab.jobId]:undefined,running=starting||!!job&&['queued','running'].includes(job.status);
 useEffect(()=>{stream.current='';return on<{jobId:string;text:string}>('job.delta',payload=>{if(payload.jobId===tab.jobId){stream.current+=payload.text;update({stream:stream.current})}})},[tab.jobId]);
 async function send(){if(!doc||!tab.draft.trim()||running)return;if(!connectionId){configure();return;}if(tab.scope==='selection'&&!selectedText.trim()){report('请先在整理稿中选中文字。');return;}setStarting(true);const prompt=tab.draft,context={version:doc.version,sectionId,scope:tab.scope},messages=[...tab.messages,{id:crypto.randomUUID(),role:'user' as const,text:prompt,context}];update({error:undefined,stream:''});try{const history:ChatMessage[]=tab.messages.map(m=>({role:m.role,content:m.text}));const j=await run('chat',{connectionId,snapshot:structuredClone(doc),sectionId,scope:tab.scope,prompt,selectedText:tab.scope==='selection'?selectedText:undefined,history},documentRef,tab.id,(result)=>{const r=result as {reply:{text:string};context:typeof context};if(typeof r?.reply?.text!=='string')throw new Error('模型回复格式无效。');update({messages:[...messages,{id:crypto.randomUUID(),role:'assistant',text:r.reply.text,context:r.context??context}],stream:'',draft:settledChatDraft(latestDraft.current,prompt)})});if(j)update({jobId:j.jobId})}catch(e){update({error:messageOf(e)})}finally{setStarting(false)}}
 return <div className="chat-pane"><div className="chat-context"><Icon name="chat"/><span>发送范围</span><select aria-label="聊天上下文范围" value={tab.scope} onChange={e=>update({scope:e.target.value as ChatTab['scope']})}><option value="section">当前章节</option><option value="document">整份整理稿</option><option value="selection">最近选中文字</option></select></div><div className="chat-context-detail">{tab.scope==='selection'?selectedText||'尚未选择文字':tab.scope==='document'?doc?.title:doc?.sections.find(s=>s.id===sectionId)?.title||'尚未打开文档'}{doc&&<small>V{doc.version}</small>}</div><div className="chat-messages">{!tab.messages.length&&!running&&<Empty icon="chat" title="检索助手">请模型帮你明确问题、缩小检索范围或建议搜索词。</Empty>}{tab.messages.map(m=><article className={`chat-message ${m.role}`} key={m.id}><div className="message-meta"><b>{m.role==='user'?'你':'模型'}</b><small>V{m.context.version} · {{section:'章节',document:'全文',selection:'选区'}[m.context.scope]??m.context.scope}</small></div><div className="message-text">{m.text}</div>{m.role==='assistant'&&<div className="message-actions"><button onClick={()=>navigator.clipboard.writeText(m.text).catch(e=>report(messageOf(e)))}>复制</button></div>}</article>)}{tab.stream&&<article className="chat-message assistant"><small>正在接收</small><div className="message-text">{tab.stream}</div></article>}</div><JobStatus job={job} cancel={cancel}/>{tab.error&&<p className="inline-error" role="alert">{tab.error}</p>}<div className="chat-compose"><textarea aria-label="聊天草稿" rows={4} value={tab.draft} onChange={e=>update({draft:e.target.value})} placeholder="整理检索问题或搜索词…" onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();void send()}}}/><div><button className="model-caption" onClick={configure}>{modelName??'配置模型'}</button><span className="muted">⌘ ↵</span><button className="button primary" disabled={!doc||!tab.draft.trim()||running} onClick={send}>{running?'接收中…':'发送'}</button></div></div></div>;
}
