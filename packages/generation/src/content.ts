import {parseHTML} from 'linkedom';
import sanitizeHtml from 'sanitize-html';
import type {ContentBlock,GenerationRequest,GenerationPlan,PlanPage,MediaAsset,SourceRef} from '../../contracts/src/index.ts';
import {adopted,fail} from './planning.ts';
import {blockMediaKind,matchMediaNode,matchMediaPoster,mediaNodeKind} from '../../document/src/media-references.ts';
export const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function cleanHTML(html:string):string {return sanitizeHtml(html,{allowedTags:['p','div','span','h1','h2','h3','h4','h5','h6','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','caption','img','figure','figcaption','blockquote','strong','b','em','i','u','s','sup','sub','br','a','hr','video','audio','source'],allowedAttributes:{'*':['data-media-id'],a:['href','title'],img:['src','alt'],video:['src','poster'],audio:['src'],source:['src'],td:['colspan','rowspan'],th:['colspan','rowspan'],ol:['start','type'],li:['value']},allowedSchemes:['http','https'],allowProtocolRelative:false});}
export interface Cell {text:string;colspan:number;rowspan:number;header:boolean}
export type Element = {kind:'text';text:string;role:'body'|'heading'|'caption'|'quote';blockId?:string;semanticHTML?:string}|{kind:'table';rows:Cell[][];columns:number;blockId?:string}|{kind:'media';mediaId:string;blockId?:string};
export interface PageContent {page:PlanPage;elements:Element[];sources:SourceRef[];htmlBlocks:{id:string;html:string}[]}
function plain(node:any):string {if(node.nodeType===3)return node.textContent??'';if(node.nodeType!==1)return '';if(node.tagName==='BR')return '\n';if(['IMG','VIDEO','AUDIO','SOURCE'].includes(node.tagName))return '';const result=Array.from(node.childNodes??[]).map(plain).join('');return result+(['P','DIV','LI','H1','H2','H3','H4','H5','H6','BLOCKQUOTE','FIGCAPTION'].includes(node.tagName)?'\n':'');}
function associatedBlockMedia(block:ContentBlock,media:MediaAsset[]):MediaAsset|undefined {
 if(!block.mediaId)return undefined;
 const item=media.find(media=>media.id===block.mediaId),kind=blockMediaKind(block);
 return item&&(!kind||item.kind===kind)?item:undefined;
}
export function blockMediaIds(block:ContentBlock,media:MediaAsset[]):string[]{
 const ids:string[]=[];const associated=associatedBlockMedia(block,media);if(associated)ids.push(associated.id);
 const {document}=parseHTML('<html><body>'+cleanHTML(block.html)+'</body></html>');
 for(const node of document.querySelectorAll('img,video,audio,source')){
  const item=matchMediaNode(node,media),poster=matchMediaPoster(node,media);
  if(item)ids.push(item.id);
  if(poster)ids.push(poster.id);
 }
 return [...new Set(ids)];
}
export function mediaForNode(node:any,block:ContentBlock,media:MediaAsset[]):MediaAsset {
 const kind=mediaNodeKind(node);if(!kind)fail('missing_media','An inline media element has no supported media kind.');
 let item=matchMediaNode(node,media);
 const explicit=node.getAttribute('data-media-id');
 if(!item&&explicit===null&&['VIDEO','AUDIO'].includes(node.tagName)){
  for(const source of node.querySelectorAll('source')){item=matchMediaNode(source,media);if(item)break;}
 }
 if(!item&&explicit===null)item=associatedBlockMedia(block,media);
 if(!item||item.kind!==kind)fail('missing_media','An inline image or media has no adopted media record of the same kind. Relink the source asset before export.');
 return item;
}
export function materialize(request:GenerationRequest,plan:GenerationPlan):PageContent[]{const selected=adopted(request);const blocks=new Map(selected.blocks.map(b=>[b.id,b]));return plan.pages.map(page=>{const elements:Element[]=page.body.filter(t=>t.trim()).map(text=>({kind:'text',text,role:'body'}));const seenMedia=new Set<string>();const htmlBlocks:{id:string;html:string}[]=[];
 for(const id of page.blockIds){const block=blocks.get(id)!;const associated=associatedBlockMedia(block,selected.media);if(block.mediaId&&!associated)fail('missing_media','Block '+id+' references media with a missing or different media kind.');const html=cleanHTML(block.html);htmlBlocks.push({id,html});const {document}=parseHTML('<html><body>'+html+'</body></html>');const before=elements.length;
 const visit=(node:any):void=>{if(node.nodeType===3){const text=(node.textContent??'').trim();if(text)elements.push({kind:'text',text,role:'body',blockId:id});return;}if(node.nodeType!==1)return;
 if(['UL','OL'].includes(node.tagName)&&!node.querySelector('img,video,audio,table')){const start=Number(node.getAttribute('start')||1);const items=Array.from(node.children as any[]).filter((li:any)=>li.tagName==='LI');const text=items.map((li:any,i:number)=>(node.tagName==='OL'?(start+i)+'. ':'• ')+plain(li).trim()).join('\n');if(text)elements.push({kind:'text',text,role:'body',blockId:id,semanticHTML:cleanHTML(node.outerHTML)});return;}
 if(node.tagName==='TABLE'){if(node.querySelector('table'))fail('unsupported_table','Nested tables need to be split into separate editable tables before generation. No content was discarded.');const rows:Cell[][]=[];let columns=0;for(const row of node.querySelectorAll('tr')){const cells:Cell[]=[];for(const cell of row.children){if(!['TD','TH'].includes(cell.tagName))continue;const colspan=Number(cell.getAttribute('colspan')||1),rowspan=Number(cell.getAttribute('rowspan')||1);if(!Number.isSafeInteger(colspan)||!Number.isSafeInteger(rowspan)||colspan<1||rowspan<1||colspan>20||rowspan>100)fail('invalid_table','Invalid or unsupported merged-cell span.');cells.push({text:plain(cell).trim(),colspan,rowspan,header:cell.tagName==='TH'});}if(cells.length){rows.push(cells);columns=Math.max(columns,cells.reduce((sum,c)=>sum+c.colspan,0));}}if(!rows.length||columns>12)fail('table_overflow','Table is empty or has too many columns to fit.');elements.push({kind:'table',rows,columns,blockId:id});for(const image of node.querySelectorAll('img,video,audio'))visit(image);const caption=node.querySelector('caption');if(caption?.textContent)elements.push({kind:'text',text:caption.textContent,role:'caption',blockId:id});return;}
 if(['IMG','VIDEO','AUDIO'].includes(node.tagName)){const media=mediaForNode(node,block,selected.media);if(!seenMedia.has(media.id)){elements.push({kind:'media',mediaId:media.id,blockId:id});seenMedia.add(media.id);}return;}
 if(node.querySelector('table, img, video, audio')){for(const child of node.childNodes)visit(child);return;}
 const text=plain(node).trim();if(text)elements.push({kind:'text',text,role:/^H[1-6]$/.test(node.tagName)?'heading':node.tagName==='FIGCAPTION'?'caption':node.tagName==='BLOCKQUOTE'?'quote':'body',blockId:id});};
 for(const child of document.body.childNodes)visit(child);if(associated&&!seenMedia.has(associated.id)){elements.push({kind:'media',mediaId:associated.id,blockId:id});seenMedia.add(associated.id);}if(elements.length===before)fail('unrepresented_block','Block '+id+' has no representable visible content. It cannot be claimed as preserved.');}
 for(const id of page.mediaIds)if(!seenMedia.has(id)){elements.push({kind:'media',mediaId:id});seenMedia.add(id);}
 if(page.review)elements.push({kind:'text',text:'待核对：'+page.review,role:'caption'});
 const sourceIds=new Set([...page.sourceIds,...page.blockIds.flatMap(id=>blocks.get(id)?.sourceId?[blocks.get(id)!.sourceId!]:[]),...[...seenMedia].flatMap(id=>selected.media.find(m=>m.id===id)?.sourceId?[selected.media.find(m=>m.id===id)!.sourceId!]:[])]);
 return {page,elements,sources:selected.sources.filter(s=>sourceIds.has(s.id)),htmlBlocks};});}
export function provenance(source:SourceRef):string {return [source.title,source.url??source.relativePath,source.locator].filter(Boolean).join(' · ');}
