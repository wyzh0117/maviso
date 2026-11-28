import sanitize from 'sanitize-html';
import { DOMParser } from 'linkedom';
import { marked } from 'marked';
import { newDocument, assertDocument, isGenerationDraft } from '../../contracts/src/index.ts';
import { safeInlineStyle } from './inline-style.ts';
import { validVideoRange, type DocumentSnapshot, type ContentBlock, type BlockKind, type MediaAsset, type SourceRef } from '../../contracts/src/index.ts';
export const id=():string=>crypto.randomUUID();
export const escapeHTML=(s:string):string=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function safeRelative(s:string):boolean {
 if(!s || s.length>2048 || /[\\\x00-\x1f]/.test(s) || /^[\/]/.test(s) || /^[a-z][\w+.-]*:/i.test(s))return false;
 try { const decoded=decodeURIComponent(s).split(/[?#]/)[0];return !/^[a-z][\w+.-]*:/i.test(decoded)&&!/[\\\x00-\x1f]/.test(decoded)&&!decoded.split('/').some(x=>x==='..'||x==='.')&&!decoded.startsWith('/'); }catch{return false;}
}
export function localAssetPath(value:string|null|undefined):string|undefined{
 if(!value||!safeRelative(value))return undefined;
 try{return decodeURIComponent(value.split(/[?#]/)[0]);}catch{return undefined;}
}
export function documentAssetPaths(snapshot:DocumentSnapshot):string[]{
 const paths=new Set<string>();
 for(const section of snapshot.sections)for(const block of section.blocks){
  const dom=new DOMParser().parseFromString(`<html><body>${block.html}</body></html>`,'text/html');
  for(const element of Array.from(dom.querySelectorAll('img[src],video[src],video[poster],audio[src],source[src]')) as Element[]){
   const path=localAssetPath(element.getAttribute('src'))??(element.localName==='video'?localAssetPath(element.getAttribute('poster')):undefined);
   if(path)paths.add(path);
   if(element.localName==='video'){
    const poster=localAssetPath(element.getAttribute('poster'));if(poster)paths.add(poster);
   }
  }
 }
 return [...paths];
}
export function safeHref(s:string):boolean{return s.startsWith('#')||safeRelative(s)||/^https?:\/\//i.test(s)||/^mailto:[^\s<>]+$/i.test(s);}
export function sanitizeContentHTML(html:string):string {
 if(html.length>32_000_000)throw new Error('HTML exceeds the 32 MB text limit');
 return sanitize(html,{
  allowedTags:['h1','h2','h3','h4','h5','h6','p','div','section','article','header','footer','aside','figure','figcaption','details','summary','table','thead','tbody','tfoot','tr','th','td','caption','colgroup','col','ul','ol','li','blockquote','pre','code','strong','b','em','i','u','s','sup','sub','br','hr','a','img','video','audio','source','span'],
  allowedAttributes:{'*':['id','title','lang','dir','style','data-*'],a:['href','title','id','data-*'],img:['src','alt','title','width','height','data-*'],video:['src','poster','controls','width','height','data-*'],audio:['src','controls','data-*'],source:['src','type'],td:['colspan','rowspan','scope'],th:['colspan','rowspan','scope'],ol:['start','type'],li:['value'],col:['span']},
  allowedSchemes:['http','https','mailto'],allowProtocolRelative:false,
  transformTags:{'*':(tag,attribs)=>{const a={...attribs};for(const key of Object.keys(a))if(key.startsWith('data-')&&!/^data-(maviso|block|section|source|media|review|original|sha256|format|version)/.test(key))delete a[key];
   if(a.style){const style=safeInlineStyle(tag,a.style);if(style)a.style=style;else delete a.style;}
   if(a.href&&!safeHref(a.href))delete a.href;
   for(const k of ['src','poster'])if(a[k]&&!safeRelative(a[k]))delete a[k];
   for(const k of ['colspan','rowspan','span','width','height'])if(a[k]&&!/^[1-9]\d{0,4}$/.test(a[k]))delete a[k];
   if(tag==='img'&&!a.src)return {tagName:'span',attribs:{},text:a.alt||'[图像未加载]'};
   return {tagName:tag,attribs:a};}},
  nonTextTags:['script','style','textarea','option','iframe','object','embed','svg','math'],
 });
}
function kindFor(tag:string):BlockKind {if(/^h[1-6]$/.test(tag))return 'heading';if(tag==='table')return 'table';if(['ul','ol'].includes(tag))return 'list';if(tag==='blockquote')return 'quote';if(tag==='img')return 'image';if(tag==='video'||tag==='audio')return tag;if(tag==='figure'||tag==='aside')return 'object';return 'paragraph';}
function mediaKindFor(element:Element):MediaAsset['kind']{
 if(element.localName==='img')return 'image';
 const parent=element.closest('video,audio')?.localName;if(parent==='video'||parent==='audio')return parent;
 const extension=(localAssetPath(element.getAttribute('src'))??'').split('.').pop()?.toLowerCase();
 if(/^(?:mp4|webm|mov|m4v|mkv)$/.test(extension??''))return 'video';
 if(/^(?:mp3|m4a|wav|ogg|opus)$/.test(extension??''))return 'audio';
 if(/^(?:png|jpe?g|gif|webp|bmp)$/.test(extension??''))return 'image';
 return 'web';
}
const documentMetadata=new Set(['head','title','base','link','meta']);
const headMetadata=new Set([...documentMetadata,'style','script','noscript','template']);
export function parseHTML(html:string,title?:string):DocumentSnapshot {
 return parseStandardHTML(html,title);
}
function parseStandardHTML(html:string,title?:string,markdownTitle?:string):DocumentSnapshot {
 if(html.length>32_000_000)throw new Error('HTML exceeds the 32 MB text limit');
 const dom=new DOMParser().parseFromString(html,'text/html');
 const inferred=dom.querySelector('title')?.textContent||dom.querySelector('h1')?.textContent||'未命名文档';
 // Linkedom does not infer omitted HTML wrappers and may synthesize an empty body.
 const root=dom.documentElement?.localName==='html'?dom.documentElement:dom;
 const body=Array.from(root.children).find(child=>child.localName==='body');
 const content=body?.innerHTML??Array.from(root.childNodes)
  .flatMap(node=>{
   if(node.nodeType!==1||(node as Element).localName!=='head')return [node];
   // When both tags are omitted, Linkedom can leave the start of the body inside head.
   const children=Array.from((node as Element).childNodes);
   const start=children.findIndex(child=>child.nodeType===3?/[^\t\n\f\r ]/.test(child.textContent??''):
    child.nodeType===1&&!headMetadata.has((child as Element).localName));
   return start<0?[]:children.slice(start);
  })
  .filter(node=>node.nodeType===3||(node.nodeType===1&&!documentMetadata.has((node as Element).localName)))
  .map(node=>node.toString()).join('');
 const sanitized=sanitizeContentHTML(content);const clean=new DOMParser().parseFromString(`<html><body>${sanitized}</body></html>`,'text/html');
 const first=clean.body.firstElementChild,afterTitle=first?.nextElementSibling;
 const markdownSubtitle=afterTitle?.matches('p[data-maviso-subtitle="true"]')?afterTitle:undefined;
 const following=markdownSubtitle?.nextElementSibling??afterTitle;
 const standardHTML=first?.matches('header[data-maviso-title="true"]')&&following?.localName==='article'&&
  (following.querySelector(':scope > section[data-maviso-section]')||(!following.childElementCount&&!following.textContent?.trim()));
 const standardFooter=following?.matches('footer[data-maviso-metadata="true"]')&&!following.nextElementSibling&&
  following.querySelector(':scope > h2')?.textContent==='来源与原文件';
 const standardMarkdown=markdownTitle!==undefined&&first?.localName==='h1'&&(following?.matches('section[data-maviso-section]')||standardFooter);
 const savedTitle=standardHTML?first?.querySelector(':scope > h1')?.textContent:standardMarkdown?markdownTitle:undefined;
 const result=newDocument(savedTitle?.trim()?savedTitle:title??inferred);
 const subtitle=(standardHTML?first?.querySelector(':scope > p[data-maviso-subtitle="true"]'):standardMarkdown?markdownSubtitle:undefined)?.textContent;
 if(subtitle)result.subtitle=subtitle.slice(0,4000);
 const savedBlocks=new Map<string,string>();
 const initialSection=result.sections[0];let section=initialSection;const pendingSources:Array<{block:ContentBlock;oldId:string}>=[];const pendingMedia:Array<{block:ContentBlock;oldId:string;element:Element}>=[];
 const add=(element:any)=>{const tag=element.nodeType===1?element.localName?.toLowerCase():undefined;if(!tag){const text=element.textContent?.trim();if(text)section.blocks.push({id:id(),kind:'paragraph',html:`<p>${escapeHTML(text)}</p>`});return;}
  if(tag==='section'&&element.getAttribute('data-maviso-section')!==null){const heading=element.querySelector(':scope > h2');section={id:id(),title:heading?.textContent||'正文',blocks:[]};if(result.sections.length===1&&result.sections[0]===initialSection&&!initialSection.blocks.length)result.sections=[];result.sections.push(section);for(const c of Array.from(element.childNodes))if(c!==heading)add(c);return;}
  if(['article','main','body'].includes(tag)){for(const c of Array.from(element.childNodes))add(c);return;}
  if(standardMarkdown&&element===markdownSubtitle)return;
  if(tag==='h1'&&element===first&&(standardMarkdown||clean.querySelector('section[data-maviso-section]')))return;
  if((tag==='header'&&element.getAttribute('data-maviso-title')!==null)||(tag==='footer'&&(element.getAttribute('data-maviso-metadata')!==null||element.querySelector('h2')?.textContent==='来源与原文件')))return;
  const block:ContentBlock={id:id(),kind:kindFor(tag),html:sanitizeContentHTML(element.outerHTML)};
  const savedBlock=element.getAttribute('data-block-id');if(savedBlock)savedBlocks.set(savedBlock,block.id);
  if(element.getAttribute('data-review'))block.review=element.getAttribute('data-review');if(element.getAttribute('data-source-id'))pendingSources.push({block,oldId:element.getAttribute('data-source-id')});if(element.getAttribute('data-media-id'))pendingMedia.push({block,oldId:element.getAttribute('data-media-id'),element});section.blocks.push(block);
 };
 for(const el of Array.from(clean.body.childNodes))add(el);
 // Core source/original links remain standard HTML even when auxiliary metadata is removed.
 const byOldId=new Map<string,string>();
 for(const entry of Array.from(clean.querySelectorAll('footer [data-source-record]')) as any[]){
  const source:SourceRef={id:id(),title:entry.querySelector('[data-source-title]')?.textContent||'来源',capturedAt:entry.getAttribute('data-source-captured-at')||new Date().toISOString()};
  const href=entry.querySelector('[data-source-title][href]')?.getAttribute('href');if(href&&safeHref(href)){if(/^[a-z]+:/i.test(href))source.url=href;else source.relativePath=href;}
  const online=entry.querySelector('[data-source-online]')?.getAttribute('href');if(online&&/^https?:\/\//i.test(online)&&safeHref(online))source.url=online;
  const fields=[['locator','data-source-locator-text'],['excerpt','data-source-excerpt'],['contextBefore','data-source-context-before'],['contextAfter','data-source-context-after']] as const;
  for(const [field,attr] of fields){const node=entry.querySelector(`[${attr}]`);if(node)source[field]=node.textContent||'';}
  result.sources.push(source);const old=entry.getAttribute('data-source-id');if(old)byOldId.set(old,source.id);
 }
 // Ordinary hyperlinks are document content, not citations. Keep them inline in their
 // original blocks; only explicit source records below create SourceRefs. An explicit
 // original-file marker is document-level metadata, so recover it separately without
 // turning its link into a research/source record.
 for(const anchor of Array.from(clean.querySelectorAll('a[data-original][href]')) as any[]){
  if(anchor.closest('[data-media-record],[data-source-record]'))continue;
  const href=anchor.getAttribute('href');if(!href||!safeRelative(href))continue;
  if(!result.originals.some(o=>o.relativePath===href))result.originals.push({relativePath:href,sha256:anchor.getAttribute('data-sha256')||'',format:anchor.getAttribute('data-format')||href.split('.').pop()||'unknown'});
 }
 for(const pending of pendingSources){const sourceId=byOldId.get(pending.oldId);if(sourceId)pending.block.sourceId=sourceId;}
 for(const item of Array.from(clean.querySelectorAll('footer[data-maviso-metadata] li[data-review-code]')) as any[]){const severity=item.getAttribute('data-review-severity');const originalPath=item.querySelector('a')?.getAttribute('href');const locator=item.getAttribute('data-source-locator');result.issues.push({code:item.getAttribute('data-review-code')||'review',severity:['info','review','error'].includes(severity)?severity:'review',message:item.querySelector('[data-review-message]')?.textContent||item.textContent||'',...(originalPath&&safeRelative(originalPath)?{originalPath}:{}),...(locator?{sourceLocator:locator}:{})});}
 const exportedMedia=new Map<string,{media:MediaAsset;savedState:MediaAsset['state']|undefined}>();
 for(const entry of Array.from(clean.querySelectorAll('footer [data-media-record]')) as any[]){
  const kind=entry.getAttribute('data-media-kind');if(!['image','video','audio','web'].includes(kind))continue;
  const savedState=entry.getAttribute('data-media-state');const state=['link_only','failed','cancelled','unverified'].includes(savedState)?savedState:'unverified';
  const media:MediaAsset={id:id(),kind,title:entry.querySelector('[data-media-title]')?.textContent||'素材',state};
  for(const [field,attr] of [['relativePath','data-media-local'],['posterPath','data-media-poster'],['url','data-media-online'],['captureURL','data-media-capture']] as const){const href=entry.querySelector(`[${attr}]`)?.getAttribute('href');if(!href)continue;if(field==='url'||field==='captureURL'){if(/^https?:\/\//i.test(href)&&safeHref(href))media[field]=href;}else{const path=localAssetPath(href);if(path)media[field]=path;}}
  const error=entry.querySelector('[data-media-error]')?.textContent;if(error)media.error=error;
  const duration=Number(entry.getAttribute('data-media-duration'));if(Number.isFinite(duration)&&duration>0)media.duration=duration;
  const start=entry.getAttribute('data-media-range-start'),end=entry.getAttribute('data-media-range-end');
  if(kind==='video'&&start?.trim()&&end?.trim()){
   const range={start:Number(start),end:Number(end)};
   if(validVideoRange(range,media.duration))media.videoRange=range;
  }
  const sourceId=byOldId.get(entry.getAttribute('data-source-id'));if(sourceId)media.sourceId=sourceId;
  result.media.push(media);const old=entry.getAttribute('data-media-id');
  if(old)exportedMedia.set(old,{media,savedState:(['link_only','resolving','downloading','verifying','verified','unverified','failed','cancelled'] as const).find(known=>known===savedState)});
 }
 // If a user removes private data-* attributes while editing/exporting, a clearly labelled
 // media-library footer is still structured context, not ordinary document hyperlinks. Keep
 // its file/online links as collected media (never as SourceRefs or adopted body blocks).
 for(const library of Array.from(clean.querySelectorAll('footer ul[data-media-library],footer h3 + ul')) as Element[]){
  const heading=library.previousElementSibling?.textContent?.trim()||'';
  if(!library.hasAttribute('data-media-library')&&!/^素材库(?:\s*[（(]|$)/.test(heading))continue;
  for(const entry of Array.from(library.querySelectorAll(':scope > li:not([data-media-record])'))){
   const links=Array.from(entry.querySelectorAll('a[href]')) as any[];
   const local=links.map(a=>a.getAttribute('href')).map(h=>h?localAssetPath(h):undefined).find((h):h is string=>!!h);
   const url=links.map(a=>a.getAttribute('href')).find(h=>h&&/^https?:\/\//i.test(h)&&safeHref(h)) as string|undefined;
   if(!local&&!url)continue;
   const extension=(local||url||'').split(/[?#]/)[0].split('.').pop()?.toLowerCase()||'';
   const kind:MediaAsset['kind']=/^(?:mp4|webm)$/i.test(extension)?'video':/^(?:mp3|m4a|wav|ogg)$/i.test(extension)?'audio':/^(?:png|jpe?g|gif|webp)$/i.test(extension)?'image':'web';
   const content=entry.textContent||'';const state:MediaAsset['state']=/\bfailed\b/i.test(content)?'failed':/\bcancelled\b/i.test(content)?'cancelled':/\blink_only\b/i.test(content)?'link_only':'unverified';
   const title=entry.querySelector('span')?.textContent||local||url||'素材';const error=entry.querySelector('p')?.textContent;
   result.media.push({id:id(),kind,title,...(local?{relativePath:local}:{}),...(url?{url}:{}),state,...(error?{error}:{})});
  }
 }
 for(const el of Array.from(clean.querySelectorAll('img[src],video[src],audio[src],source[src]')) as Element[]){
  const path=localAssetPath(el.getAttribute('src'));if(!path)continue;
  const kind=mediaKindFor(el),existing=result.media.find(x=>x.kind===kind&&(localAssetPath(x.relativePath)===path||localAssetPath(x.posterPath)===path));
  if(existing)continue;
  const oldSource=el.closest('[data-source-id]')?.getAttribute('data-source-id'),sourceId=oldSource?byOldId.get(oldSource):undefined;
  const poster=el.localName==='video'?localAssetPath(el.getAttribute('poster')):undefined;
  result.media.push({id:id(),kind,title:el.getAttribute('alt')||el.getAttribute('title')||path,relativePath:path,...(poster?{posterPath:poster}:{}),state:'unverified',...(sourceId?{sourceId}:{})});
 }
 for(const el of Array.from(clean.querySelectorAll('video[poster]')) as Element[]){
  const poster=localAssetPath(el.getAttribute('poster'));if(!poster||result.media.some(x=>x.kind==='image'&&(localAssetPath(x.relativePath)===poster||localAssetPath(x.posterPath)===poster)))continue;
  const oldSource=el.closest('[data-source-id]')?.getAttribute('data-source-id'),sourceId=oldSource?byOldId.get(oldSource):undefined;
  result.media.push({id:id(),kind:'image',title:el.getAttribute('title')||poster,relativePath:poster,state:'unverified',...(sourceId?{sourceId}:{})});
 }
 for(const {block,oldId,element} of pendingMedia){
  const record=exportedMedia.get(oldId);if(!record)continue;
  const {media,savedState}=record;
  block.mediaId=media.id;block.kind=media.kind==='web'?'quote':media.kind;block.sourceId??=media.sourceId;
  // A portable figure is regenerated from the linked media, outside its editable caption.
  const projection=[element,...element.children].find(child=>child.localName==='figure'&&child.getAttribute('data-media-rendered')===oldId);
  if(!projection||!savedState)continue;
  const attributes=['data-media-id','data-source-id','data-review','data-block-id'];
  const candidate=projection.cloneNode(true) as Element;
  if(projection===element)for(const attr of attributes)candidate.removeAttribute(attr);
  const authored=sanitizeContentHTML(candidate.outerHTML);
  const savedMedia={...media,id:oldId,state:savedState};
  // A saved state does not carry the original decode evidence for a verified player.
  const generated=authored===sanitizeContentHTML(mediaFigure(savedMedia))||
   (savedState==='verified'&&authored===sanitizeContentHTML(mediaFigure(savedMedia,true)));
  if(!generated)continue;
  if(projection===element){block.html='';continue;}
  projection.remove();
  const wrapper=element.localName==='div'&&onlyAttributes(element,attributes);
  block.html=sanitizeContentHTML(wrapper?element.innerHTML:element.outerHTML);
 }
 const draftText=(standardHTML||standardMarkdown)?clean.querySelector('footer[data-maviso-metadata] [data-maviso-generation-draft]')?.textContent:undefined;
 if(draftText&&draftText.length<=1024*1024){
  let draft:unknown;
  try{draft=JSON.parse(draftText)}catch{/* Ignore invalid optional generation requirements. */}
  if(isGenerationDraft(draft))result.generationDraft={
   ...draft,
   requiredBlockIds:draft.requiredBlockIds.flatMap(id=>savedBlocks.get(id)??[]),
   referenceImageIds:draft.referenceImageIds.flatMap(id=>exportedMedia.get(id)?.media.id??[]),
  };
 }
 assertDocument(result);return result;
}
function mediaPlayable(media:MediaAsset):boolean {return media.state==='verified'&&media.verification?.decoded===true&&media.verification.fragmentsComplete!==false;}
function mediaStatus(media:MediaAsset,playable=mediaPlayable(media)):string {if(media.kind==='image')return media.state==='verified'?'图像已验证（重新打开后需重验）':'图像尚未验证';if(media.kind==='web')return '在线来源链接';return playable?'本地媒体已验证（重新打开后需重验）':`${media.state}：尚未验证或未完成，不代表完整媒体`;}
function mediaFigure(media:MediaAsset,playable=mediaPlayable(media)):string {
 const local=media.relativePath&&safeRelative(media.relativePath)?media.relativePath:undefined,poster=media.posterPath&&safeRelative(media.posterPath)?media.posterPath:undefined;
 let visual='';if(media.kind==='image'&&local)visual=`<img src="${escapeHTML(local)}" alt="${escapeHTML(media.title)}">`;
 else if((media.kind==='video'||media.kind==='audio')&&local&&playable)visual=`<${media.kind} controls src="${escapeHTML(local)}"${media.kind==='video'&&poster?` poster="${escapeHTML(poster)}"`:''}></${media.kind}>`;
 else if(poster)visual=`<img src="${escapeHTML(poster)}" alt="${escapeHTML(media.title)}（封面）">`;
 const online=media.url&&/^https?:\/\//i.test(media.url)&&safeHref(media.url)?` <a href="${escapeHTML(media.url)}">在线来源</a>`:'';
 const localLink=local?` <a href="${escapeHTML(local)}">本地资源${media.kind!=='image'&&!playable?'（待核验）':''}</a>`:'';
 return `<figure data-media-rendered="${escapeHTML(media.id)}">${visual}<figcaption>${escapeHTML(media.title)} — ${escapeHTML(mediaStatus(media,playable))}${localLink}${online}</figcaption></figure>`;
}
function serializeBlock(block:ContentBlock,snapshot:DocumentSnapshot):string {
 const doc=new DOMParser().parseFromString(`<html><body>${sanitizeContentHTML(block.html)}</body></html>`,'text/html');
 const figureFor=(item:MediaAsset):Element=>{const holder=doc.createElement('div',undefined);holder.innerHTML=mediaFigure(item);return holder.firstElementChild!;};
 const media=block.mediaId?snapshot.media.find(m=>m.id===block.mediaId):undefined;
 if(media){
  const rendered=Array.from(doc.querySelectorAll('figure[data-media-rendered]')) as Element[];
  const localPaths=new Set([media.relativePath,media.posterPath].map(value=>localAssetPath(value)).filter((value):value is string=>!!value));
  const references=(node:Element)=>localPaths.has(localAssetPath(node.getAttribute('src'))??'')||(node.localName==='video'&&localPaths.has(localAssetPath(node.getAttribute('poster'))??''));
  const represented=(Array.from(doc.querySelectorAll('img,video,audio,source')) as Element[]).some(references);
  const targets=rendered.filter(node=>node.getAttribute('data-media-rendered')===media.id);
  if(!mediaPlayable(media)&&['video','audio'].includes(media.kind))for(const player of Array.from(doc.querySelectorAll('video,audio')) as Element[]){
   if(localAssetPath(player.getAttribute('src'))&&references(player)||Array.from(player.querySelectorAll('source[src]')).some(references))targets.push(player);
  }
  if(targets.length)for(const target of targets)target.replaceWith(figureFor(media));
  else if(!represented)doc.body.appendChild(figureFor(media));
 }
 const mediaByPath=new Map<string,MediaAsset[]>();
 for(const item of snapshot.media)for(const value of [item.relativePath,item.posterPath]){const normalized=localAssetPath(value);if(normalized){const items=mediaByPath.get(normalized)??[];if(!items.includes(item))items.push(item);mediaByPath.set(normalized,items);}}
 for(const player of Array.from(doc.querySelectorAll('video,audio')) as Element[]){
  const paths=[player.getAttribute('src'),...Array.from(player.querySelectorAll('source[src]')).map(source=>source.getAttribute('src'))];
  const item=paths.map(value=>localAssetPath(value)).flatMap(value=>value?mediaByPath.get(value)??[]:[]).find(media=>media.kind===player.localName&&!mediaPlayable(media));
  if(item)player.replaceWith(figureFor(item));
 }
 let el=doc.body.children.length===1?doc.body.firstElementChild:undefined;
 if(!el){const wrapper=doc.createElement('div',undefined);while(doc.body.firstChild)wrapper.appendChild(doc.body.firstChild);doc.body.appendChild(wrapper);el=wrapper;}
 if(snapshot.generationDraft?.requiredBlockIds.includes(block.id))el!.setAttribute('data-block-id',block.id);
 if(block.sourceId)el!.setAttribute('data-source-id',block.sourceId);if(block.mediaId)el!.setAttribute('data-media-id',block.mediaId);if(block.review)el!.setAttribute('data-review',block.review);
 return doc.body.innerHTML;
}
function sourceRecord(source:SourceRef):string {
 const text=(value:string)=>escapeHTML(value).replace(/\r/g,'&#13;').replace(/\n/g,'&#10;');
 const href=source.relativePath||source.url;const title=href&&safeHref(href)?`<a data-source-title="true" href="${escapeHTML(href)}">${text(source.title)}</a>`:`<span data-source-title="true">${text(source.title)}</span>`;
 return `<li data-source-record="true" data-source-id="${escapeHTML(source.id)}" data-source-captured-at="${escapeHTML(source.capturedAt)}">${title}${source.relativePath&&source.url&&safeHref(source.url)?` <a data-source-online="true" href="${escapeHTML(source.url)}">原始在线来源</a>`:''}${source.locator!==undefined?` — <span data-source-locator-text="true">${text(source.locator)}</span>`:''}${source.contextBefore!==undefined?`<p>前文：<span data-source-context-before="true">${text(source.contextBefore)}</span></p>`:''}${source.excerpt!==undefined?`<blockquote data-source-excerpt="true">${text(source.excerpt)}</blockquote>`:''}${source.contextAfter!==undefined?`<p>后文：<span data-source-context-after="true">${text(source.contextAfter)}</span></p>`:''}</li>`;
}
function mediaRecord(media:MediaAsset):string {
 const link=(path:string|undefined,attr:string,label:string,online=false)=>path&&(online?/^https?:\/\//i.test(path)&&safeHref(path):safeRelative(path))?` <a ${attr}="true" href="${escapeHTML(path)}">${label}</a>`:'';
 return `<li data-media-record="true" data-media-id="${escapeHTML(media.id)}" data-media-kind="${escapeHTML(media.kind)}" data-media-state="${escapeHTML(media.state)}"${media.sourceId?` data-source-id="${escapeHTML(media.sourceId)}"`:''}${media.duration?` data-media-duration="${media.duration}"`:''}${media.videoRange?` data-media-range-start="${media.videoRange.start}" data-media-range-end="${media.videoRange.end}"`:''}><span data-media-title="true">${escapeHTML(media.title)}</span> — ${escapeHTML(mediaStatus(media))}${media.videoRange?` · 使用区间 ${media.videoRange.start}–${media.videoRange.end} 秒`:''}${link(media.relativePath,'data-media-local','本地资源')}${link(media.posterPath,'data-media-poster','封面')}${link(media.url,'data-media-online','在线来源',true)}${link(media.captureURL,'data-media-capture','获取地址',true)}${media.error?`<p data-media-error="true">${escapeHTML(media.error)}</p>`:''}</li>`;
}
function metadataFooter(snapshot:DocumentSnapshot):string {
 const origins=snapshot.originals.filter(o=>safeRelative(o.relativePath)).map(o=>`<li><a href="${escapeHTML(o.relativePath)}" data-original="true" data-sha256="${escapeHTML(o.sha256)}" data-format="${escapeHTML(o.format)}">原文件（${escapeHTML(o.format)}）</a></li>`).join('');
 const sources=snapshot.sources.map(sourceRecord).join('');const library=snapshot.media.map(mediaRecord).join('');
 const issues=snapshot.issues.map(i=>`<li data-review-code="${escapeHTML(i.code)}" data-review-severity="${escapeHTML(i.severity)}"${i.sourceLocator?` data-source-locator="${escapeHTML(i.sourceLocator)}"`:''}><span data-review-message="true">${escapeHTML(i.message)}</span>${i.originalPath&&safeRelative(i.originalPath)?` <a href="${escapeHTML(i.originalPath)}">查看原文件</a>`:''}</li>`).join('');
 const draft=snapshot.generationDraft?`<details><summary>生成要求</summary><pre data-maviso-generation-draft="true">${escapeHTML(JSON.stringify(snapshot.generationDraft))}</pre></details>`:'';
 return origins||sources||issues||library||draft?`<footer data-maviso-metadata="true"><h2>来源与原文件</h2><ul>${origins}${sources}</ul>${library?`<h3>素材库（仅收集不等于采用）</h3><ul data-media-library="true">${library}</ul>`:''}${issues?`<h3>待核对</h3><ul>${issues}</ul>`:''}${draft}</footer>`:'';
}
function onlyAttributes(element:any,allowed:string[]=[]):boolean {return Array.from(element.attributes as Iterable<Attr>).every(attribute=>allowed.includes(attribute.name.toLowerCase()));}
function markdownText(text:string):string {
 const tick=String.fromCharCode(96);
 return text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\\/g,'\\\\').replace(/\*/g,'\\*').replace(/_/g,'\\_').replace(/\[/g,'\\[').replace(/\]/g,'\\]').replace(/#/g,'\\#').replace(/\|/g,'\\|').replace(new RegExp(tick,'g'),'\\'+tick)
  .replace(/(^|\n)([ \t]{0,3})(-{3,}|=+)(?=[ \t]*$)/g,(_,line,prefix,marker)=>line+prefix+'\\'+marker)
  .replace(/(^|\n)([ \t]{0,3})([-+])(?=[ \t]|$)/g,(_,line,prefix,marker)=>line+prefix+'\\'+marker)
  .replace(/(^|\n)([ \t]{0,3})(\d{1,9})([.)])(?=[ \t]|$)/g,(_,line,prefix,number,punctuation)=>line+prefix+number+'\\'+punctuation);
}
function markdownInline(node:any,inTableCell=false):string|undefined {
 if(node.nodeType===3)return markdownText(node.nodeValue||'');
 if(node.nodeType!==1)return '';
 const tag=String(node.localName||'').toLowerCase(),children=Array.from(node.childNodes as Iterable<any>);
 const inline=():string|undefined=>{let value='';for(const child of children){const part=markdownInline(child,inTableCell);if(part===undefined)return undefined;value+=part;}return value;};
 if(tag==='br')return onlyAttributes(node)?'  \n':undefined;
 if(tag==='img'){
  if(!onlyAttributes(node,['src','alt','title']))return undefined;
  const src=node.getAttribute('src')||'',alt=node.getAttribute('alt')||'';
  if(!src||!safeHref(src))return undefined;
  const title=node.getAttribute('title');let destination=src.replaceAll(' ','%20');
  if(inTableCell)destination=destination.replace(/\|/g,'%7C');
  return '!['+markdownText(alt)+']('+destination+(title?' "'+markdownTitle(title,inTableCell)+'"':'')+')';
 }
 if(tag==='code'&&onlyAttributes(node)) {
  const tick=String.fromCharCode(96),rawText=String(node.textContent||''),text=inTableCell?rawText.replace(/\|/g,'\\|'):rawText,runs=text.match(new RegExp(tick+'+','g'))||[],fence=tick.repeat(Math.max(1,...runs.map(run=>run.length+1)));
  const padded=/^\s|\s$/.test(text)&&!/^\s+$/.test(text);
  return fence+(padded?' ':'')+text+(padded?' ':'')+fence;
 }
 const value=inline();if(value===undefined)return undefined;
 if(tag==='strong'||tag==='b')return onlyAttributes(node)?'**'+value+'**':undefined;
 if(tag==='em'||tag==='i')return onlyAttributes(node)?'*'+value+'*':undefined;
 if(tag==='s')return onlyAttributes(node)?'~~'+value+'~~':undefined;
 if(tag==='a'){
  if(!onlyAttributes(node,['href','title']))return undefined;
  const href=node.getAttribute('href');if(!href||!safeHref(href))return undefined;
  const title=node.getAttribute('title');let destination=href.replaceAll(' ','%20').replace(/\(/g,'%28').replace(/\)/g,'%29');
  if(inTableCell)destination=destination.replace(/\|/g,'%7C');
  return '['+value+']('+destination+(title?' "'+markdownTitle(title,inTableCell)+'"':'')+')';
 }
 if(tag==='span'&&onlyAttributes(node))return value;
 return undefined;
}
function markdownInlineChildren(element:any,inTableCell=false):string|undefined {
 let value='';for(const child of Array.from(element.childNodes as Iterable<any>)){const part=markdownInline(child,inTableCell);if(part===undefined)return undefined;value+=part;}return value;
}
function markdownTitle(title:string,inTableCell:boolean):string {return title.replaceAll('"','\\"').replace(/\|/g,inTableCell?'\\|':'|');}

function markdownList(element:any):string|undefined {
 const tag=String(element.localName||'').toLowerCase(),ordered=tag==='ol';
 if(!['ol','ul'].includes(tag)||!onlyAttributes(element,ordered?['start']:[]))return undefined;
 const items=Array.from(element.children as Iterable<any>);if(!items.length||items.some((item:any)=>item.localName!=='li'||!onlyAttributes(item)))return undefined;
 let number=Math.max(1,Number(element.getAttribute('start'))||1);
 const lines:string[]=[];
 for(const item of items){
  const value=markdownInlineChildren(item);if(value===undefined||value.includes('\n'))return undefined;
  lines.push((ordered?number++ + '. ':'- ')+value);
 }
 return lines.join('\n');
}
function markdownTable(element:any):string|undefined {
 if(!onlyAttributes(element)||element.querySelector('table table'))return undefined;const wrappers=Array.from(element.querySelectorAll('thead,tbody,tfoot,colgroup,col') as NodeListOf<any>);if(wrappers.some(wrapper=>!onlyAttributes(wrapper)))return undefined;
 const rows=Array.from(element.querySelectorAll('tr') as NodeListOf<any>);
 if(rows.length<1||rows.some(row=>!onlyAttributes(row)))return undefined;
 const cells=rows.map(row=>Array.from(row.children as Iterable<any>));
 if(!cells[0].length||cells[0].some((cell:any)=>cell.localName!=='th')||cells.some(row=>row.length!==cells[0].length))return undefined;
 const values:string[][]=[];
 for(const row of cells){
  const line:string[]=[];
  for(const cell of row){
   if(!['th','td'].includes(cell.localName)||!onlyAttributes(cell))return undefined;
   const value=markdownInlineChildren(cell,true);if(value===undefined||value.includes('\n'))return undefined;
   line.push(value);
  }
  values.push(line);
 }
 return '| '+values[0].join(' | ')+' |\n| '+values[0].map(()=> '---').join(' | ')+' |'+values.slice(1).map(row=>'\n| '+row.join(' | ')+' |').join('');
}
function markdownBlock(block:ContentBlock,snapshot:DocumentSnapshot):string {
 const html=serializeBlock(block,snapshot);
 if(block.sourceId||block.mediaId||block.review)return html;
 const dom=new DOMParser().parseFromString('<html><body>'+html+'</body></html>','text/html');
 if(dom.body.children.length!==1)return html;
 const element=dom.body.firstElementChild as any,tag=String(element.localName||'').toLowerCase();
 if(/^h[1-6]$/.test(tag)){
  if(!onlyAttributes(element))return html;
  const value=markdownInlineChildren(element);return value===undefined?html:'#'.repeat(Number(tag[1]))+' '+value;
 }
 if(tag==='p'){
  if(!onlyAttributes(element))return html;
  const value=markdownInlineChildren(element);return value===undefined?html:value;
 }
 if(tag==='blockquote'){
  if(!onlyAttributes(element))return html;
  const paragraphs=Array.from(element.children as Iterable<any>);if(!paragraphs.length||paragraphs.some((child:any)=>child.localName!=='p'||!onlyAttributes(child)))return html;
  const lines=paragraphs.map((child:any)=>markdownInlineChildren(child));if(lines.some(value=>value===undefined))return html;
  return (lines as string[]).map(value=>value.split('\n').map(line=>'> '+line).join('\n')).join('\n>\n');
 }
 if(tag==='ul'||tag==='ol')return markdownList(element)??html;
 if(tag==='pre'){
  if(!onlyAttributes(element)||element.children.length!==1||element.firstElementChild?.localName!=='code')return html;
  const code=element.firstElementChild as any;if(!onlyAttributes(code))return html;
  const text=String(code.textContent||''),tick=String.fromCharCode(96),runs=text.match(new RegExp(tick+'+','g'))||[],fence=tick.repeat(Math.max(3,...runs.map(run=>run.length+1)));
  return fence+'\n'+text+(text.endsWith('\n')?'':'\n')+fence;
 }
 if(tag==='table')return markdownTable(element)??html;
 return html;
}
function subtitleHTML(snapshot:DocumentSnapshot):string {
 return snapshot.subtitle?`<p data-maviso-subtitle="true">${escapeHTML(snapshot.subtitle)}</p>`:'';
}
export function serializeHTML(snapshot:DocumentSnapshot):string {
 assertDocument(snapshot);
 const sections=snapshot.sections.map(s=>`<section data-maviso-section="${escapeHTML(s.id)}"><h2>${escapeHTML(s.title)}</h2>${s.blocks.map(b=>serializeBlock(b,snapshot)).join('\n')}</section>`).join('\n');
 return `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(snapshot.title)}</title><style>body{max-width:1000px;margin:2rem auto;padding:1rem;font:16px/1.6 system-ui,sans-serif;color:#222;background:#fff}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #aaa;padding:.35em;vertical-align:top}img,video{max-width:100%;height:auto}aside,figure{border-left:3px solid #aaa;padding-left:1em}a{overflow-wrap:anywhere}</style></head><body><header data-maviso-title="true"><h1>${escapeHTML(snapshot.title)}</h1>${subtitleHTML(snapshot)}</header><article>${sections}</article>${metadataFooter(snapshot)}</body></html>`;
}
function expandMarkdownSections(source:string):string {
 let tokenPrefix='MAVISO_MD_TOKEN_';
 while(source.includes(tokenPrefix))tokenPrefix+='_';
 const wrappers:string[]=[];
 const masked=source.replace(/<section data-maviso-section="[^"]+">|<\/section>|<\/?h2>/g,markup=>{const token=tokenPrefix+'W'+wrappers.length+'Z';wrappers.push(markup);return token;});
 const restoreWrappers=(value:string):string=>wrappers.reduce((output,markup,index)=>output.replaceAll(tokenPrefix+'W'+index+'Z',markup),value);
 const codeBlocks:string[]=[];let lexed='';
 for(const token of marked.lexer(masked)){
  if(token.type==='code'){codeBlocks.push(restoreWrappers(token.raw));lexed+=tokenPrefix+'C'+(codeBlocks.length-1)+'Z';}
  else lexed+=restoreWrappers(token.raw);
 }
 const restoreCode=(value:string):string=>codeBlocks.reduce((output,code,index)=>output.replaceAll(tokenPrefix+'C'+index+'Z',code),value);
 const expanded=lexed.replace(/<section data-maviso-section="([^"]+)">\s*<h2>([\s\S]*?)<\/h2>\s*([\s\S]*?)<\/section>/g,(_,sectionId,sectionTitle,body)=>'<section data-maviso-section="'+sectionId+'"><h2>'+sectionTitle+'</h2>'+(marked.parse(restoreCode(body),{async:false,gfm:true}) as string)+'</section>');
 return restoreCode(expanded);
}
const escapeMarkdownTitle=(title:string):string=>escapeHTML(title.replace(/[\r\n]/g,' ')).replace(/[\\`*_\[\]]/g,'\\$&');
export function parseMarkdown(text:string,title?:string):DocumentSnapshot {
 if(text.length>32_000_000)throw new Error('Markdown exceeds the text limit');
 const firstLine=/^# ([^\r\n]*)/.exec(text)?.[1];
 const decoded=firstLine?.replace(/\\([\\`*_\[\]])/g,'$1').replace(/&(?:amp|lt|gt|quot|#39);/g,
  entity=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[entity]!));
 const savedTitle=decoded!==undefined&&escapeMarkdownTitle(decoded)===firstLine?decoded:undefined;
 return parseStandardHTML(marked.parse(expandMarkdownSections(text),{async:false,gfm:true}) as string,title,savedTitle);
}
export function serializeMarkdown(snapshot:DocumentSnapshot):string {
 assertDocument(snapshot);
 const title=escapeMarkdownTitle(snapshot.title);
 const subtitle=subtitleHTML(snapshot);
 let out=`# ${title}\n\n${subtitle?subtitle+'\n\n':''}`;
 // The existing wrapper distinguishes the document title from body H1s; parseMarkdown expands Markdown inside it.
 // Complex tables, source links and media keep their ordinary HTML representations.
 for(const section of snapshot.sections)out+='<section data-maviso-section="'+escapeHTML(section.id)+'">\n<h2>'+escapeHTML(section.title)+'</h2>\n'+section.blocks.map(block=>markdownBlock(block,snapshot)).join('\n\n')+'\n</section>\n\n';
 return out+metadataFooter(snapshot)+'\n';
}
