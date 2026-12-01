import { flushSync } from 'react-dom';
import { useCallback,useEffect,useRef,useState,type CSSProperties,type KeyboardEvent as ReactKeyboardEvent,type PointerEvent } from 'react';
import { assertDocument,validateBrief,validVideoRange,type DocumentSnapshot,type GenerationBrief,type GenerationPlan,type GenerationRequest,type GenerationResult,type JobRecord,type MediaAsset,type SourceRef,type Theme } from '../../../packages/contracts/src/index.ts';
import { createHistory,edit,undo,redo,browserURL,insertMedia,insertQuote,escapeHTML,mediaUseCount,clampWidth,selectedGenerationSnapshot,type History,type CapturedQuote } from './state.ts';
import { request,on,messageOf } from './bridge.ts';
import {useCheckpoint} from './useCheckpoint.ts';
import { useJobs } from './useJobs.ts';
import { Editor,FormatToolbar } from './Editor.tsx';
import { OriginalPreview } from './OriginalPreview.tsx';
import { Library } from './Library.tsx';
import { BrowserPane,type BrowserTab } from './BrowserPane.tsx';
import { ModelSettings,ModelHomeSetup,emptyModels,type ModelsState } from './ModelSettings.tsx';
import { BriefPane,PreviewPane,briefReady,defaultBrief,effectiveBrief,visualReferences } from './Generation.tsx';
import { DiscoveryPane,ChatPane,type ChatTab,type Resource } from './Research.tsx';
import { Empty,Icon,IconButton } from './ui.tsx';
interface OpenResult {snapshot:DocumentSnapshot;documentRef:string;pathLabel:string;fileRef?:string;sha256?:string;sourceLabel?:string;import?:{detectedFormat?:string;sourcePreview?:string};previewSource?:{fileRef:string;pathLabel:string}}
interface OriginalFile {ref:string;pathLabel:string;extension:string;sourcePreview?:string}
interface OriginalPreviewResult {previewRef:string;pageCount:number;pathLabel:string}
type Tab=BrowserTab|ChatTab;
interface Saved {documentRef:string;pathLabel:string;fileRef?:string;sha256?:string;version:number}
interface CaptureJob {jobId:string;documentId:string;kind:MediaAsset['kind'];url?:string;captureURL?:string;sourceId?:string}
type CaptureJobs=Record<string,CaptureJob>;
function sameCaptureIdentity(asset:Pick<MediaAsset,'kind'|'url'|'captureURL'|'sourceId'>|undefined,job:CaptureJob):boolean{return !!asset&&asset.kind===job.kind&&asset.url===job.url&&asset.captureURL===job.captureURL&&asset.sourceId===job.sourceId}
function captureState(job:JobRecord):MediaAsset['state']|undefined{
 if(job.status==='failed')return'failed';if(job.status==='cancelled')return'cancelled';if(job.status==='succeeded')return;
 if(job.status==='queued')return'resolving';
 switch(job.stage){case'starting':case'resolving':return'resolving';case'downloading':return'downloading';case'verifying':return'verifying';case'verified':return'verified';case'unverified':return'unverified';case'failed':return'failed';case'cancelled':return'cancelled';default:return;}
}
function sameMediaAsset(a:MediaAsset,b:MediaAsset):boolean{return a.id===b.id&&a.kind===b.kind&&a.title===b.title&&a.summary===b.summary&&a.sourceId===b.sourceId&&a.relativePath===b.relativePath&&a.url===b.url&&a.posterPath===b.posterPath&&a.state===b.state&&a.duration===b.duration&&a.error===b.error&&JSON.stringify(a.verification)===JSON.stringify(b.verification)}
function preference<T>(key:string,fallback:T):T {try{const value=localStorage.getItem(`maviso.ui.${key}`);return value?JSON.parse(value) as T:fallback}catch{return fallback}}
const IMPORT_STAGE_LABELS:Record<string,string>={waiting:'等待选择或读取文件',checking:'检查文件',reading:'读取原文件',detecting:'识别格式',converting:'转换旧版 Word 文档',parsing:'提取文档结构', 'checking-references':'检查文内本地资源（不会联网抓取链接）',preserving:'保留原文件与来源',publishing:'保存本地整理稿',complete:'导入完成'};
export function Workspace(){
 const [history,setHistory]=useState<History>(),[saved,setSaved]=useState<Saved>(),[sectionId,setSectionId]=useState(''),[stage,setStage]=useState<'organize'|'generate'>('organize'),[settings,setSettings]=useState(false),[models,setModels]=useState<ModelsState>(emptyModels),[theme,setTheme]=useState<Theme>(()=>{const initial=window.maviso?window.mavisoInitialTheme:undefined;return initial==='dark'||initial==='light'?initial:preference<Theme>('theme','light')==='dark'?'dark':'light'}),[notice,setNotice]=useState(''),[busy,setBusy]=useState(''),[importStage,setImportStage]=useState('waiting'),[closingBusy,setClosingBusy]=useState(false),[exitPending,setExitPending]=useState<string>(),[folderPending,setFolderPending]=useState<{pathLabel:string;resolve:(accepted:boolean)=>void}>(),[textLossPending,setTextLossPending]=useState<{saveAs:boolean}>(),[tabs,setTabs]=useState<Tab[]>([]),[activeTab,setActiveTab]=useState('discover'),[addMenu,setAddMenu]=useState(false),[saveMenuOpen,setSaveMenuOpen]=useState(false),[leftWidth,setLeftWidth]=useState(()=>Math.min(420,Math.max(200,Number(preference('leftWidth',244))||244))),[rightWidth,setRightWidth]=useState(()=>Math.min(620,Math.max(280,Number(preference('rightWidth',364))||364))),[leftCollapsed,setLeftCollapsed]=useState(()=>window.innerWidth<1050),[rightCollapsed,setRightCollapsed]=useState(()=>window.innerWidth<740),[viewport,setViewport]=useState(window.innerWidth),[selectedText,setSelectedText]=useState(''),[generation,setGeneration]=useState<GenerationResult>(),[plan,setPlan]=useState<GenerationPlan>(),[generationContext,setGenerationContext]=useState<{request:GenerationRequest;connectionKey:string;completedAt:string}>(),[generationJob,setGenerationJob]=useState<string>(),[closePending,setClosePending]=useState<string>(),[original,setOriginal]=useState<OriginalFile>(),[originalPreview,setOriginalPreview]=useState<OriginalPreviewResult>(),[previewVisible,setPreviewVisible]=useState(false),[captureJobs,setCaptureJobs]=useState<CaptureJobs>({}),captureJobsRef=useRef<CaptureJobs>({}),[recovery,setRecovery]=useState<{documentRef:string;title:string;updatedAt:string}[]>([]),[recoveryVisible,setRecoveryVisible]=useState(false),[recoveryDisplayRefs,setRecoveryDisplayRefs]=useState<string[]>([]),[nativeHeader,setNativeHeader]=useState(false);
 const doc=history?.present,dirty=!!doc&&doc.version!==saved?.version,model=models.connections.find(c=>c.id===models.defaultId);const nativeAction=useRef<(action:string)=>void>(()=>{});const latest=useRef({doc,saved,sectionId});latest.current={doc,saved,sectionId};const textLossApproved=useRef<string|undefined>(undefined);const report=useCallback((m:string)=>setNotice(m),[]);const {jobs,run,cancel,hasPendingStarts,getActiveJobs,getSlotJob}=useJobs(report);const currentJob=generationJob?jobs[generationJob]:undefined,generating=busy==='generate'||!!currentJob&&['queued','running'].includes(currentJob.status);const fileBusy=!!busy&&busy!=='generate';const flushCheckpoint=useCheckpoint(doc,saved?.documentRef,dirty,report);
 const brief=doc?.generationDraft??defaultBrief;
 const modelKey=JSON.stringify(model??null);
 const generationModelKey=useRef(modelKey);
 generationModelKey.current=modelKey;
 const generationStart=useRef<string|undefined>(undefined);
 const planRevision=useRef(0);
 function editPlan(next:GenerationPlan){planRevision.current++;setPlan(next)}
 const generationRequest=generationContext?.request;
 const generationStale=!!generationRequest&&(doc?.id!==generationRequest.snapshot.id||doc.version!==generationRequest.snapshot.version||
  generationContext?.connectionKey!==modelKey||JSON.stringify(effectiveBrief(brief,doc))!==JSON.stringify(generationRequest.brief));
 function setBrief(next:GenerationBrief){change(d=>{d.generationDraft=next});}
 const [quotePending,setQuotePending]=useState<{quote:CapturedQuote;documentId:string;sectionId:string}>();
 const activeBrowser=useRef('');activeBrowser.current=activeTab;
 const previewLease=useRef<OriginalPreviewResult|undefined>(undefined),previewDiscard=useRef<Promise<void>|undefined>(undefined),previewCreating=useRef(false);
 const fileOperationInFlight=useRef(false),closeProcessing=useRef<string|undefined>(undefined);
 const closeRequest=useRef<string|undefined>(undefined),openProgressRequest=useRef<string|undefined>(undefined),closeState=useRef({busy,jobs,dirty});closeState.current={busy,jobs,dirty};
 const change=useCallback((fn:(d:DocumentSnapshot)=>void)=>setHistory(h=>h?edit(h,fn):h),[]);
 const reloadModels=useCallback(async()=>{const m=await request<ModelsState>('models.list');setModels({...emptyModels,...m})},[]);
 const capabilitySlot=(id:string)=>`model-check-${id}`;
 function checkModelCapabilities(id:string){
   if(closeRequest.current)return;
   void run('model.check',{connectionId:id},undefined,capabilitySlot(id),(_result,job)=>{
     // Re-read the terminal record from the native worker. The host only persists its own bound job result.
     void request('tasks.get',{jobId:job.jobId}).then(reloadModels).catch(error=>report(messageOf(error)));
   }).catch(()=>{});
 }
 useEffect(()=>on<{theme:Theme}>('theme.changed',p=>{if(['light','dark'].includes(p.theme))setTheme(p.theme)}),[]);
 useEffect(()=>{if(!window.maviso)return;request<{theme?:Theme;nativeHeader?:boolean;recovery?:{documentRef:string;title:string;updatedAt:string}[];recoveryDismissedRefs?:string[]}>('host.ready').then(r=>{if(r?.theme)setTheme(r.theme);setNativeHeader(r?.nativeHeader===true);if(r?.recovery){setRecovery(r.recovery);const dismissed=new Set(Array.isArray(r.recoveryDismissedRefs)?r.recoveryDismissedRefs:[]),pending=r.recovery.filter(item=>!dismissed.has(item.documentRef));setRecoveryDisplayRefs((pending.length?pending:r.recovery).map(item=>item.documentRef));setRecoveryVisible(pending.length>0)}}).catch(e=>report(messageOf(e)));reloadModels().catch(e=>report(messageOf(e)));},[]);
 useEffect(()=>{document.documentElement.dataset.theme=theme;try{localStorage.setItem('maviso.ui.theme',JSON.stringify(theme))}catch{}},[theme]);
 useEffect(()=>{try{localStorage.setItem('maviso.ui.leftWidth',JSON.stringify(leftWidth));localStorage.setItem('maviso.ui.rightWidth',JSON.stringify(rightWidth))}catch{}},[leftWidth,rightWidth]);

 useEffect(()=>{const listener=()=>setViewport(window.innerWidth);window.addEventListener('resize',listener);const off=on('host.resize',listener);return()=>{window.removeEventListener('resize',listener);off()}},[]);
 useEffect(()=>{if(viewport<1050)setLeftCollapsed(true);if(viewport<740)setRightCollapsed(true)},[viewport<1050,viewport<740]);
 useEffect(()=>{if(doc&&!doc.sections.some(s=>s.id===sectionId))setSectionId(doc.sections[0]?.id??'')},[doc,sectionId]);
 useEffect(()=>{setSaveMenuOpen(false)},[doc?.id,stage,previewVisible]);
 const queueQuote=useCallback((quote:CapturedQuote,tabId:string)=>{
  if(activeBrowser.current!==tabId)return;
  const current=latest.current;
  if(!current.doc||!current.doc.sections.some(section=>section.id===current.sectionId)){report('请先打开整理稿并选择目标章节。');return;}
  setQuotePending({quote,documentId:current.doc.id,sectionId:current.sectionId});
 },[report]);
 useEffect(()=>on<CapturedQuote&{tabId:string}>('browser.quote',q=>queueQuote(q,q.tabId)),[queueQuote]);
 function applyQuote(){
  if(!quotePending)return;
  const {quote,documentId,sectionId}=quotePending;
  if(latest.current.doc?.id!==documentId||!latest.current.doc.sections.some(section=>section.id===sectionId)){
   setQuotePending(undefined);report('目标章节已改变，请重新选择网页文字。');return;
  }
  setHistory(h=>h?.present.id===documentId?edit(h,d=>insertQuote(d,sectionId,quote)):h);
  setQuotePending(undefined);report('已插入原文摘录并保留来源。');
 }
 useEffect(()=>on<{tabId:string;url?:string;title?:string;status?:'loading'|'loaded'|'failed';loading?:boolean;canGoBack?:boolean;canGoForward?:boolean;navigationGeneration?:number}>('browser.state',p=>setTabs(ts=>ts.map(t=>t.kind==='browser'&&t.id===p.tabId?{...t,...p,draft:p.url??t.draft,error:p.status==='loaded'?undefined:t.error,...(p.status==='loading'?{reader:undefined,reading:false}:{})}:t))),[]);
 useEffect(()=>on<{tabId:string;message?:string;error?:string}>('browser.failed',p=>setTabs(ts=>ts.map(t=>t.kind==='browser'&&t.id===p.tabId?{...t,error:p.message??p.error??'网页载入失败'}:t))),[]);
 useEffect(()=>on<{message:string}>('host.error',p=>report(p.message)),[]);
 useEffect(()=>on<{documentRef:string;message:string}>('document.recoveryFailed',p=>{if(p.documentRef===latest.current.saved?.documentRef)report(p.message)}),[report]);
 useEffect(()=>on<{requestId:string;stage:string}>('document.progress',p=>{if(p.requestId===openProgressRequest.current&&['checking','reading','detecting','converting','parsing','checking-references','preserving','publishing','complete'].includes(p.stage))setImportStage(p.stage)}),[]);
 async function checkpointCurrentDraft(){
  for(let attempt=0;attempt<3;attempt++){
   flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});const current=latest.current;
   if(!current.doc||!current.saved)return;
   const protectedDocument={id:current.doc.id,version:current.doc.version};
   if(current.doc.version===current.saved.version)return protectedDocument;
   await flushCheckpoint(current.doc,current.saved.documentRef);
   flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});
   if(current.doc.id===latest.current.doc?.id&&current.doc.version===latest.current.doc?.version)return protectedDocument;
  }
  throw new Error('文档仍在编辑，请稍后重试。');
 }
 async function dismissRecovery(){const refs=Array.from(new Set(recoveryDisplayRefs));if(!refs.length){setRecoveryVisible(false);return;}try{await request<{refs:string[]}>('host.recoveryDismissedRefs.add',{refs});setRecoveryVisible(false);}catch(e){report(`稍后查看状态未能保存；恢复稿仍保持打开：${messageOf(e)}`)}}
 function rememberRecovery(current=latest.current){
  if(current.doc&&current.saved&&current.doc.version!==current.saved.version){const item={documentRef:current.saved.documentRef,title:current.doc.title,updatedAt:new Date().toISOString()};setRecovery(items=>[item,...items.filter(old=>old.documentRef!==item.documentRef)]);}
 }
 async function cancelRunningJobs(){
  for(const job of getActiveJobs()){
   await cancel(job.jobId);
   const actual=await request<JobRecord>('tasks.get',{jobId:job.jobId});
   if(['queued','running'].includes(actual.status))throw new Error('任务取消尚未确认，窗口已保留。');
  }
 }
 async function finishNativeClose(requestId:string,decision:'save'|'keep'|'cancel'){
  if(closeRequest.current!==requestId)return;
  if(decision==='cancel'){
   setClosingBusy(false);if(closeProcessing.current===requestId)closeProcessing.current=undefined;
   try{await request('host.closeReady',{requestId,approved:false});closeRequest.current=undefined;setExitPending(undefined);}catch(e){report(messageOf(e));}
   return;
  }
  if(closeProcessing.current===requestId)return;
  closeProcessing.current=requestId;
  try{
   if(hasPendingStarts())throw new Error('当前任务正在启动，请稍后重试退出。');
   if(fileOperationInFlight.current||previewCreating.current||(closeState.current.busy&&closeState.current.busy!=='generate'))throw new Error('请先完成或取消当前文件操作，再退出。');
   flushSync(()=>setClosingBusy(true));
   await cancelRunningJobs();
   let protectedDocument:{id:string;version:number}|undefined;
   if(decision==='save'){
    flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});
    const beforeSave=latest.current.doc;
    if(!await save(undefined,false,false,requestId)){setClosingBusy(false);return;}
    if(beforeSave)protectedDocument={id:beforeSave.id,version:beforeSave.version};
   }else{
    protectedDocument=await checkpointCurrentDraft();
    rememberRecovery();
   }
   await cleanupPreviewForClose();
   if(closeRequest.current!==requestId)return;
   flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});
   const current=latest.current.doc;
   if(current?.id!==protectedDocument?.id||current?.version!==protectedDocument?.version)throw new Error('文档已有新更改，请重新保存或保留恢复稿后退出。');
   if(hasPendingStarts()||getActiveJobs().length||fileOperationInFlight.current||previewCreating.current)throw new Error('仍有操作未完成，请稍后重试退出。');
   const acknowledgement=await request<{applied:boolean}>('host.closeReady',{requestId,approved:true});
   if(!acknowledgement?.applied)throw new Error('原生关闭尚未确认，请重试。');
   closeRequest.current=undefined;setExitPending(undefined);setClosingBusy(false);
  }catch(e){if(closeRequest.current===requestId){setClosingBusy(false);setExitPending(requestId);report(`退出处理未完成，窗口已保留：${messageOf(e)}`)}}
  finally{if(closeProcessing.current===requestId)closeProcessing.current=undefined;}
 }
 useEffect(()=>on<{requestId:string}>('host.closeRequested',payload=>{void(async()=>{
  if(closeRequest.current){if(closeRequest.current!==payload.requestId)await request('host.closeReady',{requestId:payload.requestId,approved:false}).catch(()=>{});return;}
  closeRequest.current=payload.requestId;
  if(hasPendingStarts()){report('当前任务正在启动，请稍后取消任务或重试退出。');await finishNativeClose(payload.requestId,'cancel');return;}
  if(fileOperationInFlight.current||previewCreating.current||(closeState.current.busy&&closeState.current.busy!=='generate')){report('请先完成或取消当前文件操作，再退出。');await finishNativeClose(payload.requestId,'cancel');return;}
  if(closeState.current.dirty){setExitPending(payload.requestId);return;}
  await finishNativeClose(payload.requestId,'keep');
 })()}),[flushCheckpoint,report]);

 useEffect(()=>{
  const current=latest.current.doc;if(!current)return;
  const updates=Object.entries(captureJobs).flatMap(([assetId,task])=>{
   const job=jobs[task.jobId],asset=current.media.find(m=>m.id===assetId);
   if(!job||!asset||task.documentId!==current.id||!sameCaptureIdentity(asset,task)||job.status==='succeeded')return [];
   const state=captureState(job);return state?[{assetId,task,job,state,error:job.error?.message}]:[];
  });
  if(!updates.length)return;
  setHistory(h=>{
   if(!h||h.present.id!==current.id||latest.current.doc?.id!==current.id)return h;
   const changed=updates.filter(update=>{
    const latestTask=captureJobsRef.current[update.assetId];
    if(!latestTask||latestTask.jobId!==update.task.jobId||latestTask.documentId!==current.id||!sameCaptureIdentity(h.present.media.find(m=>m.id===update.assetId),latestTask))return false;
    const asset=h.present.media.find(m=>m.id===update.assetId);if(!asset)return false;
    if(update.job.status==='queued'||update.job.status==='running'){
     const active=getActiveJobs().find(job=>job.jobId===update.job.jobId);
     if(!active||active.status!==update.job.status)return false;
     const activeState=captureState(active);if(!activeState)return false;
     update.state=activeState;update.error=active.error?.message;
    }else if(update.job.status!=='failed'&&update.job.status!=='cancelled')return false;
    return asset.state!==update.state||asset.error!==update.error;
   });
   if(!changed.length)return h;
   return edit(h,d=>{for(const update of changed){const asset=d.media.find(m=>m.id===update.assetId);if(asset){asset.state=update.state;asset.error=update.error}}});
  });
 },[jobs,captureJobs,getActiveJobs]);
 useEffect(()=>{if(!exitPending&&!folderPending&&!closePending)return;const previous=document.activeElement as HTMLElement|null;const dialog=document.querySelector<HTMLElement>('[role=dialog]');dialog?.querySelector<HTMLButtonElement>('button')?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(exitPending)void finishNativeClose(exitPending,'cancel');if(folderPending)void resolveFolderChange('cancel');setClosePending(undefined)}if(e.key==='Tab'&&dialog){const buttons=Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));const first=buttons[0],last=buttons.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);previous?.focus?.()}},[exitPending,folderPending,closePending]);
 useEffect(()=>{const select=()=>{const s=window.getSelection(),root=document.querySelector('[data-testid="document-editor"]');if(s?.rangeCount&&root?.contains(s.anchorNode)&&s.toString().trim())setSelectedText(s.toString())};document.addEventListener('selectionchange',select);return()=>document.removeEventListener('selectionchange',select)},[]);
 function switchTheme(next:Theme){setTheme(next);if(window.maviso)request('theme.set',{theme:next}).catch(e=>report(messageOf(e)))}
 function stageTo(next:'organize'|'generate'){setStage(next);if(next==='generate'){setPreviewVisible(false);setActiveTab('brief');setRightCollapsed(false)}else if(activeTab==='brief')setActiveTab('discover')}
 async function discardCurrentPreview():Promise<void>{
  if(previewDiscard.current)return previewDiscard.current;
  const previous=previewLease.current;if(!previous)return;
  const operation=(async()=>{
   const result=await request<{discarded:boolean}>('files.preview.discard',{previewRef:previous.previewRef});
   if(result?.discarded!==true)throw new Error('原件预览清理尚未确认。');
   if(previewLease.current?.previewRef===previous.previewRef){previewLease.current=undefined;setOriginalPreview(undefined);setPreviewVisible(false);}
  })();
  previewDiscard.current=operation;
  try{await operation}finally{if(previewDiscard.current===operation)previewDiscard.current=undefined}
 }
 async function cleanupPreviewForClose(){
  // Preview cleanup must not bypass a failed Save/checkpoint, or permanently
  // veto an otherwise approved close. Native ownership survives this deadline.
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([discardCurrentPreview(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('原件预览清理超时。')),1500)})])}
  catch(error){report(`临时预览清理尚未确认；整理稿不受影响。${messageOf(error)}`)}
  finally{clearTimeout(timer)}
 }
 async function createOriginalPreview(source:{fileRef?:string;documentRef?:string;relativePath?:string;pathLabel:string}):Promise<boolean>{
  if(previewCreating.current||closeRequest.current)return false;
  previewCreating.current=true;setBusy('preview');
  try{
   const params=source.fileRef?{fileRef:source.fileRef}:source.documentRef&&source.relativePath?{documentRef:source.documentRef,relativePath:source.relativePath}:undefined;
   if(!params)throw new Error('原件预览授权无效。');
   // Release the previous lease before allocating another: failed cleanup must
   // never strand a newly created preview whose reference has not been adopted.
   await discardCurrentPreview();
   const result=await request<OriginalPreviewResult|null>('files.preview',params);if(!result)return false;
   previewLease.current=result;setOriginalPreview(result);setPreviewVisible(true);return true;
  }catch(error){report(`原件版式预览未完成；当前编辑内容是提取后的整理稿，版式和分页可能有差异。${messageOf(error)}`);return false}
  finally{previewCreating.current=false;setBusy('')}
 }
 async function openOriginalPreview(file=original){
  if(!file||fileBusy)return;
  try{await checkpointCurrentDraft();rememberRecovery();
   if(previewLease.current){setPreviewVisible(true);return;}
   if(file.extension==='doc'&&file.sourcePreview&&saved)await createOriginalPreview({documentRef:saved.documentRef,relativePath:file.sourcePreview,pathLabel:`${file.pathLabel} · 原稿转换预览`});
   else await createOriginalPreview({fileRef:file.ref,pathLabel:file.pathLabel});
  }catch(error){report(`打开原件预览前未能保存当前恢复稿：${messageOf(error)}`)}
 }
 async function openDocument(kind:'open'|'new'|'recover',recoveryRef?:string,fileRef?:string,pastedText?:string){
  if(closeRequest.current){report('正在处理退出，请先继续编辑再打开文档。');return;}
  if(fileBusy||fileOperationInFlight.current)return;fileOperationInFlight.current=true;flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});setBusy(kind);
  try{
   await checkpointCurrentDraft();const current=latest.current;rememberRecovery(current);
   const requestId=kind==='open'?crypto.randomUUID():undefined;if(requestId){openProgressRequest.current=requestId;setImportStage('waiting');}
   const method=kind==='new'?'document.new':kind==='recover'?'document.recover':'document.open';
   const params:Record<string,unknown>=kind==='new'?{title:'未命名整理稿'}:kind==='recover'?{documentRef:recoveryRef}:{...(fileRef?{fileRef}:{}),...(requestId?{requestId}:{})};
   const opened=await request<OpenResult>(method,params);
   if(opened?.previewSource){await createOriginalPreview(opened.previewSource);return;}
   if(!opened?.snapshot)return;assertDocument(opened.snapshot);
   if(previewLease.current)await discardCurrentPreview();
   // The previous editor may have changed while import/conversion was pending.
   await checkpointCurrentDraft();rememberRecovery();
   const sourceLabel=opened.sourceLabel??opened.pathLabel,extension=sourceLabel.includes('.')?sourceLabel.split('.').at(-1)!.toLowerCase():'';
   const file=opened.fileRef?{ref:opened.fileRef,pathLabel:sourceLabel,extension,sourcePreview:opened.import?.sourcePreview}:undefined;
   const initialHistory=createHistory(kind==='recover'?{...opened.snapshot,version:opened.snapshot.version+1}:opened.snapshot);
   const importedHistory=pastedText===undefined?initialHistory:edit(initialHistory,draft=>{
    const html=escapeHTML(pastedText).replace(/\r\n?|\n/g,'<br>');
    draft.sections[0].blocks.push({id:crypto.randomUUID(),kind:'paragraph',html:`<p>${html}</p>`});
   });
   setOriginal(file);setHistory(importedHistory);setSaved({...opened,pathLabel:sourceLabel,version:opened.snapshot.version});setSectionId(opened.snapshot.sections[0]?.id??'');setGeneration(undefined);setPlan(undefined);setGenerationContext(undefined);setGenerationJob(undefined);generationStart.current=undefined;planRevision.current++;setSelectedText('');setStage('organize');setActiveTab('discover');setTabs(ts=>ts.filter(t=>t.kind==='browser'));setNotice('');
   if(file&&file.extension==='docx'&&file.ref)await createOriginalPreview({fileRef:file.ref,pathLabel:file.pathLabel});
   else if(file&&file.extension==='doc'&&file.sourcePreview)await createOriginalPreview({documentRef:opened.documentRef,relativePath:file.sourcePreview,pathLabel:`${file.pathLabel} · 原稿转换预览`});
   else if(file&&['doc','docx'].includes(file.extension))report('原件版式预览不可用；当前显示为提取后的整理稿，分页和部分版式可能不同。原文件保持不变。');
   if(kind==='recover'&&recoveryRef){setRecovery(items=>items.filter(item=>item.documentRef!==recoveryRef));setRecoveryDisplayRefs(refs=>refs.filter(ref=>ref!==recoveryRef));setRecoveryVisible(false);try{await request<{refs:string[]}>('host.recoveryDismissedRefs.remove',{refs:[recoveryRef]})}catch(e){report(`恢复已打开，但稍后提示状态未更新：${messageOf(e)}`)}}
  }catch(e){report(messageOf(e))}finally{fileOperationInFlight.current=false;openProgressRequest.current=undefined;setImportStage('waiting');setBusy('');}
 }

 useEffect(()=>{
  const stop=on<{kind:string;ref:string}>('host.fileDropped',drop=>{
   if(settings||folderPending||exitPending||!(drop?.kind==='document'||drop?.kind==='preview')||typeof drop.ref!=='string')return;
   void openDocument('open',undefined,drop.ref);
  });
  function pasteDraft(event:ClipboardEvent){
   if(!event.isTrusted||event.defaultPrevented||doc||settings||stage!=='organize'||previewVisible||fileBusy||folderPending||exitPending)return;
   if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,[contenteditable="true"]'))return;
   const text=event.clipboardData?.getData('text/plain');
   if(!text?.trim())return;
   event.preventDefault();
   if(text.length>200_000){report('剪贴板文本过长。请保存为 TXT 后导入。');return;}
   void openDocument('new',undefined,undefined,text);
  }
  window.addEventListener('paste',pasteDraft);
  return()=>{stop();window.removeEventListener('paste',pasteDraft)};
 },[doc,settings,stage,previewVisible,fileBusy,folderPending,exitPending]);

 async function confirmFolderChange(pathLabel:string):Promise<boolean>{
  if(settings||folderPending||exitPending||closeRequest.current)return false;
  const current=latest.current;
  if(!current.doc||current.doc.version===current.saved?.version)return true;
  if(fileBusy){report('请先完成当前文件操作，再切换文件夹。');return false;}
  return new Promise(resolve=>setFolderPending({pathLabel,resolve}));
 }
 async function resolveFolderChange(decision:'save'|'keep'|'cancel'){
  const pending=folderPending;if(!pending)return;
  if(decision==='cancel'){pending.resolve(false);setFolderPending(undefined);return;}
  try{
   if(decision==='save'){if(!await save())return;}
   else{await checkpointCurrentDraft();rememberRecovery();}
   pending.resolve(true);setFolderPending(undefined);
  }catch(e){report(`文件夹切换未继续，当前恢复稿仍保留：${messageOf(e)}`)}
 }
 async function save(format?:'html'|'md'|'txt',saveAs=false,allowTextLoss=false,closingRequestId?:string):Promise<boolean>{if(closeRequest.current&&closingRequestId!==closeRequest.current){report('正在处理退出，请先继续编辑再保存。');return false;}flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});const c=latest.current;if(!c.doc||!c.saved||fileBusy||fileOperationInFlight.current)return false;fileOperationInFlight.current=true;setBusy('save');const snapshot=structuredClone(c.doc);const outputFormat=format??(/\.txt$/i.test(c.saved.pathLabel)?'txt':/\.(md|markdown)$/i.test(c.saved.pathLabel)?'md':'html'),approvalKey=`${snapshot.id}:${snapshot.version}`,confirmedTextLoss=allowTextLoss||textLossApproved.current===approvalKey;try{const result=await request<Omit<Saved,'version'>|null>('document.save',{documentRef:c.saved.documentRef,snapshot,format:outputFormat,saveAs,allowTextLoss:confirmedTextLoss,expectedHash:saveAs?undefined:c.saved.sha256});if(!result)return false;const current=latest.current;if(current.doc?.id===snapshot.id)setSaved({...result,version:snapshot.version});if(current.doc?.id!==snapshot.id||current.doc.version!==snapshot.version){report('保存已完成，但文档又有新更改；请再次保存后再关闭。');return false;}if(outputFormat==='txt'&&confirmedTextLoss)textLossApproved.current=approvalKey;setRecovery(items=>items.filter(old=>old.documentRef!==result.documentRef));try{await request<{refs:string[]}>('host.recoveryDismissedRefs.remove',{refs:[result.documentRef]})}catch(e){report(`已保存到 ${result.pathLabel}，但恢复提示状态未更新：${messageOf(e)}`);return true;}report(`已保存到 ${result.pathLabel}`);return true}catch(e){if(outputFormat==='txt'&&!confirmedTextLoss&&(e as {code?:string})?.code==='text_loss_confirmation_required'){setTextLossPending({saveAs});return false;}report(messageOf(e));return false}finally{fileOperationInFlight.current=false;setBusy('')}}
 async function resolveTextLoss(confirmed:boolean){const pending=textLossPending;setTextLossPending(undefined);if(!confirmed||!pending)return;const savedText=await save('txt',false,true,exitPending);if(!savedText)return;if(exitPending)await finishNativeClose(exitPending,'save');else if(folderPending){folderPending.resolve(true);setFolderPending(undefined)}}
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(!(e.metaKey||e.ctrlKey))return;if(e.key.toLowerCase()==='s'){e.preventDefault();void save(undefined,e.shiftKey)}if(e.key.toLowerCase()==='z'&&!settings&&!e.isComposing){const editor=document.querySelector('[data-testid="document-editor"]');if(!(e.target instanceof Node)||!editor?.contains(e.target))return;e.preventDefault();(document.activeElement as HTMLElement)?.blur();setHistory(h=>h?(e.shiftKey?redo(h):undo(h)):h)}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[settings,fileBusy]);
 const configure=()=>{setSettings(true);setAddMenu(false)};
 const updateTab=(id:string,partial:Partial<Tab>)=>setTabs(ts=>ts.map(t=>t.id===id?{...t,...partial} as Tab:t));
 function newBrowser(url=''){if(url){const validated=browserURL(url);if(!validated){report('只允许打开有效的 HTTP 或 HTTPS 网页。');return;}url=validated;}const id=crypto.randomUUID();setTabs(ts=>[...ts,{id,kind:'browser',title:'新网页',url,draft:url}]);setActiveTab(id);setRightCollapsed(false);setAddMenu(false);if(url)request('browser.navigate',{tabId:id,url}).catch(e=>{updateTab(id,{error:messageOf(e)});report(messageOf(e))})}
 function newChat(){const id=crypto.randomUUID();setTabs(ts=>[...ts,{id,kind:'chat',title:`对话 ${ts.filter(t=>t.kind==='chat').length+1}`,draft:'',scope:'section',messages:[]}]);setActiveTab(id);setRightCollapsed(false);setAddMenu(false)}
 async function closeTab(id:string,confirmed=false){
  if(hasPendingStarts(id)){report('对话任务正在启动，请稍后取消任务后再关闭。');return;}
  const tab=tabs.find(t=>t.id===id),owned=getSlotJob(id),jobId=owned?.jobId??(tab?.kind==='chat'?tab.jobId:undefined),active=owned??(jobId?jobs[jobId]:undefined);
  if(tab?.kind==='chat'&&jobId&&active&&['queued','running'].includes(active.status)&&!confirmed){setClosePending(id);return;}
  if(tab?.kind==='chat'&&jobId&&confirmed){await cancel(jobId);try{const actual=await request<JobRecord>('tasks.get',{jobId});if(['queued','running'].includes(actual.status)){report('取消尚未确认，已保留对话。');return;}}catch(e){report(messageOf(e));return;}}
  if(tab?.kind==='browser')try{await request('browser.close',{tabId:id})}catch(e){report(messageOf(e));return;}
  setTabs(ts=>ts.filter(t=>t.id!==id));if(activeTab===id)setActiveTab('discover');setClosePending(undefined);
 }
 async function runForDocument(kind:string,input:unknown,ref:string|undefined,slot:string,done:(result:unknown,job:JobRecord)=>void,onAccepted?:(job:JobRecord,documentId:string|undefined)=>void){if(closeRequest.current)throw new Error('正在处理退出，请先继续编辑再启动任务。');const id=latest.current.doc?.id;return run(kind,input,ref,slot,(result,job)=>{if(latest.current.doc?.id!==id){report('任务已完成，但整理稿已切换。结果未应用到新文档。');return;}done(result,job)},job=>onAccepted?.(job,id))}
 function adoptMedia(id:string,replaceBlockId?:string){
  const current=latest.current,section=current.doc?.sections.find(item=>item.id===current.sectionId);
  if(!section)return;
  if(section.blocks.some(block=>block.mediaId===id&&block.id!==replaceBlockId)){report('本节已采用该资料。');return;}
  change(d=>{
   if(replaceBlockId){
    const block=d.sections.flatMap(item=>item.blocks).find(item=>item.id===replaceBlockId),media=d.media.find(item=>item.id===id);
    if(block&&media){block.mediaId=media.id;block.sourceId=media.sourceId;block.kind=media.kind==='web'?'quote':media.kind;}
   }else insertMedia(d,section.id,id);
  });
 }
 function collectResource(r:Resource,insert=false){
  const current=latest.current,section=current.doc?.sections.find(item=>item.id===current.sectionId);
  const existing=current.doc?.media.find(item=>item.url===r.url&&item.captureURL===r.captureURL);
  if(!current.doc)return;
  if(existing){if(insert)adoptMedia(existing.id);return;}
  change(d=>{
   let media=d.media.find(item=>item.url===r.url&&item.captureURL===r.captureURL);
   if(!media){
    const sourceId=crypto.randomUUID();
    d.sources.push({id:sourceId,title:r.title,url:r.url,capturedAt:new Date().toISOString()});
    media={id:crypto.randomUUID(),kind:r.kind,title:r.title,sourceId,url:r.url,captureURL:r.captureURL,summary:r.summary,state:'link_only',duration:r.duration};
    d.media.push(media);
   }
   if(insert&&section)insertMedia(d,section.id,media.id);
  });
 }
 function setVideoRange(id:string,range:MediaAsset['videoRange']){
  const item=latest.current.doc?.media.find(asset=>asset.id===id);
  if(item?.kind!=='video'||range&&!validVideoRange(range,item.duration))return;
  change(d=>{
   const asset=d.media.find(media=>media.id===id);
   if(asset?.kind==='video'&&(!range||validVideoRange(range,asset.duration)))asset.videoRange=range;
  });
 }
 function deleteMedia(id:string){
  const current=latest.current.doc;
  if(!current||mediaUseCount(current,id)>0){report('此资料仍在正文中使用，请先移除相关引用。');return;}
  change(d=>{
   if(mediaUseCount(d,id)>0)return;
   d.media=d.media.filter(item=>item.id!==id);
  });
 }
 async function importMedia(){if(closeRequest.current){report('正在处理退出，请先继续编辑再导入媒体。');return;}const current=latest.current;if(!current.saved||!current.doc||fileBusy||fileOperationInFlight.current)return;fileOperationInFlight.current=true;setBusy('media');try{const result=await request<{media:MediaAsset[];sources:SourceRef[]}|null>('media.import',{documentRef:current.saved.documentRef});if(!result)return;if(latest.current.doc?.id!==current.doc.id)return;change(d=>{
  for(const media of result.media){
   if(d.media.some(item=>item.id===media.id||!!media.relativePath&&item.kind===media.kind&&item.relativePath===media.relativePath))continue;
   const source=result.sources.find(item=>item.id===media.sourceId);
   if(source&&!d.sources.some(item=>item.id===source.id))d.sources.push(source);
   d.media.push(media);
  }
 })}catch(e){report(messageOf(e))}finally{fileOperationInFlight.current=false;setBusy('')}}
 function recordCaptureJob(asset:MediaAsset,documentId:string|undefined,job:JobRecord){
  const current=latest.current;if(!documentId||current.doc?.id!==documentId||!sameCaptureIdentity(current.doc.media.find(m=>m.id===asset.id),{...asset,jobId:job.jobId,documentId}))return;
  const task:CaptureJob={jobId:job.jobId,documentId,kind:asset.kind,url:asset.url,captureURL:asset.captureURL,sourceId:asset.sourceId};
  captureJobsRef.current={...captureJobsRef.current,[asset.id]:task};setCaptureJobs(captureJobsRef.current);
 }
 async function captureMedia(asset:MediaAsset){const current=latest.current;if(!current.saved||!current.doc)return;const documentId=current.doc.id;try{await runForDocument('media.capture',{assetId:asset.id,url:asset.captureURL??asset.url,kind:asset.kind,title:asset.title,sourceId:asset.sourceId},current.saved.documentRef,`capture-${asset.id}`,(value,job)=>{const result=value as {media:MediaAsset;sources?:SourceRef[]};if(!result.media?.id)throw new Error('媒体获取结果格式无效。');setHistory(h=>{if(!h||h.present.id!==documentId||latest.current.doc?.id!==documentId)return h;const task=captureJobsRef.current[asset.id],existing=h.present.media.find(m=>m.id===asset.id);if(!task||!existing||task.jobId!==job.jobId||task.documentId!==documentId||!sameCaptureIdentity(existing,task))return h;const media={...existing,...result.media,id:asset.id,kind:existing.kind,title:existing.title,summary:existing.summary,url:existing.url,sourceId:existing.sourceId};const sources=(result.sources??[]).filter(source=>!h.present.sources.some(item=>item.id===source.id));if(!sources.length&&sameMediaAsset(existing,media))return h;return edit(h,d=>{for(const source of sources)d.sources.push(source);const index=d.media.findIndex(m=>m.id===asset.id);if(index>=0)d.media[index]=media})})},job=>recordCaptureJob(asset,documentId,job))}catch{}}
 async function importReference(){
  if(closeRequest.current||fileOperationInFlight.current||fileBusy||generating)return;
  const {doc,saved}=latest.current;
  if(!doc||!saved)return;
  fileOperationInFlight.current=true;
  setBusy('media');
  try{
   const result=await request<{media:MediaAsset[];sources:SourceRef[]}|null>('media.import',{documentRef:saved.documentRef,referenceImage:true});
   if(!result||latest.current.doc?.id!==doc.id)return;
   const candidate=result.media[0];
   if(result.media.length!==1||!candidate||!visualReferences({...doc,media:[candidate]}).length)throw new Error('图像未通过解码检查，未更改视觉参考。');
   change(d=>{
    const matched=d.media.find(item=>item.relativePath===candidate.relativePath&&visualReferences({...d,media:[item]}).length);
    if(!matched){
     for(const source of result.sources)if(!d.sources.some(item=>item.id===source.id))d.sources.push(source);
     d.media.push(candidate);
    }
    d.generationDraft={...(d.generationDraft??defaultBrief),referenceImageIds:[matched?.id??candidate.id]};
   });
  }catch(error){report(messageOf(error))}
  finally{fileOperationInFlight.current=false;setBusy('')}
 }
 async function generate(fromPlan=false){
  flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});
  const {doc,saved}=latest.current;
  if(!doc||!saved||generating||fileBusy||generationStart.current)return;
  if(!models.defaultId&&!fromPlan){configure();return;}
  if(fromPlan&&(!generationRequest||!plan||generationStale)){report('整理稿、生成要求或模型已变化，请按当前内容重新生成。');return;}
  const id=crypto.randomUUID(),connectionKey=generationModelKey.current;
  const requirements=effectiveBrief(doc.generationDraft??defaultBrief,doc);
  const req:GenerationRequest=fromPlan&&generationRequest
   ?{...generationRequest,id,plan:structuredClone(plan)}
   :{id,snapshot:selectedGenerationSnapshot(doc,requirements.referenceImageIds),brief:requirements,connectionId:models.defaultId!};
  const planRevisionAtStart=planRevision.current;
  generationStart.current=id;
  setBusy('generate');
  try{
   validateBrief(req.brief,req.snapshot);
   stageTo('generate');
   const job=await runForDocument('generate',req,saved.documentRef,'generation',(value,job)=>{
    const result=value as GenerationResult,base='outputs/'+req.id+'/';
    if(result?.requestId!==req.id||result.inputVersion!==req.snapshot.version||!result.plan||
     result.plan.pages.length!==req.brief.targetPages||!Array.isArray(result.previewPaths)||result.previewPaths.length!==result.plan.pages.length||
     !Array.isArray(result.outputs)||!result.outputs.some(output=>output.relativePath===base+'document.'+req.brief.format)||
     result.previewPaths.some(path=>!result.outputs.some(output=>output.relativePath===path&&output.kind==='preview'))){
     throw new Error('生成结果与本次任务不匹配。');
    }
    const current=latest.current;
    if(current.doc?.id!==doc.id||current.doc.version!==doc.version||generationModelKey.current!==connectionKey||
     JSON.stringify(effectiveBrief(current.doc.generationDraft??defaultBrief,current.doc))!==JSON.stringify(req.brief)){
     report('任务已结束。整理稿、要求或模型已有更新，请按当前内容重新生成。');
     return;
    }
    setGeneration(result);
    if(planRevision.current===planRevisionAtStart)setPlan(structuredClone(result.plan));
    else report('任务已结束；生成期间的规划修改已保留，请按修改后的规划重新生成。');
    setGenerationContext({request:req,connectionKey,completedAt:job.updatedAt});
   });
   if(job&&latest.current.doc?.id===doc.id)setGenerationJob(job.jobId);
  }catch(error){report(messageOf(error))}
  finally{
   if(generationStart.current===id)generationStart.current=undefined;
   setBusy(value=>value==='generate'?'':value);
  }
 }
 function sidebarResize(side:'left'|'right',handle:HTMLDivElement) {
  const grid=handle.parentElement;
  const left=grid?.firstElementChild,right=grid?.lastElementChild;
  if(!grid||grid.clientWidth<=700||!left||!right||(side==='left'?leftCollapsed:rightCollapsed))return;
  const leftVisible=left.getBoundingClientRect().width,rightVisible=right.getBoundingClientRect().width;
  const initial=side==='left'?leftVisible:rightVisible,other=side==='left'?rightVisible:leftVisible;
  const wanted=side==='left'?leftWidth:rightWidth,setWidth=side==='left'?setLeftWidth:setRightWidth;
  const viewport=grid.clientWidth;
  let last=initial;
  return (delta:number)=>{
   const next=clampWidth(side,initial+delta,viewport,other);
   if(next===last)return;
   last=next;
   setWidth(next===initial?wanted:next);
  };
 }
 function resize(side:'left'|'right',e:PointerEvent<HTMLDivElement>){
  const apply=sidebarResize(side,e.currentTarget);if(!apply)return;
  e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
  const start=e.clientX;
  const move=(event:globalThis.PointerEvent)=>apply((event.clientX-start)*(side==='left'?1:-1));
  const end=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end)};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);
 }
 function resizeWithKey(side:'left'|'right',e:ReactKeyboardEvent<HTMLDivElement>){
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
  const apply=sidebarResize(side,e.currentTarget);if(!apply)return;
  e.preventDefault();apply((e.key==='ArrowRight')===(side==='left')?16:-16);
 }
 const css={'--left-width':`${leftCollapsed?48:leftWidth}px`,'--right-width':`${rightCollapsed?48:rightWidth}px`,'--left-min-width':leftCollapsed?'48px':'200px'} as CSSProperties;
 nativeAction.current=(action:string)=>{if(!['new','open','primary','settings','stage.organize','stage.generate'].includes(action))return;flushSync(()=>{(document.activeElement as HTMLElement)?.blur?.()});switch(action){case 'new':setSettings(false);void openDocument('new');break;case 'open':setSettings(false);void openDocument('open');break;case 'primary':if(!settings){if(stage==='organize')void save();else if(canGenerate)void generate()}break;case 'settings':setSettings(value=>!value);setAddMenu(false);break;case 'stage.organize':setSettings(false);stageTo('organize');break;case 'stage.generate':setSettings(false);stageTo('generate');break;}};
 useEffect(()=>on<{action:string}>('host.action',event=>{if(event&&typeof event.action==='string')nativeAction.current(event.action)}),[]);
 const headerTitle=(doc?.title??'新的工作空间').slice(0,1000),canSave=Boolean(doc&&!fileBusy&&!settings),canGenerate=Boolean(doc&&!generating&&!fileBusy&&!settings&&briefReady(brief,doc));
 useEffect(()=>{if(!nativeHeader)return;const timer=setTimeout(()=>{request('host.state',{title:headerTitle,stage,dirty:Boolean(dirty),settings:Boolean(settings),canSave,canGenerate}).catch(e=>report(messageOf(e)))},100);return()=>clearTimeout(timer)},[nativeHeader,headerTitle,stage,dirty,settings,canSave,canGenerate,report]);
 const runningJobs=Object.values(jobs).filter(j=>['queued','running'].includes(j.status));
 return <><div inert={closingBusy} aria-busy={closingBusy} className={`app-shell ${settings?'settings-open':''} ${nativeHeader?'native-header':''}`} style={css}><header className="workspace-header" hidden={nativeHeader}><div className="current-document"><Icon name="file"/><span title={saved?.pathLabel??doc?.title}>{doc?.title??'新的工作空间'}</span>{dirty&&<span className="unsaved-dot" title="尚未保存"/>}</div>{settings?<div className="settings-breadcrumb">设置 / 模型配置</div>:<div className="stage-switch" aria-label="工作阶段"><button aria-pressed={stage==='organize'} onClick={()=>stageTo('organize')}><span>1</span>整理内容</button><button aria-pressed={stage==='generate'} onClick={()=>stageTo('generate')}><span>2</span>生成成品</button></div>}<div className="header-actions"><div className="theme-switch" aria-label="界面主题"><IconButton label="Light" icon="sun" aria-pressed={theme==='light'} onClick={()=>switchTheme('light')}/><IconButton label="Dark" icon="moon" aria-pressed={theme==='dark'} onClick={()=>switchTheme('dark')}/></div>{settings?<button className="button" onClick={()=>setSettings(false)}><Icon name="left"/>返回工作台</button>:<><IconButton label="模型配置" icon="settings" onClick={configure}/><button className="button header-import" disabled={fileBusy} onClick={()=>openDocument('open')}><Icon name="import"/>导入文档</button>{doc&&<button className="button primary" disabled={fileBusy||(stage==='generate'&&!canGenerate)} onClick={()=>stage==='organize'?save():generate()}>{stage==='organize'?'保存整理稿':'生成预览'}</button>}</>}</div></header>
 <div className="workspace-grid" hidden={settings} data-testid="workspace"><aside className={`left-sidebar ${leftCollapsed?'collapsed':''}`} aria-label="媒体与文件侧栏"><div className="sidebar-top"><span>文档资料</span><IconButton label={leftCollapsed?'展开左侧栏':'收起左侧栏'} icon={leftCollapsed?'right':'left'} onClick={()=>setLeftCollapsed(!leftCollapsed)}/></div><div className="sidebar-content" hidden={leftCollapsed}><Library key={doc?.id??'empty'} doc={doc} documentRef={saved?.documentRef} insert={adoptMedia} setVideoRange={setVideoRange} deleteMedia={deleteMedia} importMedia={importMedia} capture={captureMedia} openURL={newBrowser} report={report} openFile={entry=>openDocument('open',undefined,entry.ref)} previewFile={entry=>createOriginalPreview({fileRef:entry.ref,pathLabel:entry.name})} beforeFolderChange={confirmFolderChange}/></div>{leftCollapsed&&<div className="collapsed-rail"><IconButton label="展开媒体与文件" icon="image" onClick={()=>setLeftCollapsed(false)}/></div>}</aside><div role="separator" aria-label="调整左侧栏宽度" aria-orientation="vertical" aria-valuemin={200} aria-valuemax={420} aria-valuenow={leftWidth} tabIndex={leftCollapsed?-1:0} className="resize-handle left-resize" onPointerDown={e=>resize('left',e)} onKeyDown={e=>resizeWithKey('left',e)}/><main className="center-pane"><div className="editor-toolbar" hidden={previewVisible&&Boolean(originalPreview)}><div className="toolbar-label"><Icon name={stage==='organize'?'file':'layout'}/><span>{stage==='organize'?'整理稿':'生成工作区'}</span>{doc&&<small>V{doc.version}</small>}</div>{doc&&<>{original&&doc.originals.length>0&&<IconButton label="在系统中查看原文件" icon="file" onClick={()=>request('files.open',{ref:original.ref}).catch(e=>report(messageOf(e)))}/>}{original&&['doc','docx','pdf'].includes(original.extension)&&<IconButton label="原件版式预览" icon="file" onClick={()=>originalPreview?setPreviewVisible(true):void openOriginalPreview(original)}/>}<IconButton label="撤销" icon="undo" disabled={!history?.past.length} onClick={()=>{(document.activeElement as HTMLElement)?.blur();setHistory(h=>h?undo(h):h)}}/><IconButton label="重做" icon="redo" disabled={!history?.future.length} onClick={()=>{(document.activeElement as HTMLElement)?.blur();setHistory(h=>h?redo(h):h)}}/><details className="save-menu" open={saveMenuOpen} onToggle={event=>setSaveMenuOpen(event.currentTarget.open)}><summary>另存为</summary><div><p className="save-material-note">移动 HTML 或 Markdown 时，请一起移动同目录的素材和来源文件夹。</p><button onClick={()=>{setSaveMenuOpen(false);void save('html',true)}}>HTML · 混排素材稿</button><button onClick={()=>{setSaveMenuOpen(false);void save('md',true)}}>Markdown · 混排素材稿</button><button onClick={()=>{setSaveMenuOpen(false);void save('txt',true)}}>纯文本 TXT · 需确认损失</button></div></details></>}</div>{previewVisible&&originalPreview?<OriginalPreview previewRef={originalPreview.previewRef} pageCount={originalPreview.pageCount} pathLabel={originalPreview.pathLabel} onClose={()=>void discardCurrentPreview().catch(error=>report(`关闭原件预览未完成，可重试：${messageOf(error)}`))}/>:!doc?<><FormatToolbar/><div className="welcome"><div className="welcome-inner"><ModelHomeSetup models={models} reload={reloadModels} report={report} active={!settings}/><section className="home-import-card"><span className="eyebrow">工作台</span><h1>把资料整理成<br/>值得分享的内容。</h1><p>导入单份资料，保留来源结构，再开始整理。<br/>连接模型不是本地编辑的前提。</p><div className="home-import-actions"><button className="button primary large" disabled={fileBusy} onClick={()=>openDocument('open')}><Icon name="import"/>导入文档</button><button className="button large" onClick={()=>openDocument('new')} disabled={fileBusy}><Icon name="plus"/>新建空白稿</button></div><div className="welcome-secondary"><button onClick={()=>openDocument('open')} disabled={fileBusy}>打开已有整理稿</button></div><small>DOC · DOCX · Markdown · TXT · HTML · PDF（文字层）；PPTX 仅预览。<br/>可拖入文件或文件夹，也可按 ⌘V 将纯文本粘贴到新稿。</small></section></div></div></>:stage==='organize'?<Editor key={doc.id} doc={doc} documentRef={saved?.documentRef} sectionId={sectionId} setSectionId={setSectionId} change={change} adoptMedia={adoptMedia} openURL={newBrowser} report={report}/>:<PreviewPane key={generation?.requestId} result={generation} documentRef={saved?.documentRef} stale={generationStale} format={generationRequest?.brief.format} targetPages={generationRequest?.brief.targetPages} completedAt={generationContext?.completedAt} availableMedia={generationRequest?.snapshot.media} plan={plan} setPlan={editPlan} regenerate={()=>generate(true)} exportOutputs={()=>{if(generationStale||generating||!generation||JSON.stringify(plan)!==JSON.stringify(generation.plan))return;void request('outputs.save',{documentRef:saved?.documentRef,requestId:generation.requestId}).then(result=>{if(result===null||result===undefined)return;if(result&&typeof result==='object'&&'pathLabel' in result&&typeof result.pathLabel==='string')report(`已导出到 ${result.pathLabel}`);else if(result&&typeof result==='object'&&'cancelled' in result&&result.cancelled)return;else report('导出请求已返回，但未提供输出位置；请检查目标文件夹。')}).catch(e=>report(messageOf(e)))}} busy={generating}/>}</main><div role="separator" aria-label="调整右侧栏宽度" aria-orientation="vertical" aria-valuemin={280} aria-valuemax={620} aria-valuenow={rightWidth} tabIndex={rightCollapsed?-1:0} className="resize-handle right-resize" onPointerDown={e=>resize('right',e)} onKeyDown={e=>resizeWithKey('right',e)}/><aside className={`right-sidebar ${rightCollapsed?'collapsed':''}`} aria-label="右侧工作区"><div className="sidebar-top"><IconButton label={rightCollapsed?'展开右侧栏':'收起右侧栏'} icon={rightCollapsed?'left':'right'} onClick={()=>setRightCollapsed(!rightCollapsed)}/><span>工作区</span><div className="add-tab-wrap"><IconButton label="新增工作页" icon="plus" aria-expanded={addMenu} onClick={()=>{setRightCollapsed(false);setAddMenu(!addMenu)}}/>{addMenu&&<div className="popover-menu"><button onClick={()=>newBrowser()}><Icon name="web"/>新网页</button><button onClick={newChat}><Icon name="chat"/>新对话</button></div>}</div></div><div className="right-content" hidden={rightCollapsed}><div className="workspace-tabs" role="tablist" aria-label="右侧页签"><button role="tab" aria-selected={activeTab==='discover'} onClick={()=>setActiveTab('discover')}><Icon name="search"/><span>发现资料</span></button>{stage==='generate'&&<button role="tab" aria-selected={activeTab==='brief'} onClick={()=>setActiveTab('brief')}><Icon name="layout"/><span>生成要求</span></button>}{tabs.map(t=><div className={`workspace-tab ${activeTab===t.id?'selected':''}`} key={t.id}><button role="tab" aria-selected={activeTab===t.id} onClick={()=>setActiveTab(t.id)} title={t.title}><Icon name={t.kind==='chat'?'chat':'web'}/><span>{t.title}</span></button><IconButton label={`关闭 ${t.title}`} icon="close" onClick={()=>closeTab(t.id)}/></div>)}</div><div className="right-panels"><div className="right-panel" hidden={activeTab!=='discover'}><DiscoveryPane key={doc?.id??'empty'} doc={doc} documentRef={saved?.documentRef} sectionId={sectionId} selectedText={selectedText} connectionId={models.defaultId} configure={configure} run={runForDocument} jobs={jobs} cancel={cancel} collect={r=>collectResource(r)} insert={r=>collectResource(r,true)} openURL={newBrowser} collected={url=>doc?.media.some(m=>m.url===url&&!m.captureURL)??false}/></div><div className="right-panel" hidden={activeTab!=='brief'}><BriefPane doc={doc} documentRef={saved?.documentRef} brief={brief} setBrief={setBrief} importReference={()=>void importReference()} generate={()=>generate()} busy={generating} fileBusy={fileBusy} modelName={model?.name} configure={configure}/></div>{tabs.map(t=><div className="right-panel" key={t.id} hidden={activeTab!==t.id}>{t.kind==='browser'?<BrowserPane tab={t} visible={!closingBusy&&!settings&&!rightCollapsed&&activeTab===t.id&&!closePending&&!quotePending&&!addMenu&&!recoveryVisible} update={p=>updateTab(t.id,p)} quote={quote=>queueQuote(quote,t.id)} collect={resource=>collectResource(resource)} report={report}/>:<ChatPane tab={t} update={p=>updateTab(t.id,p)} doc={doc} documentRef={saved?.documentRef} sectionId={sectionId} selectedText={selectedText} connectionId={models.defaultId} modelName={model?.name} configure={configure} run={runForDocument} jobs={jobs} cancel={cancel} report={report}/>}</div>)}</div></div>{rightCollapsed&&<div className="collapsed-rail"><IconButton label="发现资料" icon="search" onClick={()=>{setActiveTab('discover');setRightCollapsed(false)}}/><IconButton label="新对话" icon="chat" onClick={newChat}/></div>}</aside></div><div className="settings-container" hidden={!settings}><ModelSettings models={models} reload={reloadModels} report={report} active={settings} capabilities={{start:checkModelCapabilities,activeJob:id=>getSlotJob(capabilitySlot(id)),cancel}}/></div><footer className="statusbar"><span className={`save-state ${dirty?'dirty':''} ${busy==='open'||busy==='preview'?'importing':''}`} role={busy==='open'||busy==='preview'?'status':undefined} aria-live={busy==='open'||busy==='preview'?'polite':undefined}><i/>{fileBusy?(busy==='open'?(IMPORT_STAGE_LABELS[importStage]??'正在导入…'):busy==='preview'?'正在生成原件版式预览…':busy==='save'?'正在保存…':'处理中…'):doc?(dirty?'有未保存更改':'已保存'):'准备就绪'}</span><span className="status-path" title={saved?.pathLabel}>{saved?.pathLabel??(!window.maviso?'浏览器开发预览 · 本地能力需原生应用':'本地工作区')}</span>{runningJobs.length>0&&<details className="task-tray"><summary>{runningJobs.length} 个任务运行中</summary><div>{runningJobs.map(j=><div key={j.jobId}><span>{j.kind} · {j.stage}</span><button onClick={()=>cancel(j.jobId)}>取消</button></div>)}</div></details>}{recovery.length>0&&!recoveryVisible&&<button className="status-recovery" onClick={()=>{setRecoveryDisplayRefs(recovery.map(item=>item.documentRef));setRecoveryVisible(true)}}>查看恢复稿（{recovery.length}）</button>}<button className="status-model" onClick={configure}>{model?.name??'未配置模型'}</button></footer>{recoveryVisible&&recovery.length>0&&<section className="recovery-banner" role="region" aria-label="未保存的恢复稿"><div className="recovery-banner-heading"><strong>发现未保存的恢复稿</strong><button className="text-button" aria-label="稍后查看恢复稿" onClick={dismissRecovery}>稍后</button></div>{recovery.filter(item=>recoveryDisplayRefs.includes(item.documentRef)).map(item=><div key={item.documentRef} data-recovery-ref={item.documentRef}><span title={item.updatedAt}>{item.title}</span><button className="button" data-recovery-action="restore" disabled={fileBusy} onClick={()=>openDocument('recover',item.documentRef)}>恢复整理稿</button><button className="text-button" data-recovery-action="discard" onClick={()=>void(async()=>{try{await request('document.discardRecovery',{documentRef:item.documentRef});setRecovery(items=>items.filter(r=>r.documentRef!==item.documentRef));const remaining=recoveryDisplayRefs.filter(ref=>ref!==item.documentRef);setRecoveryDisplayRefs(remaining);if(!remaining.length)setRecoveryVisible(false);try{await request<{refs:string[]}>('host.recoveryDismissedRefs.remove',{refs:[item.documentRef]})}catch(e){report(`恢复稿已丢弃，但稍后提示状态未更新：${messageOf(e)}`)}}catch(e){report(messageOf(e))}})()}>丢弃恢复稿</button></div>)}</section>}{notice&&<div className="notice" role="status"><Icon name="alert"/><span>{notice}</span><IconButton label="关闭提示" icon="close" onClick={()=>setNotice('')}/></div>}{(exitPending||folderPending)&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="draft-transition-title"><h2 id="draft-transition-title">{exitPending?'整理稿尚未保存':'切换文件夹前先处理未保存稿'}</h2><p>{exitPending?'退出前可保存，或只创建本地恢复稿；恢复稿不会写回原文件。':'切换到「'+folderPending?.pathLabel+'」前可保存，或只创建本地恢复稿；不会自动提交 AI 任务。对 DOC/DOCX 原件不会执行不安全的原格式覆盖。'}</p><div className="button-row"><button className="button primary" disabled={fileBusy} onClick={()=>exitPending?void finishNativeClose(exitPending,'save'):void resolveFolderChange('save')}>保存整理稿</button><button className="button" disabled={fileBusy} onClick={()=>exitPending?void finishNativeClose(exitPending,'keep'):void resolveFolderChange('keep')}>{exitPending?'关闭并保留恢复稿':'切换并保留恢复稿'}</button><button className="button" disabled={fileBusy} onClick={()=>exitPending?void finishNativeClose(exitPending,'cancel'):void resolveFolderChange('cancel')}>{exitPending?'继续编辑':'留在当前文件夹'}</button></div></div></div>}{quotePending&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="quote-dialog-title">
  <h2 id="quote-dialog-title">引用网页原文</h2><p>{quotePending.quote.title}</p>
  <blockquote className="quote-preview">{quotePending.quote.text}</blockquote>
  <label>目标章节 <select value={quotePending.sectionId} onChange={e=>setQuotePending({...quotePending,sectionId:e.target.value})}>
    {doc?.id===quotePending.documentId&&doc.sections.map(section=><option key={section.id} value={section.id}>{section.title||'未命名章节'}</option>)}
  </select></label>
  <div className="button-row"><button className="button" onClick={()=>setQuotePending(undefined)}>取消</button><button className="button primary" disabled={doc?.id!==quotePending.documentId} onClick={applyQuote}>插入引用</button></div>
 </div></div>}{closePending&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="close-chat-title"><h2 id="close-chat-title">这个对话仍有任务运行</h2><p>可以保留页签继续等待，或取消任务后关闭。</p><div className="button-row"><button className="button" onClick={()=>setClosePending(undefined)}>保留对话</button><button className="button danger" onClick={()=>closeTab(closePending,true)}>取消任务并关闭</button></div></div></div>}{textLossPending&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="text-loss-title"><h2 id="text-loss-title">保存为纯文本会移除格式</h2><p>继续后只保留可读文字与段落，链接、格式、表格、媒体及来源标记等语义可能被移除；仅在此确认后才写入 TXT。取消后可改用 HTML 或 Markdown 另存。</p><div className="button-row"><button className="button primary" disabled={fileBusy} onClick={()=>void resolveTextLoss(true)}>继续保存纯文本</button><button className="button" disabled={fileBusy} onClick={()=>void resolveTextLoss(false)}>取消</button></div></div></div>}</div>{closingBusy&&<div className="modal-backdrop" role="status" aria-live="polite"><div className="modal"><p>正在退出，请稍候…</p></div></div>}</>;
}
