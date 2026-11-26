import { useEffect,useRef,useState,type DragEvent,type FocusEvent,type Ref } from 'react';
import type { ContentBlock,DocumentSnapshot,MediaAsset } from '../../../packages/contracts/src/index.ts';
import { assetURL,moveBlock,removeBlock } from './state.ts';
import { cleanHTML,displayHTML,serializeEditor,pasteSafe } from './sanitize.ts';
import {documentLink} from './interaction.ts';
import {request,messageOf} from './bridge.ts';
import { Icon,IconButton } from './ui.tsx';
export type Change=(fn:(draft:DocumentSnapshot)=>void)=>void;
const formatCommands=[
 ['加粗','bold'],['斜体','italic'],['下划线','underline'],
 ['左对齐','justifyLeft'],['居中','justifyCenter'],['右对齐','justifyRight'],
 ['有序列表','insertOrderedList'],['无序列表','insertUnorderedList'],
] as const;
type Command=typeof formatCommands[number][1];
type FormatState={pressed:Partial<Record<Command,boolean|'mixed'>>;size?:string;resizable:boolean};
type EditTarget={editor:HTMLDivElement;commit:()=>void};
const formatSizes=['12','14','16','18','24','32'];
const shortcuts:Partial<Record<string,Command>>={b:'bold',i:'italic',u:'underline'};
const nonText='img,video,audio,hr,[contenteditable="false"]';

export function FormatToolbar({toolbarRef,format,apply,resize,leave}:{
 toolbarRef?:Ref<HTMLDivElement>;format?:FormatState;apply?:(command:Command)=>void;
 resize?:(size:string)=>void;leave?:(event:FocusEvent<HTMLDivElement>)=>void;
}){
 return <div ref={toolbarRef} className="format-toolbar" role="toolbar" aria-label="文本格式"
  aria-keyshortcuts="Alt+F10" onBlur={leave}>
  {formatCommands.map(([label,command])=><button key={command} type="button" className="format-button"
   title={label} disabled={format?.pressed[command]===undefined} aria-pressed={format?.pressed[command]??false}
   onMouseDown={event=>event.preventDefault()} onClick={()=>apply?.(command)}>{label}</button>)}
  <label className="format-size-label">字号<select aria-label="字号" disabled={!format?.resizable}
   value={format?.size??''} onChange={event=>resize?.(event.currentTarget.value)}>
   <option value="" disabled>—</option>
   {formatSizes.map(size=><option key={size} value={size}>{size} px</option>)}
  </select></label>
 </div>;
}

function Editable({html,documentRef,label,onChange,onTarget,readOnly=false}:{
 html:string;documentRef?:string;label:string;onChange:(html:string)=>void;
 onTarget:(target:EditTarget)=>void;readOnly?:boolean;
}){
 const ref=useRef<HTMLDivElement>(null);
 const savedHTML=useRef<string|undefined>(undefined);
 const displayedRef=useRef(documentRef);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const composing=useRef(false);
 const callback=useRef(onChange);
 callback.current=onChange;
 useEffect(()=>{
  if(savedHTML.current===html&&displayedRef.current===documentRef)return;
  displayedRef.current=documentRef;
  savedHTML.current=html;
  if(ref.current&&document.activeElement!==ref.current)ref.current.innerHTML=displayHTML(html,documentRef);
 },[html,documentRef]);
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 function commit(){
  clearTimeout(timer.current);
  if(readOnly||composing.current||!ref.current)return;
  const next=serializeEditor(ref.current);
  if(next!==cleanHTML(savedHTML.current??'')){
   savedHTML.current=next;
   callback.current(next);
  }
 }
 function queueCommit(){
  clearTimeout(timer.current);
  if(!readOnly&&!composing.current)timer.current=setTimeout(commit,400);
 }
 function track(){
  if(!readOnly&&ref.current)onTarget({editor:ref.current,commit});
 }
 return <div ref={ref} className="editable" role={readOnly?undefined:'textbox'} aria-label={label}
  aria-multiline={readOnly?undefined:true} contentEditable={!readOnly} suppressContentEditableWarning
  onFocus={track} onMouseUp={track} onKeyUp={track} onPaste={readOnly?undefined:pasteSafe}
  onInput={()=>{track();queueCommit()}} onBlur={commit}
  onCompositionStart={()=>{composing.current=true;clearTimeout(timer.current)}}
  onCompositionEnd={()=>{composing.current=false;queueCommit()}}/>;
}

