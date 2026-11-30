export {serializeHTML,parseHTML,serializeMarkdown,parseMarkdown,sanitizeContentHTML,documentAssetPaths,localAssetPath} from './standard.ts';
export {serializePlainText,TextLossConfirmationRequiredError} from './plain-text.ts';
import {imageFormat} from './image.ts';
import {readFile,writeFile,mkdir,mkdtemp,rm,stat,lstat,realpath} from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {DOMParser} from 'linkedom';
import AdmZip from 'adm-zip';import {parseXML,children,attribute} from './xml.ts';
import {newDocument,assertDocument} from '../../contracts/src/index.ts';import type {ImportResult,DocumentSnapshot,ImportIssue,ContentBlock} from '../../contracts/src/index.ts';
import {parseHTML,parseMarkdown,sanitizeContentHTML,escapeHTML as e,id,safeRelative,localAssetPath} from './standard.ts';import {extractDOCX} from './ooxml.ts';import type {ExtractedAsset} from './ooxml.ts';import {inspectCFB} from './cfb.ts';import {convertDOC,extractPDFText,checkCancelled} from './convert.ts';import {scanPDFUnsupportedObjects,pdfUnsupportedNotices} from './pdf-objects.ts';
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');const PARSER_VERSION='maviso-document/0.1.0';
const MAX_INPUT=64_000_000;
const EDITABLE_IMPORTS='DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层';
export type ImportProgressStage='checking'|'reading'|'detecting'|'converting'|'parsing'|'checking-references'|'preserving'|'publishing'|'complete';
const importMessages:Record<string,string>={
 import_unsupported_pdf:'无法导入此 PDF：当前环境缺少 PDF 文字层提取组件。原文件未修改。',
 import_pdf_extract_failed:'PDF 无法提取：文件可能损坏、受密码或复制权限保护，或超出导入上限。原文件未修改。',
 import_unsupported_pptx:`Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 ${EDITABLE_IMPORTS}。`,
 import_doc_parse_failed:`无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE_IMPORTS}。`,
 import_docx_parse_failed:`无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE_IMPORTS}。`,
 import_pptx_parse_failed:`无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE_IMPORTS}。`,
 import_unsupported_format:`当前仅支持导入并编辑 ${EDITABLE_IMPORTS}。`
};
function importFailure(code:keyof typeof importMessages,detail?:unknown):Error{
 const message=code.endsWith('_parse_failed')&&detail instanceof Error&&detail.message?`Office document parse failure: ${detail.message}`:importMessages[code];
 return Object.assign(new Error(message),{code});
}
function isZipSignature(data:Buffer):boolean{return data.length>=4&&data.readUInt32LE(0)===0x04034b50;}
function validPPTXPackage(data:Buffer):boolean{
 try{
  if(data.length<22)return false;let end=-1;
  for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--){if(data.readUInt32LE(i)===0x06054b50&&i+22+data.readUInt16LE(i+20)===data.length){end=i;break;}}
  if(end<0||data.readUInt16LE(end+4)!==0||data.readUInt16LE(end+6)!==0)return false;
  const totalEntries=data.readUInt16LE(end+10),entriesOnDisk=data.readUInt16LE(end+8),directorySize=data.readUInt32LE(end+12),directoryOffset=data.readUInt32LE(end+16);
  if(!totalEntries||totalEntries!==entriesOnDisk||totalEntries>5000||directoryOffset+directorySize>end)return false;
  const zip=new AdmZip(data),entries=zip.getEntries();if(entries.length!==totalEntries||entries.length>5000)return false;
  const parts=new Map<string,any>();let uncompressed=0;
  for(const entry of entries){
   const name=entry.entryName,cleanName=name.endsWith('/')?name.slice(0,-1):name;
   if(!cleanName||cleanName.startsWith('/')||cleanName.includes('\\')||cleanName.split('/').some((part:string)=>!part||part==='.'||part==='..')||/[\x00-\x1f]/.test(name)||parts.has(name)||((entry.attr>>>16)&0o170000)===0o120000||(entry.header.flags&1)!==0)return false;
   uncompressed+=entry.header.size;if(entry.header.size>64_000_000||uncompressed>256_000_000)return false;parts.set(name,entry);
  }
  const read=(name:string):Buffer=>{const entry=parts.get(name);if(!entry)throw new Error('missing OPC part');const value=entry.getData();if(value.length!==entry.header.size||value.length>16_000_000)throw new Error('invalid OPC part');return value;};
  const contentTypes=parseXML(read('[Content_Types].xml'));
  if(contentTypes.name!=='Types'||contentTypes.uri!=='http://schemas.openxmlformats.org/package/2006/content-types')return false;
  if(!children(contentTypes,'Override').some(item=>attribute(item,'PartName')==='/ppt/presentation.xml'&&attribute(item,'ContentType')==='application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'))return false;
  const relationships=parseXML(read('_rels/.rels'));
  if(relationships.name!=='Relationships'||relationships.uri!=='http://schemas.openxmlformats.org/package/2006/relationships')return false;
  const officeDocument=children(relationships,'Relationship').find(item=>attribute(item,'Type')?.endsWith('/officeDocument'));
  if(!officeDocument||attribute(officeDocument,'TargetMode')==='External'||!['ppt/presentation.xml','/ppt/presentation.xml'].includes(attribute(officeDocument,'Target')||''))return false;
  const presentation=parseXML(read('ppt/presentation.xml'));
  return presentation.name==='presentation'&&['http://schemas.openxmlformats.org/presentationml/2006/main','http://purl.oclc.org/ooxml/presentationml/main'].includes(presentation.uri);
 }catch{return false;}
}
function validPDFStructure(data:Buffer):boolean{
 if(data.length<16)return false;const ascii=data.toString('latin1');
 if(!/%PDF-(?:1\.[0-7]|2\.0)/.test(ascii.slice(0,1024)))return false;
 const eof=ascii.lastIndexOf('%%EOF');if(eof<0||ascii.length-eof>1024)return false;
 const start=ascii.slice(Math.max(0,eof-512),eof).match(/startxref\s+(\d+)\s*$/);if(!start)return false;
 const offset=Number(start[1]);if(!Number.isSafeInteger(offset)||offset<0||offset>=eof)return false;
 const section=ascii.slice(offset,Math.min(eof,offset+8192));
 const xrefTable=/^xref(?:\s|$)/.test(section),xrefStream=/^\d+\s+\d+\s+obj\b/.test(section)&&/\/Type\s*\/XRef\b/.test(section);
 if(!xrefTable&&!xrefStream)return false;
 // A classic table can be large; its trailer (and /Root) may lie well beyond
 // the first 8 KB. The startxref pointer plus a real xref table is sufficient
 // for conservative format recognition; stream-style xrefs must carry /Root
 // in their own dictionary.
 return xrefTable||/\/Root\s+\d+\s+\d+\s+R\b/.test(section);
}
async function ensureDirectory(dir:string):Promise<void>{try{await mkdir(dir);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}const s=await lstat(dir);if(!s.isDirectory()||s.isSymbolicLink())throw new Error('Unsafe output directory: '+dir);}
function detect(data:Buffer,input:string):string {
 const ext=path.extname(input).toLowerCase();
 if(data.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')))return 'doc';
 if(validPDFStructure(data))return 'pdf';
 if(isZipSignature(data)){
  if(validPPTXPackage(data))throw importFailure('import_unsupported_pptx');
  if(ext==='.pptx')throw importFailure('import_pptx_parse_failed');
  return 'docx';
 }
 if(ext==='.doc')throw importFailure('import_doc_parse_failed');
 if(ext==='.docx')throw importFailure('import_docx_parse_failed');
 if(ext==='.pptx')throw importFailure('import_pptx_parse_failed');
 if(data.includes(0))throw importFailure('import_unsupported_format');
 if(ext==='.html'||ext==='.htm')return 'html';if(ext==='.md'||ext==='.markdown')return 'md';if(ext==='.txt')return 'txt';throw importFailure('import_unsupported_format');
}
async function localHTMLReferences(snapshot:DocumentSnapshot,input:string,assets:ExtractedAsset[],issues:ImportIssue[],originalPath:string,signal?:AbortSignal,resourceRoot?:string):Promise<void>{
 const declared=new Set([...snapshot.originals.map(o=>o.relativePath),...snapshot.sources.flatMap(s=>s.relativePath?[s.relativePath]:[]),...snapshot.media.flatMap(m=>[m.relativePath,m.posterPath].filter((p):p is string=>!!p))]);
 for(const section of snapshot.sections)for(const block of section.blocks){
  const document=new DOMParser().parseFromString('<html><body>'+block.html+'</body></html>','text/html');
  for(const anchor of document.querySelectorAll('a[href]')){
   const href=anchor.getAttribute('href')??'';
   if(!href||/^(?:[a-z][a-z0-9+.-]*:|#|\?|\/\/)/i.test(href)||declared.has(localAssetPath(href)??href.split(/[?#]/)[0]))continue;
   const sourceLocator='link:'+href,existing=issues.find(issue=>issue.code==='local_link_not_copied'&&issue.sourceLocator===sourceLocator);
   if(existing){existing.blockId=block.id;continue;}
   issues.push({code:'local_link_not_copied',severity:'review',blockId:block.id,sourceLocator,originalPath,message:`本地链接“${href}”的附加文件未复制；它不能随整理稿迁移。请从原位置打开，或另行导入所需附件。`});
  }
 }
 const hasLocalReferences=snapshot.originals.some(o=>!!o.relativePath)||snapshot.sources.some(s=>!!s.relativePath)||snapshot.media.some(m=>!!m.relativePath||!!m.posterPath);
 // A selected file grants only that file, not its siblings. Preflight all relative references
 // before even resolving any referenced path; no partial copy precedes consent.
 if(hasLocalReferences&&!resourceRoot)throw Object.assign(new Error('This document references local resources. Explicit permission to its containing folder is required.'),{code:'resource_grant_required'});
 if(!resourceRoot&&!hasLocalReferences)return;
 let base:string;try{if(typeof resourceRoot!=='string'||!path.isAbsolute(resourceRoot))throw new Error('not an absolute grant');const root=await realpath(resourceRoot);if(!(await stat(root)).isDirectory())throw new Error('grant is not a directory');base=await realpath(path.dirname(input));if(base!==root&&!base.startsWith(root+path.sep))throw new Error('input is outside grant');}catch{throw Object.assign(new Error('The resource directory grant is invalid or does not contain the selected document.'),{code:'resource_grant_invalid'});}
 let copiedBytes=0;
 const replacements=new Map<string,string>(),copies=new Map<string,{relativePath:string;hash:string;data:Buffer}>(),missing=new Set<string>();
 const copy=async(relative:string,folder:'assets'|'sources',limit:number)=>{
  checkCancelled(signal);if(!safeRelative(relative))throw new Error('unsafe local reference');const normalized=localAssetPath(relative);if(!normalized)throw new Error('invalid local reference');const previous=copies.get(normalized);if(previous)return previous;
  const src=await realpath(path.join(base,normalized));if(src!==base&&!src.startsWith(base+path.sep))throw new Error('resource leaves input folder');
  const st=await stat(src);if(!st.isFile()||st.size>limit)throw new Error('resource exceeds size limit');
  const data=await readFile(src);if(data.length>limit||(copiedBytes+=data.length)>256_000_000)throw new Error('resource bytes exceed import limit');checkCancelled(signal);
  const hash=sha(data),extension=path.extname(normalized).toLowerCase(),ext=/^\.[a-z0-9]{1,12}$/.test(extension)?extension:'.bin';
  const relativePath=`${folder}/${hash}${ext}`;const result={relativePath,hash,data};copies.set(normalized,result);replacements.set(normalized,relativePath);
  assets.push({relativePath,data});return result;
 };
 // Originals are stronger than ordinary optional links: a missing/tampered original must not
 // be reported as preserved by a successful re-import. Read bytes only; never follow HTML links.
 for(const original of snapshot.originals){
  try{const copied=await copy(original.relativePath,'sources',64_000_000);if(original.sha256&&original.sha256!==copied.hash)throw new Error('original SHA-256 hash mismatch');original.relativePath=copied.relativePath;original.sha256=copied.hash;}
  catch(error){checkCancelled(signal);throw new Error(`Original source could not be preserved: ${original.relativePath} (${error instanceof Error?error.message:String(error)})`);}
 }
 for(const media of snapshot.media){
  for(const field of ['relativePath','posterPath'] as const){const relative=media[field];if(!relative)continue;
   try{const copied=await copy(relative,'assets',32_000_000);const ext=path.extname(copied.relativePath);if((media.kind==='image'||field==='posterPath')&&!imageFormat(copied.data))throw new Error('resource is not a supported image signature');if(!['.png','.jpg','.jpeg','.gif','.webp','.bmp','.mp4','.mov','.m4v','.webm','.mkv','.mp3','.m4a','.wav','.ogg','.opus'].includes(ext))throw new Error('resource type is not supported for inline display');media[field]=copied.relativePath;if(media.state!=='failed'&&media.state!=='cancelled')media.state='unverified';}
   catch(error){checkCancelled(signal);issues.push({code:'missing_local_media',severity:'review',message:`本地资源未复制：${relative}（${error instanceof Error?error.message:String(error)}）`,originalPath});missing.add(localAssetPath(relative)??relative);delete media[field];if(media.state!=='failed'&&media.state!=='cancelled')media.state='unverified';}
  }
 }
 for(const source of snapshot.sources){const relative=source.relativePath;if(!relative)continue;try{const copied=await copy(relative,'sources',128_000_000);source.relativePath=copied.relativePath;}catch(error){checkCancelled(signal);issues.push({code:'missing_local_source',severity:'review',message:`本地来源文件未复制：${relative}（${error instanceof Error?error.message:String(error)}）`,originalPath});missing.add(localAssetPath(relative)??relative);delete source.relativePath;}}
 for(const issue of issues)if(issue.originalPath){const normalized=localAssetPath(issue.originalPath);if(normalized&&replacements.has(normalized))issue.originalPath=replacements.get(normalized)!;}
 for(const section of snapshot.sections)for(const block of section.blocks){
  const doc=new DOMParser().parseFromString(`<html><body>${block.html}</body></html>`,'text/html');
  for(const el of Array.from(doc.querySelectorAll('[src],[poster],[href]')) as any[])for(const attr of ['src','poster','href']){const value=el.getAttribute(attr);if(!value)continue;const normalized=localAssetPath(value);if(normalized&&missing.has(normalized))el.removeAttribute(attr);else if(normalized&&replacements.has(normalized)){const rawPath=value.split(/[?#]/)[0];el.setAttribute(attr,replacements.get(normalized)!+value.slice(rawPath.length));}}
  block.html=sanitizeContentHTML(doc.body.innerHTML);
 }
}
export async function importDocument(inputPath:string,outputDir:string,options:{signal?:AbortSignal;sofficePath?:string;pdfRendererPath?:string;resourceRoot?:string;onStage?:(stage:ImportProgressStage)=>void}={}):Promise<ImportResult>{
 const progress=options.onStage??(()=>{});progress('checking');checkCancelled(options.signal);const info=await stat(inputPath);if(!info.isFile()||info.size>MAX_INPUT)throw new Error('Document input must be a file no larger than 64 MB');progress('reading');const data=await readFile(inputPath);if(data.length>MAX_INPUT)throw new Error('Document input grew beyond size limit');checkCancelled(options.signal);progress('detecting');const format=detect(data,inputPath),hash=sha(data);const originalPath=`sources/${hash}.${format}`;progress(format==='doc'?'converting':'parsing');
 await mkdir(outputDir,{recursive:true});const output=await realpath(outputDir);const temp=await mkdtemp(path.join(output,'.maviso-import-'));
 try {
  let snapshot=newDocument(path.basename(inputPath,path.extname(inputPath)));let coverage:Record<string,number>={};const assets:ExtractedAsset[]=[];let converterVersion:string|undefined,sourcePreview:string|undefined;
  if(format==='docx'){let parsed;try{parsed=extractDOCX(data,snapshot,originalPath);}catch(error){throw importFailure('import_docx_parse_failed',error);}assets.push(...parsed.assets);coverage=parsed.coverage;}
  else if(format==='doc'){
   let inventory;try{inventory=inspectCFB(data);}catch(error){throw importFailure('import_doc_parse_failed',error);}checkCancelled(options.signal);const converted=await convertDOC(data,temp,options);converterVersion=converted.version;let parsed;try{parsed=extractDOCX(converted.docx,snapshot,originalPath);}catch(error){throw importFailure('import_doc_parse_failed',error);}assets.push(...parsed.assets);coverage={...parsed.coverage,legacyStreams:inventory.streams.length,legacyEmbeddedObjects:inventory.embeddedObjects.length};
   snapshot.issues.push({code:'legacy_conversion',severity:'review',message:'此视图由二进制 DOC 转换；分页、公式、浮动布局可能改变。原文件完整保留，不能视为无损往返编辑。',originalPath});
   if(/Dev|alpha|beta/i.test(converterVersion))snapshot.issues.push({code:'development_converter',severity:'review',message:'当前使用开发版文档转换器，尚未通过正式运行时兼容性验收。',originalPath});
   if(inventory.hasMacros)snapshot.issues.push({code:'macros_disabled',severity:'info',message:'原文件包含宏存储；导入未启用宏执行。',originalPath});
   for(const storage of inventory.embeddedObjects){const message='二进制嵌入对象保留在原稿中；转换可能仅保留不可编辑预览。';snapshot.issues.push({code:'legacy_embedded_object',severity:'review',message,originalPath,sourceLocator:'CFB:'+storage});snapshot.sections[0].blocks.push({id:id(),kind:'object',review:message,html:`<aside><p>待核对：${e(message)}</p><p>${e(storage)} <a href="${e(originalPath)}">查看原文件</a></p></aside>`});}
   if(converted.pdf){sourcePreview=`sources/${hash}.preview-${sha(converted.pdf)}.pdf`;assets.push({relativePath:sourcePreview,data:converted.pdf});snapshot.sources.push({id:id(),title:'DOC 原稿转换预览（非原始分页保证）',relativePath:sourcePreview,capturedAt:new Date().toISOString()});}else snapshot.issues.push({code:'preview_failed',severity:'review',message:converted.previewError||'原稿预览不可用',originalPath});
  }else if(format==='pdf'){
   if(!options.pdfRendererPath)throw importFailure('import_unsupported_pdf');
   let pages:string[];
   try{pages=await extractPDFText(data,temp,options.pdfRendererPath,options.signal);}catch{checkCancelled(options.signal);throw importFailure('import_pdf_extract_failed');}
   let textPages=0;
   // Structural scan of the untouched original: embedded attachments and visible
   // annotations cannot be rebuilt from a text layer, so each one becomes a review
   // placeholder on its own page instead of silently disappearing.
   const scan=scanPDFUnsupportedObjects(data);
   const notices=pdfUnsupportedNotices(scan,scan.damaged,originalPath);
   const noticesByPage=new Map<number,typeof notices>();
   for(const notice of notices){const list=noticesByPage.get(notice.page)??[];list.push(notice);noticesByPage.set(notice.page,list);}
   // Same placeholder grammar as the DOCX ooxml.ts path: data-review label, explicit
   // 待核对 wording, original-file link and a locator into the preserved original.
   const placeholder=(notice:typeof notices[number]):ContentBlock=>{
    const label=notice.code==='pdf_embedded_attachment'?'嵌入附件':notice.code==='pdf_object_scan_failed'?'PDF 局部结构无法解析':'PDF 待核对对象';
    return {id:id(),kind:'object' as const,review:notice.message,html:`<span data-review="${e(label)}">待核对：${e(label)} <a href="${e(originalPath)}">查看原文件</a>（${e(notice.locator)}）<br>${e(notice.message)}</span>`};
   };
   snapshot.sections=pages.map((raw,index)=>{
    const title=`第 ${index+1} 页`,text=raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim(),sourceLocator=`PDF:page:${index+1}`;
    if(!text){snapshot.issues.push({code:'pdf_page_without_text',severity:'review',message:`${title}没有可提取文字。请核对原件；未执行 OCR。`,originalPath,sourceLocator});return {id:id(),title,blocks:[]};}
    textPages++;
    return {id:id(),title,blocks:[{id:id(),kind:'paragraph' as const,html:`<p>${e(text).replace(/\r\n?|\n/g,'<br>')}</p>`}]};
   });
   // Placeholders attach after the extracted text so page and reading order stay unchanged.
   // A notice is always recorded; only its inline block depends on a matching page.
   for(const [page,list] of noticesByPage)for(const notice of list){
    const sectionIndex=(page>0?page:pages.length)-1,target=snapshot.sections[sectionIndex];
    const block=target?placeholder(notice):undefined;
    if(target&&block)target.blocks.push(block);
    snapshot.issues.push({code:notice.code,severity:'review',message:notice.message,originalPath,sourceLocator:notice.locator,...(block?{blockId:block.id}:{})});
   }
   snapshot.issues.unshift({code:'pdf_text_layer_only',severity:'review',message:'PDF 按页提取文字；表格、图片、版式及阅读顺序请与原件核对。原件已完整保留。',originalPath});
   // Coverage keeps its long-standing PDF shape; scan counts appear only when non-zero so a
   // clean document looks exactly as before and no existing consumer changes.
   coverage={pages:pages.length,textPages,...(scan.objects.length?{unsupportedObjects:scan.objects.length}:{}),...(scan.damaged?{objectScanFailures:1}:{})};
  }else{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(data);snapshot=format==='md'?parseMarkdown(text,snapshot.title):format==='html'?parseHTML(text,snapshot.title):parseHTML(text.split(/\r?\n\s*\r?\n/).map(p=>`<p>${e(p).replace(/\r?\n/g,'<br>')}</p>`).join(''),snapshot.title);
   progress('checking-references');
   await localHTMLReferences(snapshot,inputPath,assets,snapshot.issues,originalPath,options.signal,options.resourceRoot);coverage={blocks:snapshot.sections.flatMap(s=>s.blocks).length,images:snapshot.media.filter(m=>m.kind==='image').length};
   if(format==='html'&&/src\s*=\s*['"](?:file:|javascript:|https?:\/\/)/i.test(text))snapshot.issues.push({code:'html_external_content',severity:'review',message:'导入 HTML 已清洗活动内容；外部图像未自动获取。',originalPath});
  }
  checkCancelled(options.signal);progress('preserving');for(const section of snapshot.sections)for(const block of section.blocks)block.html=sanitizeContentHTML(block.html);
  if(!snapshot.originals.some(o=>o.relativePath===originalPath))snapshot.originals.push({relativePath:originalPath,sha256:hash,format});snapshot.sources.unshift({id:id(),title:path.basename(inputPath),relativePath:originalPath,capturedAt:new Date().toISOString()});assertDocument(snapshot);
  // Publish only checked bytes. Never overwrite existing user files or follow symlinks.
  // On a publish I/O failure, only private staging is cleaned; already-published content-addressed
  // files are retained rather than risking deletion of a concurrent import's shared asset.
  const publish=async (relative:string,bytes:Buffer,mode:number)=>{if(!safeRelative(relative))throw new Error('Unsafe output asset path');const folder=path.join(output,path.dirname(relative));await ensureDirectory(folder);const dest=path.join(output,relative);try{await writeFile(dest,bytes,{flag:'wx',mode});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;const existing=await lstat(dest);if(!existing.isFile()||existing.isSymbolicLink()||sha(await readFile(dest))!==sha(bytes))throw new Error('Output collision: existing file will not be replaced');}};
  checkCancelled(options.signal);progress('publishing');await publish(originalPath,data,0o444);for(const asset of assets)await publish(asset.relativePath,asset.data,0o444);
  const result={snapshot,issues:snapshot.issues,coverage,provenance:{inputSha256:hash,originalPath,detectedFormat:format,parserVersion:PARSER_VERSION,...(converterVersion?{converterVersion}:{}),...(sourcePreview?{sourcePreview}:{})}};progress('complete');return result;
 }finally{await rm(temp,{recursive:true,force:true});}
}
