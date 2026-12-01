import { useRef,useState } from 'react';
import { briefProblem,type DocumentSnapshot,type GenerationBrief,type GenerationPlan,type GenerationResult,type OutputFormat } from '../../../packages/contracts/src/index.ts';
import { assetURL,selectedGenerationSnapshot } from './state.ts';
import { Field,Icon,IconButton,Empty } from './ui.tsx';
export const defaultBrief:GenerationBrief={format:'pptx',audience:'',takeaway:'',targetPages:8,tone:'professional',requiredBlockIds:[],mustKeep:'',exclude:'',visualDescription:'',contentBalance:'balanced',referenceImageIds:[],aspectRatio:'16:9',pageSize:'A4'};
const mainFormats={pptx:'PowerPoint · PPTX',docx:'Word · DOCX',pdf:'PDF',html:'标准 HTML'} as const;
const blockLabel=(html:string)=>html.replace(/<[^>]*>/g,' ').trim().replace(/\s+/g,' ').slice(0,70);
export function visualReferences(doc?:DocumentSnapshot){
 return doc?.media.filter(m=>m.kind==='image'&&m.state==='verified'&&m.verification?.decoded&&/\.(?:png|jpe?g|gif)$/i.test(m.relativePath??''))??[];
}
export function effectiveBrief(brief:GenerationBrief,doc?:DocumentSnapshot):GenerationBrief{
 const ids=new Set(doc?.sections.flatMap(section=>section.blocks.map(block=>block.id)));
 const images=new Set(visualReferences(doc).map(image=>image.id));
 return {
  ...brief,
  tone:brief.tone??'professional',
  format:brief.format==='md'?'html':brief.format,
  durationMinutes:brief.format==='pptx'?brief.durationMinutes:undefined,
  aspectRatio:brief.format==='pptx'?brief.aspectRatio:'16:9',
  pageSize:brief.format==='docx'||brief.format==='pdf'?brief.pageSize:'A4',
  requiredBlockIds:brief.requiredBlockIds.filter(id=>ids.has(id)),
  referenceImageIds:brief.referenceImageIds.filter(id=>images.has(id)).slice(0,1),
 };
}
export const briefRequirementText='核心结论必填；目标页数须为 1–40，PPTX 讲述时长须为 1–240 分钟，强调色须为六位十六进制。';
/**
 * One readiness rule for both generation entry points: the native title bar
 * button and this pane's own button consult the same contract check on the
 * effective brief, so the header can never offer a run this pane refuses.
 */
