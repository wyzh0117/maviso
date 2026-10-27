import AdmZip from 'adm-zip';import {imageFormat} from './image.ts';import path from 'node:path';import {createHash} from 'node:crypto';
import {parseXML,attribute as a,child,children,descendants,textOf} from './xml.ts';import type {XNode} from './xml.ts';
import {id,escapeHTML as e,safeHref} from './standard.ts';
import type {DocumentSnapshot,ImportIssue,ContentBlock,MediaAsset} from '../../contracts/src/index.ts';
interface Rel {target:string;external:boolean;type:string}
export interface ExtractedAsset {relativePath:string;data:Buffer}
export interface ParsedOOXML {assets:ExtractedAsset[];coverage:Record<string,number>}
const W=new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main']);
const M=new Set(['http://schemas.openxmlformats.org/officeDocument/2006/math','http://purl.oclc.org/ooxml/officeDocument/math']);
export function extractDOCX(data:Buffer,snapshot:DocumentSnapshot,originalPath:string):ParsedOOXML {
 let end=-1;for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--)if(data.readUInt32LE(i)===0x06054b50&&i+22+data.readUInt16LE(i+20)===data.length){end=i;break;}
 if(end<0)throw new Error('Invalid DOCX ZIP end directory');if(data.readUInt16LE(end+4)||data.readUInt16LE(end+6))throw new Error('Multi-disk DOCX ZIP is not supported');if(data.readUInt16LE(end+10)>5000||data.readUInt16LE(end+8)>5000)throw new Error('DOCX ZIP entry count exceeds 5000');if(data.readUInt32LE(end+12)+data.readUInt32LE(end+16)>end)throw new Error('Invalid DOCX ZIP directory bounds');
 let zip:AdmZip;try{zip=new AdmZip(data);}catch{throw new Error('Invalid DOCX ZIP container');}
 const entries=zip.getEntries();if(entries.length>5000)throw new Error('DOCX exceeds 5000 ZIP entries');const parts=new Map<string,any>();let total=0;
 for(const entry of entries){const name=entry.entryName;if(name.includes('\\')||name.startsWith('/')||name.split('/').some((s:string)=>s==='..'||s==='.')||/[\x00-\x1f]/.test(name)||parts.has(name))throw new Error('Unsafe or duplicate ZIP part path');if((entry.header.flags&1)!==0)throw new Error('Encrypted ZIP documents are not supported');if(((entry.attr>>>16)&0o170000)===0o120000)throw new Error('ZIP symlinks are forbidden');total+=entry.header.size;if(entry.header.size>64_000_000||total>256_000_000)throw new Error('DOCX uncompressed size limit exceeded');parts.set(name,entry);}
 const read=(name:string):Buffer=>{const ent=parts.get(name);if(!ent)throw new Error('Missing DOCX part: '+name);let content:Buffer;try{content=ent.getData();}catch{throw new Error('Corrupt compressed DOCX part: '+name);}if(content.length!==ent.header.size)throw new Error('DOCX part size mismatch');return content;};
 const xml=(name:string)=>parseXML(read(name));
 if(!parts.has('[Content_Types].xml')||!parts.has('_rels/.rels'))throw new Error('Invalid DOCX OPC package: required parts missing');xml('[Content_Types].xml');
 const relCache=new Map<string,Map<string,Rel>>();
 const relationships=(part:string):Map<string,Rel>=>{if(relCache.has(part))return relCache.get(part)!;const p=part?path.posix.join(path.posix.dirname(part),'_rels',path.posix.basename(part)+'.rels'):'_rels/.rels';const map=new Map<string,Rel>();if(parts.has(p)){for(const r of children(xml(p),'Relationship')){const rid=a(r,'Id'),target=a(r,'Target'),type=a(r,'Type')||'';if(!rid||!target||map.has(rid))throw new Error('Invalid or duplicate DOCX relationship');const external=a(r,'TargetMode')==='External';let normalized=target;if(!external){if(/^[a-z][\w+.-]*:/i.test(target)||target.includes('\\')||target.startsWith('/')||/[\x00-\x1f]/.test(target))throw new Error('Unsafe internal DOCX relationship');try{normalized=path.posix.normalize(path.posix.join(path.posix.dirname(part),decodeURIComponent(target)));}catch{throw new Error('Invalid relationship encoding');}if(normalized==='..'||normalized.startsWith('../')||normalized.includes('\\'))throw new Error('DOCX relationship escapes package');}map.set(rid,{target:normalized,external,type});}}relCache.set(part,map);return map;};
 const office=[...relationships('').values()].find(r=>r.type.endsWith('/officeDocument'));if(!office||office.external)throw new Error('No internal Word document relationship');const mainPart=office.target;const root=xml(mainPart);if(root.name!=='document'||!W.has(root.uri))throw new Error('Package is not a Word DOCX document');
 const body=child(root,'body');if(!body)throw new Error('DOCX body missing');
 const coverage:Record<string,number>={paragraphs:0,tables:0,images:0,footnotes:0,endnotes:0,unsupportedObjects:0,placeholders:0};const assets:ExtractedAsset[]=[];const mediaByPath=new Map<string,MediaAsset>();const noteRefs=new Map<string,{prefix:string;noteId:string;locator:string}>();const noteTargets=new Set<string>();
 const issue=(code:string,message:string,locator:string,blockId?:string)=>{const i:ImportIssue={code,severity:'review',message,sourceLocator:locator,originalPath,...(blockId?{blockId}:{})};snapshot.issues.push(i);return i;};
 const placeholder=(code:string,label:string,locator:string):string=>{coverage.placeholders++;coverage.unsupportedObjects++;issue(code,label,locator);return `<span data-review="${e(label)}">待核对：${e(label)} <a href="${e(originalPath)}">查看原文件</a>（${e(locator)}）</span>`;};
 const image=(n:XNode,part:string,locator:string):string=>{const blips=descendants(n,'blip');const vml=descendants(n,'imagedata');const refs=[...blips.map(b=>a(b,'embed')||a(b,'link')),...vml.map(b=>a(b,'id'))].filter(Boolean) as string[];if(!refs.length)return placeholder('unsupported_object','绘图或浮动对象无法重建',locator);let html='';for(const rid of refs){const rel=relationships(part).get(rid);if(!rel){html+=placeholder('missing_relationship','图像关系缺失',locator);continue;}if(rel.external){html+=placeholder('external_relationship','外部图像未自动获取',locator);continue;}if(!parts.has(rel.target)){html+=placeholder('missing_media','图像文件缺失',locator);continue;}const buf=read(rel.target);const hash=createHash('sha256').update(buf).digest('hex');const ext=imageFormat(buf)||'';
 const originalExt=path.posix.extname(rel.target).slice(1).toLowerCase().replace(/[^a-z0-9]/g,'')||'bin';const relativePath=`assets/${hash}.${ext||originalExt}`;if(!assets.some(x=>x.relativePath===relativePath))assets.push({relativePath,data:buf});
 coverage.images++;if(!ext){html+=placeholder('unsupported_image_format',`原图格式 ${originalExt.toUpperCase()} 已保留，当前不可直接编辑`,locator)+`<p><a href="${relativePath}">原图资源</a></p>`;continue;}
 let media=mediaByPath.get(relativePath);if(!media){media={id:id(),kind:'image',title:a(descendants(n,'docPr')[0],'descr')||path.posix.basename(rel.target),relativePath,state:'unverified'};mediaByPath.set(relativePath,media);snapshot.media.push(media);}
 const isFloating=descendants(n,'anchor').length>0;if(isFloating)issue('floating_layout','浮动图像按内容位置保留，原始环绕布局请核对',locator);
 html+=`<img src="${relativePath}" alt="${e(media.title)}">`;
 }return html;};
 const inline=(n:XNode,part:string,locator:string):string=>{
  if(n.name==='#text')return '';
  if(M.has(n.uri)&&['oMath','oMathPara'].includes(n.name))return placeholder('unsupported_equation','公式保留在原文件中，当前为不可编辑对象',locator);
  if(W.has(n.uri))switch(n.name){case 't':case 'delText':return e(textOf(n));case 'tab':return '　';case 'br':case 'cr':return '<br>';case 'r':{let value=n.children.filter(c=>c.name!=='rPr').map(c=>inline(c,part,locator)).join('');const props=child(n,'rPr');if(child(props,'b'))value=`<strong>${value}</strong>`;if(child(props,'i'))value=`<em>${value}</em>`;const vert=a(child(props,'vertAlign'),'val');if(vert==='superscript')value=`<sup>${value}</sup>`;if(vert==='subscript')value=`<sub>${value}</sub>`;return value;}
   case 'hyperlink':{const rid=a(n,'id'),anchor=a(n,'anchor');const rel=rid?relationships(part).get(rid):undefined;const url=anchor?'#'+anchor:rel?.target;const text=n.children.map(c=>inline(c,part,locator)).join('');return url&&safeHref(url)?`<a href="${e(url)}">${text}</a>`:text;}
   case 'drawing':case 'pict':return image(n,part,locator);
   case 'object':return placeholder('unsupported_object','嵌入对象已保留，未执行或激活',locator)+(descendants(n,'imagedata').length?image(n,part,locator):'');
   case 'footnoteReference':case 'endnoteReference':{const noteId=a(n,'id')||'unknown';const prefix=n.name==='footnoteReference'?'fn':'en';noteRefs.set(`${prefix}-${noteId}`,{prefix,noteId,locator});return `<sup id="ref-${prefix}-${e(noteId)}"><a href="#${prefix}-${e(noteId)}">${e(noteId)}</a></sup>`;}
   case 'footnoteRef':case 'endnoteRef':return '';
   case 'instrText':return '';case 'fldChar':return '';case 'bookmarkStart':return a(n,'name')?`<span id="${e(a(n,'name')!)}"></span>`:'';case 'bookmarkEnd':return '';
   case 'rPr':case 'pPr':case 'proofErr':case 'lastRenderedPageBreak':return '';
   case 'del':case 'ins':issue('tracked_revision','修订内容已保留，请核对接受或删除状态',locator);return n.children.map(c=>inline(c,part,locator)).join('');
   case 'sdt':case 'sdtContent':case 'smartTag':case 'customXml':case 'fldSimple':return n.children.map(c=>inline(c,part,locator)).join('');
   case 'commentReference':return placeholder('unsupported_object','批注引用保留在原文件中',locator);
  }
  if(n.name==='AlternateContent'){const fallback=child(n,'Fallback')||child(n,'Choice');return fallback?fallback.children.map(c=>inline(c,part,locator)).join(''):placeholder('unsupported_object','兼容扩展对象无法重建',locator);}
  if(n.name==='Fallback'||n.name==='Choice')return n.children.map(c=>inline(c,part,locator)).join('');
  if(n.name==='txbxContent')return n.children.map((c,i)=>blockHTML(c,part,`${locator}/textbox[${i}]`)).join('');
  if(W.has(n.uri)&&['sdtPr','sdtEndPr','smartTagPr','customXmlPr','permStart','permEnd','commentRangeStart','commentRangeEnd'].includes(n.name))return '';
  if(W.has(n.uri))return placeholder('unsupported_object',`未支持正文对象 ${n.qualified}`,locator)+n.children.map(c=>inline(c,part,locator)).join('');
  if(n.uri&& !W.has(n.uri))return placeholder('unsupported_object',`未支持对象 ${n.qualified}`,locator);
  return n.children.map(c=>inline(c,part,locator)).join('');
 };
 const table=(n:XNode,part:string,locator:string):string=>{
  coverage.tables++;const rows=children(n,'tr');if(rows.length>2000)throw new Error('Table row limit exceeded');
  type Cell={html:string;colspan:number;rowspan:number;header:boolean};
  type Group={html:string;span:number;merge:XNode|undefined;horizontal:boolean;hasContent:boolean};
  const rendered:Cell[][]=[];let active=new Map<number,Cell>();
  for(const [ri,row] of rows.entries()){
   const cells:Cell[]=[],groups:Group[]=[],next=new Map<number,Cell>();const rowProps=child(row,'trPr');
   let col=Number(a(child(rowProps,'gridBefore'),'val')||0);const after=Number(a(child(rowProps,'gridAfter'),'val')||0);
   if(!Number.isInteger(col)||col<0||col>1000||!Number.isInteger(after)||after<0||after>1000)throw new Error('Table grid limit exceeded');
   if(col>0){cells.push({html:'',colspan:col,rowspan:1,header:false});issue('omitted_grid_cells','表格行含省略网格，已保留空位',locator);}
   for(const [ci,tc] of children(row,'tc').entries()){
    const props=child(tc,'tcPr'),span=Number(a(child(props,'gridSpan'),'val')||1),merge=child(props,'vMerge'),horizontal=child(props,'hMerge');
    if(!Number.isInteger(span)||span<1||span>1000)throw new Error('Table column/span limit exceeded');
    const html=tc.children.filter(c=>c.name!=='tcPr').map((c,i)=>blockHTML(c,part,`${locator}/tr[${ri}]/tc[${ci}]/${i}`)).join('');
    const hasContent=!!textOf(tc).trim()||/<(?:img|table|video|audio)\b/.test(html);
    if(horizontal&&a(horizontal,'val')!=='restart'){
     const previous=groups.at(-1);if(previous?.horizontal){previous.span+=span;previous.html+=html;previous.hasContent ||= hasContent;if(a(previous.merge,'val')!==a(merge,'val')||!!previous.merge!==!!merge)issue('invalid_merge','横向合并格的纵向合并状态不一致，请核对原文件',locator);continue;}
     issue('invalid_merge','横向合并单元格缺少起点，已保留为独立单元格',locator);
    }
    groups.push({html,span,merge,horizontal:!!horizontal,hasContent});
   }
   for(const group of groups){
    const {span,merge,html}=group;if(col+span>1000)throw new Error('Table column/span limit exceeded');
    if(merge&&a(merge,'val')!=='restart'){
     const above=active.get(col);if(above&&above.colspan===span){above.rowspan++;for(let x=col;x<col+span;x++)next.set(x,above);if(group.hasContent){above.html+=html;issue('merged_cell_content','纵向合并续格含内容，已保留并需核对原文件',locator);}col+=span;continue;}
     issue('invalid_merge','合并单元格缺少起点，已保留为独立单元格',locator);
    }
    const cell={html,colspan:span,rowspan:1,header:!!child(rowProps,'tblHeader')};cells.push(cell);if(merge)for(let x=col;x<col+span;x++)next.set(x,cell);col+=span;
   }
   if(col+after>1000)throw new Error('Table column/span limit exceeded');if(after){cells.push({html:'',colspan:after,rowspan:1,header:false});issue('omitted_grid_cells','表格行末含省略网格，已保留空位',locator);}
   rendered.push(cells);active=next;
  }
  return `<table><tbody>${rendered.map(row=>`<tr>${row.map(c=>{const tag=c.header?'th':'td';return `<${tag}${c.colspan>1?` colspan="${c.colspan}"`:''}${c.rowspan>1?` rowspan="${c.rowspan}"`:''}>${c.html}</${tag}>`;}).join('')}</tr>`).join('')}</tbody></table>`;
 };
 const blockHTML=(n:XNode,part:string,locator:string):string=>{if(n.name==='#text')return '';if(W.has(n.uri)&&n.name==='tbl')return table(n,part,locator);if(W.has(n.uri)&&n.name==='p'){coverage.paragraphs++;const props=child(n,'pPr');const style=a(child(props,'pStyle'),'val')||'';const heading=/^(?:Heading|标题)([1-6])$/i.exec(style);const content=n.children.filter(c=>c.name!=='pPr').map(c=>inline(c,part,locator)).join('');if(heading)return `<h${heading[1]}>${content}</h${heading[1]}>`;const num=child(props,'numPr');if(num){issue('list_numbering','列表项已保留；编号起点与层级请核对原文件',locator);return `<ul><li>${content}</li></ul>`;}return `<p>${content||'<br>'}</p>`;}
 if(W.has(n.uri)&&['sectPr','bookmarkStart','bookmarkEnd'].includes(n.name))return '';
 if(W.has(n.uri)&&['sdt','sdtContent','customXml','ins','del'].includes(n.name))return n.children.map((c,i)=>blockHTML(c,part,`${locator}/${i}`)).join('');
 return inline(n,part,locator);};
 for(const [i,node]of body.children.entries()){const html=blockHTML(node,mainPart,`${mainPart}/body/${node.name}[${i}]`);if(!html)continue;const block:ContentBlock={id:id(),kind:node.name==='tbl'?'table':/^<h[1-6]/.test(html)?'heading':node.name==='p'?'paragraph':'object',html};snapshot.sections[0].blocks.push(block);}
 for(const rel of relationships(mainPart).values()){if(rel.external){issue('external_relationship','外部关系未自动访问：'+rel.target,mainPart);continue;}const kind=rel.type.split('/').at(-1);if((kind==='footnotes'||kind==='endnotes')&&parts.has(rel.target)){const notes=xml(rel.target),prefix=kind==='footnotes'?'fn':'en';for(const n of children(notes,kind==='footnotes'?'footnote':'endnote')){const nid=a(n,'id')||'';if(Number(nid)<0||a(n,'type'))continue;noteTargets.add(`${prefix}-${nid}`);coverage[kind]++;const html=n.children.map((c,i)=>blockHTML(c,rel.target,`${rel.target}/${nid}/${i}`)).join('');snapshot.sections[0].blocks.push({id:id(),kind:'object',html:`<aside id="${prefix}-${e(nid)}"><h3>${kind==='footnotes'?'脚注':'尾注'} ${e(nid)}</h3>${html}<a href="#ref-${prefix}-${e(nid)}">返回正文</a></aside>`});}}
 if((kind==='header'||kind==='footer')&&parts.has(rel.target)){const header=xml(rel.target);snapshot.sections[0].blocks.push({id:id(),kind:'object',html:`<aside><h3>${kind==='header'?'原稿页眉':'原稿页脚'}</h3>${header.children.map((c,i)=>blockHTML(c,rel.target,`${rel.target}/${i}`)).join('')}</aside>`});}
 if(['comments','chart','diagramData','oleObject','package','aFChunk'].includes(kind||''))snapshot.sections[0].blocks.push({id:id(),kind:'object',html:placeholder('unsupported_object',`原稿部件 ${kind} 保留待核对`,rel.target)});
 }
 for(const [key,ref] of noteRefs)if(!noteTargets.has(key))snapshot.sections[0].blocks.push({id:id(),kind:'object',html:`<aside id="${e(key)}">${placeholder('missing_note',`${ref.prefix==='fn'?'脚注':'尾注'} ${ref.noteId} 正文缺失`,ref.locator)} <a href="#ref-${e(key)}">返回正文</a></aside>`});
 for(const name of parts.keys())if(/(?:^|\/)vbaProject\.bin$/i.test(name))snapshot.issues.push({code:'macros_disabled',severity:'info',message:'原文件包含 VBA 宏部件；只保留原始文件，未执行或转换宏。',sourceLocator:name,originalPath});
 // Parts not exposed by a body anchor must still be acknowledged, not silently dropped.
 for(const name of parts.keys())if(/^word\/(embeddings|diagrams|charts)\//.test(name)&&!name.includes('/_rels/'))snapshot.sections[0].blocks.push({id:id(),kind:'object',html:placeholder('unsupported_object','非正文对象部件已保留',name)});
 return {assets,coverage};
}
