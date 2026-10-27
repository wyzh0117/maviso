export {serializeHTML,parseHTML,serializeMarkdown,parseMarkdown,sanitizeContentHTML} from './standard.ts';
import {imageFormat} from './image.ts';
import {readFile,writeFile,mkdir,mkdtemp,rm,stat,lstat,realpath} from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {DOMParser} from 'linkedom';
import {newDocument,assertDocument} from '../../contracts/src/index.ts';import type {ImportResult,DocumentSnapshot,ImportIssue} from '../../contracts/src/index.ts';
import {parseHTML,parseMarkdown,sanitizeContentHTML,escapeHTML as e,id,safeRelative} from './standard.ts';import {extractDOCX} from './ooxml.ts';import type {ExtractedAsset} from './ooxml.ts';import {inspectCFB} from './cfb.ts';import {convertDOC,checkCancelled} from './convert.ts';
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');const PARSER_VERSION='maviso-document/0.1.0';
const MAX_INPUT=64_000_000;
async function ensureDirectory(dir:string):Promise<void>{try{await mkdir(dir);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}const s=await lstat(dir);if(!s.isDirectory()||s.isSymbolicLink())throw new Error('Unsafe output directory: '+dir);}
function detect(data:Buffer,input:string):string {
 const ext=path.extname(input).toLowerCase();if(data.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')))return 'doc';if(data[0]===0x50&&data[1]===0x4b)return 'docx';
 if(['.doc','.docx'].includes(ext))throw new Error('Document format mismatch: expected genuine binary DOC or DOCX');
 if(data.includes(0))throw new Error('Unsupported binary document format');if(ext==='.html'||ext==='.htm')return 'html';if(ext==='.md'||ext==='.markdown')return 'md';if(ext==='.txt')return 'txt';throw new Error('Unsupported document format; choose DOC, DOCX, HTML, Markdown or TXT');
}
async function localHTMLReferences(snapshot:DocumentSnapshot,input:string,assets:ExtractedAsset[],issues:ImportIssue[],originalPath:string,signal?:AbortSignal,resourceRoot?:string):Promise<void>{
 const hasLocalReferences=snapshot.originals.some(o=>!!o.relativePath)||snapshot.sources.some(s=>!!s.relativePath)||snapshot.media.some(m=>!!m.relativePath||!!m.posterPath);
 // A selected file grants only that file, not its siblings. Preflight all relative references
 // before even resolving any referenced path; no partial copy precedes consent.
 if(hasLocalReferences&&!resourceRoot)throw Object.assign(new Error('This document references local resources. Explicit permission to its containing folder is required.'),{code:'resource_grant_required'});
 if(!resourceRoot&&!hasLocalReferences)return;
 let base:string;try{if(typeof resourceRoot!=='string'||!path.isAbsolute(resourceRoot))throw new Error('not an absolute grant');const root=await realpath(resourceRoot);if(!(await stat(root)).isDirectory())throw new Error('grant is not a directory');base=await realpath(path.dirname(input));if(base!==root&&!base.startsWith(root+path.sep))throw new Error('input is outside grant');}catch{throw Object.assign(new Error('The resource directory grant is invalid or does not contain the selected document.'),{code:'resource_grant_invalid'});}
 let copiedBytes=0;
 const replacements=new Map<string,string>(),copies=new Map<string,{relativePath:string;hash:string;data:Buffer}>(),missing=new Set<string>();
 const copy=async(relative:string,folder:'assets'|'sources',limit:number)=>{
  checkCancelled(signal);if(!safeRelative(relative))throw new Error('unsafe local reference');const previous=copies.get(relative);if(previous)return previous;
  const rawPath=relative.split(/[?#]/)[0],suffix=relative.slice(rawPath.length);let decoded:string;try{decoded=decodeURIComponent(rawPath);}catch{throw new Error('invalid resource path encoding');}
  const src=await realpath(path.join(base,decoded));if(src!==base&&!src.startsWith(base+path.sep))throw new Error('resource leaves input folder');
  const st=await stat(src);if(!st.isFile()||st.size>limit)throw new Error('resource exceeds size limit');
  const data=await readFile(src);if(data.length>limit||(copiedBytes+=data.length)>256_000_000)throw new Error('resource bytes exceed import limit');checkCancelled(signal);
  const hash=sha(data),extension=path.extname(decoded).toLowerCase(),ext=/^\.[a-z0-9]{1,12}$/.test(extension)?extension:'.bin';
  const relativePath=`${folder}/${hash}${ext}`;const result={relativePath,hash,data};copies.set(relative,result);replacements.set(relative,relativePath+suffix);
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
   try{const copied=await copy(relative,'assets',32_000_000);const ext=path.extname(copied.relativePath);if((media.kind==='image'||field==='posterPath')&&!imageFormat(copied.data))throw new Error('resource is not a supported image signature');if(!['.png','.jpg','.jpeg','.gif','.webp','.mp4','.webm','.mp3','.m4a','.wav','.ogg'].includes(ext))throw new Error('resource type is not supported for inline display');media[field]=copied.relativePath;if(media.state!=='failed'&&media.state!=='cancelled')media.state='unverified';}
   catch(error){checkCancelled(signal);issues.push({code:'missing_local_media',severity:'review',message:`本地资源未复制：${relative}（${error instanceof Error?error.message:String(error)}）`,originalPath});missing.add(relative);delete media[field];if(media.state!=='failed'&&media.state!=='cancelled')media.state='unverified';}
  }
 }
 for(const source of snapshot.sources){const relative=source.relativePath;if(!relative)continue;try{const copied=await copy(relative,'sources',128_000_000);source.relativePath=copied.relativePath;}catch(error){checkCancelled(signal);issues.push({code:'missing_local_source',severity:'review',message:`本地来源文件未复制：${relative}（${error instanceof Error?error.message:String(error)}）`,originalPath});missing.add(relative);delete source.relativePath;}}
 for(const issue of issues)if(issue.originalPath&&replacements.has(issue.originalPath))issue.originalPath=replacements.get(issue.originalPath)!;
 for(const section of snapshot.sections)for(const block of section.blocks){
  const doc=new DOMParser().parseFromString(`<html><body>${block.html}</body></html>`,'text/html');
  for(const el of Array.from(doc.querySelectorAll('[src],[poster],[href]')) as any[])for(const attr of ['src','poster','href']){const value=el.getAttribute(attr);if(!value)continue;if(missing.has(value))el.removeAttribute(attr);else if(replacements.has(value))el.setAttribute(attr,replacements.get(value)!);}
  block.html=sanitizeContentHTML(doc.body.innerHTML);
 }
}
export async function importDocument(inputPath:string,outputDir:string,options:{signal?:AbortSignal;sofficePath?:string;resourceRoot?:string}={}):Promise<ImportResult>{
 checkCancelled(options.signal);const info=await stat(inputPath);if(!info.isFile()||info.size>MAX_INPUT)throw new Error('Document input must be a file no larger than 64 MB');const data=await readFile(inputPath);if(data.length>MAX_INPUT)throw new Error('Document input grew beyond size limit');checkCancelled(options.signal);const format=detect(data,inputPath),hash=sha(data);const originalPath=`sources/${hash}.${format}`;
 await mkdir(outputDir,{recursive:true});const output=await realpath(outputDir);const temp=await mkdtemp(path.join(output,'.maviso-import-'));
 try {
  let snapshot=newDocument(path.basename(inputPath,path.extname(inputPath)));let coverage:Record<string,number>={};const assets:ExtractedAsset[]=[];let converterVersion:string|undefined,sourcePreview:string|undefined;
  if(format==='docx'){const parsed=extractDOCX(data,snapshot,originalPath);assets.push(...parsed.assets);coverage=parsed.coverage;}
  else if(format==='doc'){
   const inventory=inspectCFB(data);checkCancelled(options.signal);const converted=await convertDOC(data,temp,options);converterVersion=converted.version;const parsed=extractDOCX(converted.docx,snapshot,originalPath);assets.push(...parsed.assets);coverage={...parsed.coverage,legacyStreams:inventory.streams.length,legacyEmbeddedObjects:inventory.embeddedObjects.length};
   snapshot.issues.push({code:'legacy_conversion',severity:'review',message:'此视图由二进制 DOC 转换；分页、公式、浮动布局可能改变。原文件完整保留，不能视为无损往返编辑。',originalPath});
   if(/Dev|alpha|beta/i.test(converterVersion))snapshot.issues.push({code:'development_converter',severity:'review',message:'当前使用开发版文档转换器，尚未通过正式运行时兼容性验收。',originalPath});
   if(inventory.hasMacros)snapshot.issues.push({code:'macros_disabled',severity:'info',message:'原文件包含宏存储；导入未启用宏执行。',originalPath});
   for(const storage of inventory.embeddedObjects){const message='二进制嵌入对象保留在原稿中；转换可能仅保留不可编辑预览。';snapshot.issues.push({code:'legacy_embedded_object',severity:'review',message,originalPath,sourceLocator:'CFB:'+storage});snapshot.sections[0].blocks.push({id:id(),kind:'object',review:message,html:`<aside><p>待核对：${e(message)}</p><p>${e(storage)} <a href="${e(originalPath)}">查看原文件</a></p></aside>`});}
   if(converted.pdf){sourcePreview=`sources/${hash}.preview-${sha(converted.pdf)}.pdf`;assets.push({relativePath:sourcePreview,data:converted.pdf});snapshot.sources.push({id:id(),title:'DOC 原稿转换预览（非原始分页保证）',relativePath:sourcePreview,capturedAt:new Date().toISOString()});}else snapshot.issues.push({code:'preview_failed',severity:'review',message:converted.previewError||'原稿预览不可用',originalPath});
  }else{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(data);snapshot=format==='md'?parseMarkdown(text,snapshot.title):format==='html'?parseHTML(text,snapshot.title):parseHTML(text.split(/\r?\n\s*\r?\n/).map(p=>`<p>${e(p).replace(/\r?\n/g,'<br>')}</p>`).join(''),snapshot.title);
   await localHTMLReferences(snapshot,inputPath,assets,snapshot.issues,originalPath,options.signal,options.resourceRoot);coverage={blocks:snapshot.sections.flatMap(s=>s.blocks).length,images:snapshot.media.filter(m=>m.kind==='image').length};
   if(format==='html'&&/(?:src|href)\s*=\s*['"](?:file:|javascript:|https?:\/\/)/i.test(text))snapshot.issues.push({code:'html_external_content',severity:'review',message:'导入 HTML 已清洗活动内容；外部图像未自动获取，链接仅作为来源。',originalPath});
  }
  checkCancelled(options.signal);for(const section of snapshot.sections)for(const block of section.blocks)block.html=sanitizeContentHTML(block.html);
  if(!snapshot.originals.some(o=>o.relativePath===originalPath))snapshot.originals.push({relativePath:originalPath,sha256:hash,format});const sourceId=id();snapshot.sources.unshift({id:sourceId,title:path.basename(inputPath),relativePath:originalPath,capturedAt:new Date().toISOString()});for(const section of snapshot.sections)for(const block of section.blocks)block.sourceId??=sourceId;for(const media of snapshot.media)media.sourceId??=sourceId;assertDocument(snapshot);
  // Publish only checked bytes. Never overwrite existing user files or follow symlinks.
  // On a publish I/O failure, only private staging is cleaned; already-published content-addressed
  // files are retained rather than risking deletion of a concurrent import's shared asset.
  const publish=async (relative:string,bytes:Buffer,mode:number)=>{if(!safeRelative(relative))throw new Error('Unsafe output asset path');const folder=path.join(output,path.dirname(relative));await ensureDirectory(folder);const dest=path.join(output,relative);try{await writeFile(dest,bytes,{flag:'wx',mode});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;const existing=await lstat(dest);if(!existing.isFile()||existing.isSymbolicLink()||sha(await readFile(dest))!==sha(bytes))throw new Error('Output collision: existing file will not be replaced');}};
  checkCancelled(options.signal);await publish(originalPath,data,0o444);for(const asset of assets)await publish(asset.relativePath,asset.data,0o444);
  return {snapshot,issues:snapshot.issues,coverage,provenance:{inputSha256:hash,originalPath,detectedFormat:format,parserVersion:PARSER_VERSION,...(converterVersion?{converterVersion}:{}),...(sourcePreview?{sourcePreview}:{})}};
 }finally{await rm(temp,{recursive:true,force:true});}
}