export function briefReady(brief:GenerationBrief,doc?:DocumentSnapshot):boolean {
 return briefProblem(effectiveBrief(brief,doc))===undefined;
}
export function generationRequirements(doc:DocumentSnapshot|undefined,brief:GenerationBrief,modelName?:string):string{
 const adopted=doc&&selectedGenerationSnapshot(doc,[]);
 return JSON.stringify({
  文档:doc?{标题:doc.title,简介:doc.subtitle,版本:doc.version}:undefined,
  模型:modelName??'未配置',
  生成要求:effectiveBrief(brief,doc),
  必须保留的内容:doc?.sections.flatMap(section=>section.blocks.filter(block=>brief.requiredBlockIds.includes(block.id))
   .map(block=>({id:block.id,章节:section.title,摘录:blockLabel(block.html)||block.kind}))),
  已采用的媒体:adopted?.media.map(({id,title,kind,url,state,duration,videoRange})=>({id,title,kind,url,state,duration,videoRange})),
  已采用的来源:adopted?.sources.map(({id,title,url,relativePath,locator})=>({id,title,url,relativePath,locator})),
  视觉参考图:visualReferences(doc).filter(image=>brief.referenceImageIds.includes(image.id)).slice(0,1)
   .map(({id,title,verification})=>({id,title,sha256:verification?.sha256})),
 },null,2);
}
export function BriefPane({doc,documentRef,brief,setBrief,importReference,generate,busy,fileBusy,modelName,configure}:{
 doc?:DocumentSnapshot;documentRef?:string;brief:GenerationBrief;setBrief:(brief:GenerationBrief)=>void;
 importReference:()=>void;generate:()=>void;busy:boolean;fileBusy:boolean;modelName?:string;configure:()=>void;
}){
 const update=(patch:Partial<GenerationBrief>)=>setBrief({...brief,...patch});
 const selected=effectiveBrief(brief,doc);
 const references=visualReferences(doc);
 const reference=references.find(image=>image.id===selected.referenceImageIds[0]);
 const referenceURL=assetURL(documentRef,reference?.relativePath);
 const requestText=useRef<HTMLTextAreaElement>(null);
 const [copyStatus,setCopyStatus]=useState('');
 const pptx=selected.format==='pptx',paper=selected.format==='docx'||selected.format==='pdf';
 const briefValid=briefReady(brief,doc);
 async function copy(){
  const input=requestText.current;
  if(!input)return;
  input.focus();
  input.select();
  let copied=false;
  try{copied=document.execCommand?.('copy')===true}catch{/* A restricted webview can fall back to manual copy. */}
  if(!copied&&navigator.clipboard){
   try{await navigator.clipboard.writeText(input.value);copied=true}catch{/* Text stays selected for Cmd+C. */}
  }
  setCopyStatus(copied?'已复制生成要求':'已选中，请按 ⌘C 复制');
 }
 return <div className="brief-pane">
  <div className="pane-intro"><h2>生成要求</h2></div>
  <div className="brief-fields">
   <Field label="输出格式"><select value={selected.format} onChange={event=>update({format:event.target.value as GenerationBrief['format']})}>
    {Object.entries(mainFormats).map(([format,label])=><option key={format} value={format}>{label}</option>)}
   </select></Field>
   <Field label="听众／受众"><input value={brief.audience} maxLength={10000} placeholder="例如：第一次接触这个主题的同事" onChange={event=>update({audience:event.target.value})}/></Field>
   <Field label="希望记住的一句话 · 必填"><textarea rows={3} required maxLength={10000} value={brief.takeaway} placeholder="写下希望传达的核心结论" onChange={event=>update({takeaway:event.target.value})}/></Field>
   <div className="field-grid">
    <Field label="目标页数"><input type="number" min="1" max="40" value={Number.isFinite(brief.targetPages)?brief.targetPages:''} onChange={event=>update({targetPages:Math.trunc(event.target.valueAsNumber||0)})}/></Field>
    {pptx&&<Field label="讲述时长（分钟）"><input type="number" min="1" max="240" value={brief.durationMinutes??''} onChange={event=>update({durationMinutes:event.target.value?Math.trunc(event.target.valueAsNumber):undefined})}/></Field>}
   </div>
   <Field label="语气"><select value={brief.tone??'professional'} onChange={event=>update({tone:event.target.value as NonNullable<GenerationBrief['tone']>})}>
    <option value="professional">专业严谨</option><option value="conversational">亲切自然</option><option value="academic">学术分析</option><option value="inspirational">激励启发</option>
   </select></Field>
   <Field label="必须保留"><textarea rows={2} value={brief.mustKeep} maxLength={10000} onChange={event=>update({mustKeep:event.target.value})} placeholder="关键论点、完整表格、来源说明…"/></Field>
   <details className="block-picker"><summary>选择必留内容块（{selected.requiredBlockIds.length}）</summary>
    {doc?.sections.map(section=><div key={section.id}><strong>{section.title}</strong>
     {section.blocks.map(block=><label className="checkbox" key={block.id}><input type="checkbox" checked={selected.requiredBlockIds.includes(block.id)}
      onChange={event=>update({requiredBlockIds:event.target.checked?[...selected.requiredBlockIds,block.id]:selected.requiredBlockIds.filter(id=>id!==block.id)})}/>{blockLabel(block.html)||block.kind}</label>)}
    </div>)}
   </details>
   <Field label="不要出现"><input value={brief.exclude} maxLength={10000} onChange={event=>update({exclude:event.target.value})} placeholder="例如：未经核实的数据"/></Field>
   <Field label="视觉描述"><textarea rows={3} value={brief.visualDescription} maxLength={10000} onChange={event=>update({visualDescription:event.target.value})} placeholder="描述留白、画面、文字层次和观感"/></Field>
   <Field label="强调色"><div className="color-field"><input type="color" aria-label="选择强调色" value={/^#[0-9a-f]{6}$/i.test(brief.accentColor??'')?brief.accentColor:'#5e6ad2'} onChange={event=>update({accentColor:event.target.value})}/>
    <input aria-label="强调色色值" value={brief.accentColor??''} maxLength={7} placeholder="未指定" onChange={event=>update({accentColor:event.target.value||undefined})}/>
    <button onClick={()=>update({accentColor:undefined})}>清除</button>
   </div></Field>
   <Field label="图文比例"><select value={brief.contentBalance} onChange={event=>update({contentBalance:event.target.value as GenerationBrief['contentBalance']})}>
    <option value="text">文字为主</option><option value="balanced">均衡</option><option value="images">图片为主</option>
   </select></Field>
   <div className="reference-picker">
    <Field label="视觉参考图"><select value={reference?.id??''} disabled={!references.length} onChange={event=>update({referenceImageIds:event.target.value?[event.target.value]:[]})}>
     <option value="">不使用参考图</option>{references.map(image=><option key={image.id} value={image.id}>{image.title}</option>)}
    </select></Field>
    {referenceURL&&<img className="reference-preview" src={referenceURL} alt={reference?.title??'视觉参考图'}/>}
    <div className="button-row"><button className="button" disabled={!doc||fileBusy||busy} onClick={importReference}>{reference?'从文件更换':'从文件添加'}</button>
    {reference&&<button className="text-button" onClick={()=>update({referenceImageIds:[]})}>移除参考图</button>}</div>
    <small>仅使用一张已验证的 PNG、JPEG 或 GIF 作为视觉参考。</small>
   </div>
   <details className="advanced"><summary>其他要求</summary>
    {pptx&&<Field label="页面比例"><select value={brief.aspectRatio} onChange={event=>update({aspectRatio:event.target.value as GenerationBrief['aspectRatio']})}><option>16:9</option><option>4:3</option></select></Field>}
    {paper&&<Field label="纸张规格"><select value={brief.pageSize} onChange={event=>update({pageSize:event.target.value as GenerationBrief['pageSize']})}><option>A4</option><option>Letter</option></select></Field>}
    <Field label="字体偏好"><input value={brief.fontPreference??''} maxLength={10000} onChange={event=>update({fontPreference:event.target.value})}/></Field>
    <Field label="其他备注"><textarea value={brief.notes??''} maxLength={10000} onChange={event=>update({notes:event.target.value})}/></Field>
   </details>
   <details className="request-summary"><summary>查看／复制生成要求</summary>
    <textarea ref={requestText} className="request-copy" rows={8} readOnly aria-label="实际生成要求" value={generationRequirements(doc,brief,modelName)}/>
    <button className="button" onClick={()=>void copy()}>复制生成要求</button>
    <small role="status">{copyStatus}</small>
   </details>
   {!briefValid&&<div className="inline-warning" role="alert">{briefRequirementText}</div>}
  </div>
  <div className="brief-footer">
   <small>提交整理稿 V{doc?.version??'—'}、已采用素材及选定参考图。</small>
   {modelName?<span className="model-caption">模型 · {modelName}</span>:<button className="text-button" onClick={configure}>配置默认模型</button>}
   <button className="button primary full" disabled={!doc||busy||fileBusy||!briefValid} onClick={generate}><Icon name="layout"/>{busy?'正在生成…':'生成预览'}</button>
  </div>
 </div>;
}
export function PreviewPane({result,documentRef,stale,format,targetPages,completedAt,availableMedia=[],plan,setPlan,regenerate,exportOutputs,busy}:{result?:GenerationResult;documentRef?:string;stale?:boolean;format?:OutputFormat;targetPages?:number;completedAt?:string;availableMedia?:DocumentSnapshot['media'];plan?:GenerationPlan;setPlan:(p:GenerationPlan)=>void;regenerate:()=>void;exportOutputs:()=>void;busy:boolean}){
 const [page,setPage]=useState(0),[mode,setMode]=useState<'preview'|'plan'|'style'>('preview'),[failed,setFailed]=useState<Record<string,boolean>>({});const selected=Math.min(page,(plan?.pages.length??1)-1),p=plan?.pages[selected];const changed=!!result&&JSON.stringify(plan)!==JSON.stringify(result.plan);const updatePage=(change:Partial<NonNullable<typeof p>>)=>{if(!plan||!p)return;setPlan({...plan,pages:plan.pages.map((item,i)=>i===selected?{...item,...change}:item)})};
 if(!result)return <div className="generation-empty"><Empty icon="layout" title="让整理过的内容，成为成品">在右侧填写核心结论和生成要求。生成后可在这里逐页核对实际输出。</Empty></div>;
 return <div className="preview-pane"><div className="preview-toolbar"><div><strong>{format?.toUpperCase()} 成品预览</strong>
 <small>整理稿 V{result.inputVersion} · 目标 {targetPages??result.plan.pages.length} 页 · 实际 {result.previewPaths.length} 页</small>
 <small title={result.requestId}>任务 {result.requestId.slice(0,8)}{completedAt?` · ${new Date(completedAt).toLocaleString('zh-CN')}`:''}{busy?' · 正在生成新结果':''}</small></div><div className="segmented"><button aria-pressed={mode==='preview'} onClick={()=>setMode('preview')}>真实页面</button><button aria-pressed={mode==='plan'} onClick={()=>setMode('plan')}>编辑规划</button>{result.styleGuidePath&&<button aria-pressed={mode==='style'} onClick={()=>setMode('style')}>风格说明</button>}</div><button className="button" onClick={exportOutputs} disabled={busy||changed||stale}>导出文件</button></div>{stale&&<div className="inline-warning" role="status">整理稿、生成要求或模型已有更新。当前预览属于上一版本，重新生成后可导出。</div>}{changed&&!stale&&<div className="inline-warning">规划已有修改。重新生成后，页面预览与导出才会更新。<button className="button" disabled={busy} onClick={regenerate}>按修改后的规划生成</button></div>}{result.warnings.length>0&&<details className="output-warnings"><summary>{result.warnings.length} 项生成说明</summary>{result.warnings.map((w,i)=><p key={i}>{w}</p>)}</details>}{mode==='style'?<div className="style-guide-preview" aria-label="当前 PPTX 风格说明">
  {result.styleGuideText?<pre>{result.styleGuideText}</pre>:<p>此说明可随成品导出。</p>}
 </div>:<div className="preview-layout"><nav className="page-list" aria-label="生成页面">{(mode==='preview'?result.plan:plan??result.plan).pages.map((p,i)=><button key={p.id} className={selected===i?'selected':''} onClick={()=>setPage(i)}><span>{String(i+1).padStart(2,'0')}</span>
 {mode==='preview'&&result.previewPaths[i]&&<img loading="lazy" alt="" src={assetURL(documentRef,result.previewPaths[i])}/>}<strong>{p.title}</strong></button>)}</nav><div className="page-stage">{mode==='preview'?<>{result.previewPaths[selected]&&!failed[result.previewPaths[selected]]?<img className="actual-preview" alt={`真实成品第 ${selected+1} 页`} src={assetURL(documentRef,result.previewPaths[selected])} onError={()=>setFailed(s=>({...s,[result.previewPaths[selected]]:true}))}/>:<Empty icon="alert" title="这一页没有可用的渲染预览">文件可能已生成，但页面渲染尚未就绪。可查看规划与生成说明，不能把规划当作实际成品外观。</Empty>}<p className="preview-caption">第 {selected+1} / {result.plan.pages.length} 页 · 实际输出渲染</p></>:p&&plan?<div className="plan-editor"><Field label="成品标题"><input disabled={busy} value={plan.title} onChange={e=>setPlan({...plan,title:e.target.value})}/></Field><Field label="本页标题"><input disabled={busy} value={p.title} onChange={e=>updatePage({title:e.target.value})}/></Field><Field label="正文（每行一个段落）"><textarea disabled={busy} rows={12} value={p.body.join('\n')} onChange={e=>updatePage({body:e.target.value.split('\n')})}/></Field><Field label="版面结构"><select disabled={busy} value={p.layout} onChange={e=>updatePage({layout:e.target.value as typeof p.layout})}>{['title','text','image','table','summary'].map(l=><option key={l}>{l}</option>)}</select></Field><details className="block-picker"><summary>本页使用的媒体（{p.mediaIds.length}）</summary>{availableMedia.map(m=><label className="checkbox" key={m.id}><input disabled={busy} type="checkbox" checked={p.mediaIds.includes(m.id)} onChange={e=>updatePage({mediaIds:e.target.checked?[...p.mediaIds,m.id]:p.mediaIds.filter(id=>id!==m.id)})}/>{m.title}</label>)}</details><div className="button-row"><button className="button" disabled={busy||selected===0} onClick={()=>{const pages=[...plan.pages];[pages[selected-1],pages[selected]]=[pages[selected],pages[selected-1]];setPlan({...plan,pages});setPage(selected-1)}}>上移页面</button><button className="button" disabled={busy||selected===plan.pages.length-1} onClick={()=>{const pages=[...plan.pages];[pages[selected],pages[selected+1]]=[pages[selected+1],pages[selected]];setPlan({...plan,pages});setPage(selected+1)}}>下移页面</button></div><small className="muted">来源与必留内容关联保留。生成服务会再次验证所有引用。</small></div>:null}</div></div>}<div className="outputs-bar"><Icon name="file"/><span>{result.outputs.length} 个输出文件</span>{result.styleGuidePath&&<span>含 PPT 风格说明</span>}<details><summary>文件清单</summary>{result.outputs.map(o=><p key={o.relativePath}>{o.relativePath}</p>)}</details></div></div>;
}