function textRanges(editor:HTMLElement,range:Range):Range[]{
 const root=range.commonAncestorContainer;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 const parts:Range[]=[];
 let node:Node|null=root.nodeType===Node.TEXT_NODE?root:walker.nextNode();
 while(node){
  if(range.intersectsNode(node)&&editor.contains(node)){
   const part=document.createRange();
   part.setStart(node,node===range.startContainer?range.startOffset:0);
   part.setEnd(node,node===range.endContainer?range.endOffset:node.textContent?.length??0);
   if(!part.collapsed)parts.push(part);
  }
  node=walker.nextNode();
 }
 return parts;
}

function formatSelection(editor:HTMLElement,range:Range):FormatState|undefined{
 const start=range.startContainer;
 const leaf=start.nodeType===Node.ELEMENT_NODE?start as Element:start.parentElement;
 if(leaf?.closest(nonText))return;
 const parts=range.collapsed?[]:textRanges(editor,range);
 if(!range.collapsed&&!parts.length)return;
 if(range.collapsed&&!editor.textContent?.trim()&&editor.querySelector(nonText))return;
 const pressed:FormatState['pressed']={};
 const tableCells=parts.map(part=>part.startContainer.parentElement?.closest('td,th'));
 const crossesCells=tableCells.some(cell=>cell!==tableCells[0]);
 for(const [,command] of formatCommands){
  if(crossesCells||((command==='insertOrderedList'||command==='insertUnorderedList')&&leaf?.closest('table')))continue;
  pressed[command]=document.queryCommandIndeterm?.(command)?'mixed':document.queryCommandState?.(command)??false;
 }
 const leaves=parts.length?parts.map(part=>part.startContainer.parentElement):[leaf];
 const styles=leaves.map(element=>element&&window.getComputedStyle?.(element));
 const sizes=new Set(styles.map(style=>style?.fontSize.replace(/px$/,'')));
 if(styles.length>1&&!crossesCells){
  const mixed=(values:unknown[])=>new Set(values).size>1;
  if(mixed(styles.map(style=>Number(style?.fontWeight)>=600||style?.fontWeight==='bold')))pressed.bold='mixed';
  if(mixed(styles.map(style=>style?.fontStyle==='italic'||style?.fontStyle==='oblique')))pressed.italic='mixed';
  if(mixed(leaves.map(element=>Boolean(element?.closest('u')))))pressed.underline='mixed';
  if(mixed(styles.map(style=>style?.textAlign))){
   pressed.justifyLeft=pressed.justifyCenter=pressed.justifyRight='mixed';
  }
  if(!leaf?.closest('table')){
   if(mixed(leaves.map(element=>element?.closest('ol,ul')?.localName==='ol')))pressed.insertOrderedList='mixed';
   if(mixed(leaves.map(element=>element?.closest('ol,ul')?.localName==='ul')))pressed.insertUnorderedList='mixed';
  }
 }
 const size=sizes.size===1?[...sizes][0]:undefined;
 return {pressed,size:size&&formatSizes.includes(size)?size:undefined,resizable:parts.length>0};
}

function useFormatting(){
 const toolbar=useRef<HTMLDivElement>(null);
 const target=useRef<EditTarget|null>(null);
 const range=useRef<Range|null>(null);
 const formatRef=useRef<FormatState|undefined>(undefined);
 const [format,setFormat]=useState<FormatState>();
 const composing=useRef(false);
 const objectSelection=useRef(false);

 function update(next?:FormatState){
  if(JSON.stringify(next)===JSON.stringify(formatRef.current))return;
  formatRef.current=next;
  setFormat(next);
 }
 function clear(){
  range.current=null;
  update();
 }
 function refresh(){
  const editor=target.current?.editor;
  if(!editor?.isConnected||editor.getAttribute('contenteditable')!=='true'||objectSelection.current||composing.current){
   clear();
   return;
  }
  if(toolbar.current?.contains(document.activeElement))return;
  const selection=window.getSelection?.();
  const selected=selection?.rangeCount?selection.getRangeAt(0):null;
  if(document.activeElement!==editor||!selected||!editor.contains(selected.commonAncestorContainer)){
   clear();
   return;
  }
  const next=formatSelection(editor,selected);
  range.current=next?selected.cloneRange():null;
  update(next);
 }
 function track(next:EditTarget){
  target.current=next;
  refresh();
 }
 function leave(event:FocusEvent<HTMLElement>){
  const next=event.relatedTarget;
  if(next instanceof Node&&(toolbar.current?.contains(next)||next===target.current?.editor))return;
  clear();
 }
 useEffect(()=>{
  function pointer(event:PointerEvent){
   const element=event.target;
   if(!(element instanceof Element))return;
   if(toolbar.current?.contains(element))return;
   objectSelection.current=!!element.closest(nonText);
   if(objectSelection.current||!target.current?.editor.contains(element))clear();
  }
  document.addEventListener('selectionchange',refresh);
  document.addEventListener('pointerdown',pointer,true);
  return ()=>{
   document.removeEventListener('selectionchange',refresh);
   document.removeEventListener('pointerdown',pointer,true);
  };
 },[]);
 function restore(){
  const current=target.current,remembered=range.current;
  const selection=window.getSelection?.();
  if(!current?.editor.isConnected||current.editor.getAttribute('contenteditable')!=='true'||!remembered||
   !selection||!current.editor.contains(remembered.commonAncestorContainer)||composing.current)return;
  if(document.activeElement!==current.editor||!selection.rangeCount||!current.editor.contains(selection.getRangeAt(0).commonAncestorContainer)){
   current.editor.focus({preventScroll:true});
   selection.removeAllRanges();
   selection.addRange(remembered);
  }
  current.commit();
  return {current,remembered:selection.rangeCount?selection.getRangeAt(0):remembered,selection};
 }
 function apply(command:Command){
  if(formatRef.current?.pressed[command]===undefined)return;
  const restored=restore();
  if(!restored)return;
  if(document.execCommand?.(command,false))restored.current.commit();
  refresh();
 }
 function resize(size:string){
  if(!formatRef.current?.resizable||!formatSizes.includes(size))return;
  const restored=restore();
  if(!restored)return;
  const {current,remembered,selection}=restored;
  const spans=textRanges(current.editor,remembered).map(part=>{
   const span=document.createElement('span');
   span.style.fontSize=size+'px';
   part.surroundContents(span);
   return span;
  });
  if(spans.length){
   const resized=document.createRange();
   resized.setStart(spans[0].firstChild!,0);
   resized.setEnd(spans.at(-1)!.firstChild!,spans.at(-1)!.textContent?.length??0);
   selection.removeAllRanges();
   selection.addRange(resized);
   current.commit();
  }
  refresh();
 }
 function key(event:React.KeyboardEvent<HTMLElement>){
  if(event.target!==target.current?.editor||event.nativeEvent.isComposing||composing.current)return;
  if(event.altKey&&event.key==='F10'){
   event.preventDefault();
   toolbar.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
   return;
  }
  if((event.metaKey||event.ctrlKey)&&!event.altKey&&!event.shiftKey){
   const command=shortcuts[event.key.toLowerCase()];
   if(command&&formatRef.current?.pressed[command]!==undefined){
    event.preventDefault();
    apply(command);
   }
  }
 }
 function composition(active:boolean){
  composing.current=active;
  refresh();
 }
 return {toolbar,format,track,leave,apply,resize,key,composition};
}
export function MediaPreview({media,documentRef}:{media:MediaAsset;documentRef?:string}){const [failed,setFailed]=useState(false);const verified=media.state==='verified'&&media.verification?.decoded===true;const local=verified?assetURL(documentRef,media.relativePath):undefined;const poster=assetURL(documentRef,media.posterPath);useEffect(()=>setFailed(false),[local]);if(failed)return <div className="media-missing"><Icon name="alert"/>无法读取 {media.relativePath}；可重新导入文件。</div>;if(media.relativePath&&!local)return <div className="media-missing"><Icon name="alert"/><span>{media.title}</span><small>本地文件尚未通过完整校验，不能播放或导出。</small></div>;if(local){if(media.kind==='image')return <img className="document-image" src={local} alt={media.title} onError={()=>setFailed(true)}/>;if(media.kind==='video')return <video controls preload="metadata" src={local} poster={poster} onError={()=>setFailed(true)}/>;if(media.kind==='audio')return <audio controls preload="metadata" src={local} onError={()=>setFailed(true)}/>;}return <div className="online-media"><Icon name={media.kind}/><span>{media.title}</span><small>在线引用 · 未获取本地文件</small></div>}
export function Editor({doc,documentRef,sectionId,setSectionId,change,openURL,report}:{doc:DocumentSnapshot;documentRef?:string;sectionId:string;setSectionId:(id:string)=>void;change:Change;openURL:(url:string)=>void;report:(message:string)=>void}){
 const formatting=useFormatting();
 const dragged=useRef<{id:string;section:string}|null>(null);
 const [dropTarget,setDropTarget]=useState<{section:string;block?:string;after:boolean}|null>(null);
 function stopDrag(){
  dragged.current=null;
  setDropTarget(null);
 }
 function dropLocation(event:DragEvent){
  if(!dragged.current||!event.dataTransfer.types.includes('application/x-maviso-block'))return;
  const element=event.target as Element;
  const section=element.closest<HTMLElement>('[data-editor-section]');
  if(!section)return;
  const block=element.closest<HTMLElement>('[data-editor-block]');
  const rect=block?.getBoundingClientRect();
  return {section:section.dataset.editorSection!,block:block?.dataset.editorBlock,after:!!rect&&event.clientY>=rect.top+rect.height/2};
 }
 function dragOver(event:DragEvent){
  const next=dropLocation(event);
  if(!next){setDropTarget(null);return;}
  event.preventDefault();
  event.dataTransfer.dropEffect='move';
  setDropTarget(previous=>previous?.section===next.section&&previous?.block===next.block&&previous?.after===next.after?previous:next);
 }
 function drop(event:DragEvent){
  const from=dragged.current,to=dropLocation(event);
  if(!from||!to)return;
  event.preventDefault();
  stopDrag();
  if(event.dataTransfer.getData('application/x-maviso-block')!==from.id)return;
  const blocks=doc.sections.find(s=>s.id===to.section)?.blocks;
  if(!blocks)return;
  const boundary=to.block?blocks.findIndex(block=>block.id===to.block)+Number(to.after):blocks.length;
  const fromIndex=from.section===to.section?blocks.findIndex(block=>block.id===from.id):-1;
  const index=boundary-Number(fromIndex>=0&&fromIndex<boundary);
  if(index===fromIndex)return;
  change(d=>moveBlock(d,from.id,to.section,index));
  setSectionId(to.section);
 }
 function activateLink(href:string|null){const link=documentLink(href);if(link.kind==='fragment'){document.getElementById(link.id)?.scrollIntoView({block:'center'});return;}if(link.kind==='web'){openURL(link.url);return;}if(link.kind==='resource'&&documentRef){request('files.openResource',{documentRef,path:link.path}).catch(e=>report(messageOf(e)));return;}report('此链接暂不支持或不可用。仅可打开 HTTP(S) 网页及当前文档内的安全相对路径文件。');}
 function updateBlock(id:string,html:string){change(d=>{const b=d.sections.flatMap(s=>s.blocks).find(b=>b.id===id);if(b)b.html=html})}
 function add(section:string,kind:ContentBlock['kind']){change(d=>d.sections.find(s=>s.id===section)?.blocks.push({id:crypto.randomUUID(),kind,html:kind==='table'?'<table><thead><tr><th>列 1</th><th>列 2</th></tr></thead><tbody><tr><td>内容</td><td>内容</td></tr></tbody></table>':kind==='heading'?'<h3>小标题</h3>':'<p><br></p>'}))}
 return <><nav className="outline" aria-label="章节目录">{doc.sections.map((s,i)=><button key={s.id} className={sectionId===s.id?'selected':''} onClick={()=>{setSectionId(s.id);document.getElementById(`section-${s.id}`)?.scrollIntoView({block:'start',behavior:'smooth'})}}><span>{String(i+1).padStart(2,'0')}</span>{s.title||'未命名章节'}</button>)}</nav><FormatToolbar toolbarRef={formatting.toolbar} format={formatting.format} apply={formatting.apply} resize={formatting.resize} leave={formatting.leave}/><div className="document-scroll"><article className="document-paper" data-testid="document-editor" onBlur={formatting.leave} onKeyDown={formatting.key} onCompositionStart={()=>formatting.composition(true)} onCompositionEnd={()=>formatting.composition(false)} onDragOver={dragOver} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDropTarget(null)}} onDrop={drop} onClick={e=>{const a=(e.target as Element).closest?.('a');if(!a)return;e.preventDefault();activateLink(a.getAttribute('href'))}}><div className="document-eyebrow">整理稿 <span>V{doc.version} · {doc.sections.length} 个章节</span></div><input className="document-title" aria-label="文档标题" defaultValue={doc.title} key={`title-${doc.id}-${doc.title}`} onBlur={e=>{if(e.target.value!==doc.title)change(d=>{d.title=e.target.value})}}/><input className="document-subtitle" aria-label="文档简介" placeholder="添加文档简介" maxLength={4000} defaultValue={doc.subtitle??''} key={`subtitle-${doc.subtitle??''}`} onBlur={event=>{
  const subtitle=event.currentTarget.value;
  if(subtitle!==(doc.subtitle??''))change(d=>{if(subtitle)d.subtitle=subtitle;else delete d.subtitle});
 }}/><div className="document-rule"/>{doc.issues.length>0&&<details className="review-list"><summary><Icon name="alert"/> {doc.issues.length} 项导入提示 / 待核对</summary>{doc.issues.map((issue,i)=><p key={i}><strong>{issue.severity==='error'?'错误':issue.severity==='review'?'待核对':'提示'}</strong> {issue.message}{issue.sourceLocator&&<small>{issue.sourceLocator}</small>}{issue.blockId&&<button onClick={()=>document.getElementById(`block-${issue.blockId}`)?.scrollIntoView({block:'center'})}>定位</button>}</p>)}</details>}
 {doc.sections.map((s,i)=><section id={`section-${s.id}`} className={`doc-section ${sectionId===s.id?'current':''} ${dropTarget?.section===s.id&&!dropTarget.block?'editor-drop-after':''}`} data-editor-section={s.id} key={s.id} onFocus={()=>setSectionId(s.id)} onPointerDown={()=>setSectionId(s.id)}><div className="section-heading"><span className="section-index">{String(i+1).padStart(2,'0')}</span><input aria-label={`章节 ${i+1} 标题`} defaultValue={s.title} key={s.title} onBlur={e=>{if(e.target.value!==s.title)change(d=>{d.sections.find(x=>x.id===s.id)!.title=e.target.value})}}/><div className="section-actions"><IconButton label="上移章节" icon="up" disabled={i===0} onClick={()=>change(d=>{[d.sections[i-1],d.sections[i]]=[d.sections[i],d.sections[i-1]]})}/><IconButton label="下移章节" icon="down" disabled={i===doc.sections.length-1} onClick={()=>change(d=>{[d.sections[i],d.sections[i+1]]=[d.sections[i+1],d.sections[i]]})}/><IconButton label="删除章节（可撤销）" icon="trash" disabled={doc.sections.length===1} onClick={()=>change(d=>{d.sections.splice(i,1)})}/></div></div>
 {s.blocks.length===0&&<div className="empty-section">这一节还没有内容。写下要点，或从右侧插入资料。</div>}{s.blocks.map((b,j)=>{const media=doc.media.find(m=>m.id===b.mediaId),source=doc.sources.find(x=>x.id===b.sourceId);return <div className={`content-block block-${b.kind} ${dropTarget?.block===b.id?dropTarget.after?'editor-drop-after':'editor-drop-before':''}`} data-editor-block={b.id} id={`block-${b.id}`} key={b.id} tabIndex={-1}><div className="block-actions" aria-label="内容块操作"><button type="button" className="icon-button editor-grip" draggable title="拖动排序或跨章移动" aria-label="拖动内容块" onDragStart={event=>{
  dragged.current={id:b.id,section:s.id};
  event.dataTransfer.setData('application/x-maviso-block',b.id);
  event.dataTransfer.effectAllowed='move';
 }} onDragEnd={stopDrag}>⠿</button><IconButton label="上移内容块" icon="up" disabled={j===0} onClick={()=>change(d=>moveBlock(d,b.id,s.id,j-1))}/><IconButton label="下移内容块" icon="down" disabled={j===s.blocks.length-1} onClick={()=>change(d=>moveBlock(d,b.id,s.id,j+1))}/><select aria-label="移动到章节" value={s.id} onChange={e=>change(d=>moveBlock(d,b.id,e.target.value,d.sections.find(x=>x.id===e.target.value)!.blocks.length))}>{doc.sections.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select>{media&&<select aria-label="替换此处媒体" value={media.id} onChange={e=>change(d=>{const block=d.sections.flatMap(x=>x.blocks).find(x=>x.id===b.id)!;const m=d.media.find(x=>x.id===e.target.value)!;block.mediaId=m.id;block.sourceId=m.sourceId;block.kind=m.kind==='web'?'quote':m.kind})}>{doc.media.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select>}<IconButton label="移除内容块（不删除文件）" icon="trash" onClick={()=>change(d=>removeBlock(d,b.id))}/></div>{media&&<MediaPreview media={media} documentRef={documentRef}/>}<Editable html={b.html} label={b.kind==='quote'?'编辑引用':media?'媒体说明':b.kind==='table'?'编辑表格':'编辑内容'} documentRef={documentRef} onTarget={formatting.track} readOnly={b.kind==='object'} onChange={html=>updateBlock(b.id,html)}/>{b.kind==='quote'&&source?.excerpt&&<small className="muted">编辑引用正文会保留来源原文</small>}{b.review&&<p className="inline-warning"><Icon name="alert"/>{b.review}</p>}{source&&<div className="source-line"><Icon name="quote"/>{source.url||source.relativePath?<button onClick={()=>activateLink(source.url??source.relativePath??null)}>{source.title||source.url||source.relativePath}</button>:<span>{source.title}</span>}<time>{new Date(source.capturedAt).toLocaleDateString('zh-CN')}</time>{source.locator&&<span>{source.locator}</span>}</div>}</div>})}
 <div className="insert-row"><button onClick={()=>add(s.id,'paragraph')}><Icon name="plus"/>正文</button><button onClick={()=>add(s.id,'heading')}>小标题</button><button onClick={()=>add(s.id,'table')}>表格</button></div></section>)}<button className="add-section" onClick={()=>change(d=>d.sections.push({id:crypto.randomUUID(),title:'新章节',blocks:[]}))}><Icon name="plus"/>添加章节</button></article></div></>;
}
