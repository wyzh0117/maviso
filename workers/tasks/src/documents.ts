import{randomUUID}from'node:crypto';import{mkdir,readFile,writeFile,readdir,stat,rm,lstat,copyFile,rename}from'node:fs/promises';import{join,basename,dirname,extname,isAbsolute}from'node:path';
import{assertDocument,newDocument,type DocumentSnapshot,type GenerationResult,type MediaAsset,type SourceRef,validVideoRange}from'../../../packages/contracts/src/index.ts';
import{importDocument,serializeHTML,serializeMarkdown,serializePlainText,sanitizeContentHTML}from'../../../packages/document/src/index.ts';import type{ImportProgressStage}from'../../../packages/document/src/index.ts';
import{atomicSave,copyAssets,hashFile,resolveWithin}from'../../../packages/persistence/src/index.ts';
import{verifyMedia,verifyImage,type MediaTools}from'../../../packages/media/src/index.ts';
export interface DocumentTools extends MediaTools{sofficePath:string;pdfRendererPath?:string}
export interface DocumentEntry{documentRef:string;root:string;snapshot:DocumentSnapshot;savedVersion:number;target?:string;sha256?:string;updatedAt:string;outputs:Map<string,GenerationResult>}
const opaque=(ref:string)=>/^[a-f\d-]{36}$/.test(ref);
function relativePaths(doc:DocumentSnapshot):string[]{return [...new Set([...doc.originals.map(o=>o.relativePath),...doc.sources.flatMap(s=>s.relativePath?[s.relativePath]:[]),...doc.media.flatMap(m=>[m.relativePath,m.posterPath].filter((p):p is string=>!!p))])];}
function clean(snapshot:DocumentSnapshot):DocumentSnapshot{assertDocument(snapshot);const copy=structuredClone(snapshot);for(const s of copy.sections)for(const b of s.blocks)b.html=sanitizeContentHTML(b.html);for(const p of relativePaths(copy))if(!p||isAbsolute(p)||p.includes('\\')||p.includes('\0')||/^[a-z][\w+.-]*:/i.test(p)||p.split('/').some(x=>!x||x==='.'||x==='..'))throw new Error('Unsafe document asset path');return copy;}
type ExportManifest=Pick<GenerationResult,'requestId'|'outputs'>;
function exportManifest(value:unknown,id:string):ExportManifest{
 const manifest=value as Partial<ExportManifest>|null,base='outputs/'+id+'/';
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!manifest||manifest.requestId!==id||!Array.isArray(manifest.outputs)||manifest.outputs.length<1||manifest.outputs.length>10000)throw new Error('Invalid output manifest');
 const outputs=manifest.outputs.map(output=>{
  if(!output||typeof output.relativePath!=='string'||!output.relativePath.startsWith(base)||output.relativePath.includes('\\')||/[\x00-\x1f]/.test(output.relativePath)||output.relativePath.split('/').some(part=>!part||part==='.'||part==='..')||output.relativePath.endsWith('/.maviso-export.json')||typeof output.kind!=='string'||output.kind.length>64||typeof output.sha256!=='string'||!/^[a-f0-9]{64}$/.test(output.sha256))throw new Error('Invalid output path or digest');
  return {relativePath:output.relativePath,kind:output.kind,sha256:output.sha256};
 });
 return {requestId:id,outputs};
}
export class DocumentStore{
 #entries=new Map<string,DocumentEntry>();#root:string;#tools:DocumentTools;#queues=new Map<string,Promise<unknown>>();
 constructor(root:string,tools:DocumentTools){if(!isAbsolute(root))throw new Error('Private document root must be absolute');this.#root=root;this.#tools=tools;}
 entry(ref:string):DocumentEntry{if(!opaque(ref)||!this.#entries.has(ref))throw Object.assign(new Error('Document session is unavailable'),{code:'document_unavailable'});return this.#entries.get(ref)!;}
 async #allocate(snapshot:DocumentSnapshot):Promise<DocumentEntry>{const documentRef=randomUUID(),root=join(this.#root,documentRef);await mkdir(root,{recursive:true,mode:0o700});const e={documentRef,root,snapshot,savedVersion:snapshot.version,updatedAt:new Date().toISOString(),outputs:new Map<string,GenerationResult>()};this.#entries.set(documentRef,e);return e;}
 #public(e:DocumentEntry){return{documentRef:e.documentRef,snapshot:structuredClone(e.snapshot),pathLabel:e.target?basename(e.target):e.snapshot.title,...(e.sha256?{sha256:e.sha256}:{})};}
 async #revalidateLocalMedia(e:DocumentEntry){
  for(const media of e.snapshot.media){
   if(!media.relativePath||media.url||!['image','video','audio'].includes(media.kind))continue;
   try{
    const file=await resolveWithin(e.root,media.relativePath);
    if(media.state==='verified'&&media.verification?.decoded&&await hashFile(file)===media.verification.sha256)continue;
    if(media.kind==='image'){
     media.verification=await verifyImage(file,this.#tools);media.state='verified';delete media.error;
    }else{
     const checked=await verifyMedia(file,{}, {...this.#tools},{localFile:true});
     media.verification=checked.verification;media.state=checked.state;media.duration=checked.verification.actualDuration;
     if(media.kind==='video'&&!validVideoRange(media.videoRange,media.duration))delete media.videoRange;
     if(checked.state==='verified')delete media.error;else media.error=checked.verification.reasons.join('; ')||'本地媒体未通过完整校验。';
    }
   }catch{
    media.verification=undefined;media.state='failed';media.error='本地媒体重开校验失败；文件未通过完整解码，不能播放或导出。';
   }
  }
 }
 async create(title='未命名整理稿'){return this.#public(await this.#allocate(newDocument(title)));}
 async open(inputPath:string,resourceRoot?:string,onStage?:(stage:ImportProgressStage)=>void){if(!isAbsolute(inputPath))throw new Error('Only native-approved absolute input paths are accepted');const e=await this.#allocate(newDocument('Import'));try{const result=await importDocument(inputPath,e.root,{sofficePath:this.#tools.sofficePath,pdfRendererPath:this.#tools.pdfRendererPath,onStage,...(resourceRoot?{resourceRoot}:{})});e.snapshot=result.snapshot;await this.#revalidateLocalMedia(e);
  e.savedVersion=e.snapshot.version;if(['.html','.htm','.md','.markdown','.txt'].includes(extname(inputPath).toLowerCase())){e.target=inputPath;e.sha256=result.provenance.inputSha256;}return{...this.#public(e),import:result.provenance,issues:e.snapshot.issues};
 }catch(error){this.#entries.delete(e.documentRef);await rm(e.root,{recursive:true,force:true});throw error;}}
 #serialize<T>(ref:string,operation:()=>Promise<T>):Promise<T>{const previous=this.#queues.get(ref)??Promise.resolve(),work=previous.catch(()=>{}).then(operation);this.#queues.set(ref,work);return work.finally(()=>{if(this.#queues.get(ref)===work)this.#queues.delete(ref);});}
 async #checkpoint(e:DocumentEntry,next:DocumentSnapshot):Promise<{version:number}>{
  if(next.id!==e.snapshot.id)throw new Error('Document identity mismatch');
  if(next.version<=e.savedVersion||next.version<e.snapshot.version)return{version:e.snapshot.version};
  const html=join(e.root,'recovery.html'),data=join(e.root,'recovery-state.json');let expected:string|undefined;
  try{expected=await hashFile(html);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  const updatedAt=new Date().toISOString();await atomicSave(html,serializeHTML(next),{expectedHash:expected});
  const temporary=data+'.tmp-'+randomUUID();
  try{await writeFile(temporary,JSON.stringify({snapshot:next,target:e.target,sha256:e.sha256,updatedAt,savedVersion:e.savedVersion}),{flag:'wx',mode:0o600});await rename(temporary,data);}finally{await rm(temporary,{force:true});}
  e.snapshot=next;e.updatedAt=updatedAt;return{version:next.version};
 }
 async checkpoint(ref:string,snapshot:DocumentSnapshot):Promise<{version:number}>{const e=this.entry(ref),next=clean(snapshot);return this.#serialize(ref,()=>this.#checkpoint(e,next));}
 async recovery():Promise<{documentRef:string;title:string;updatedAt:string}[]>{await mkdir(this.#root,{recursive:true,mode:0o700});const result=[];for(const item of await readdir(this.#root,{withFileTypes:true})){if(!item.isDirectory()||item.isSymbolicLink()||!opaque(item.name))continue;try{const file=join(this.#root,item.name,'recovery-state.json');if((await lstat(file)).isSymbolicLink()||(await stat(file)).size>24*1024*1024)continue;const data=JSON.parse(await readFile(file,'utf8'));assertDocument(data.snapshot);result.push({documentRef:item.name,title:data.snapshot.title,updatedAt:data.updatedAt});}catch{/* malformed private recovery remains on disk for explicit support, never auto-applied */}}return result.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));}
 async recover(ref:string){if(!opaque(ref))throw new Error('Invalid recovery reference');if(this.#entries.has(ref))return this.#public(this.entry(ref));const root=join(this.#root,ref);const data=JSON.parse(await readFile(await resolveWithin(root,'recovery-state.json'),'utf8'));const snapshot=clean(data.snapshot);const e:DocumentEntry={documentRef:ref,root,snapshot,savedVersion:Number.isSafeInteger(data.savedVersion)?data.savedVersion:0,updatedAt:String(data.updatedAt),outputs:new Map()};
 // Stored paths are not restored as write authority. The user must choose a save location again.
 await this.#revalidateLocalMedia(e);this.#entries.set(ref,e);return this.#public(e);}
 async discardRecovery(ref:string){if(!opaque(ref))throw new Error('Invalid recovery reference');return this.#serialize(ref,async()=>{await rm(join(this.#root,ref,'recovery-state.json'),{force:true});await rm(join(this.#root,ref,'recovery.html'),{force:true});return{discarded:true};});}
 async save(ref:string,snapshot:DocumentSnapshot,target:string,format:'html'|'md'|'txt',expectedHash?:string,allowTextLoss=false){
  const e=this.entry(ref),extensions:Record<typeof format,readonly string[]>={html:['.html','.htm'],md:['.md','.markdown'],txt:['.txt']};
  if(!isAbsolute(target)||!extensions[format]?.includes(extname(target).toLowerCase())||typeof allowTextLoss!=='boolean')throw new Error('Save format does not match target extension');
  const next=clean(snapshot),content=format==='html'?serializeHTML(next):format==='md'?serializeMarkdown(next):serializePlainText(next,{allowLoss:allowTextLoss});
  return this.#serialize(ref,async()=>{
   if(next.version<e.snapshot.version)throw new Error('Stale document version');
   await this.#checkpoint(e,next);const dir=dirname(target);if(format!=='txt')await copyAssets(e.root,dir,relativePaths(next));
   const sha256=await atomicSave(target,content,{expectedHash});e.target=target;e.sha256=sha256;e.snapshot=next;e.savedVersion=next.version;e.updatedAt=new Date().toISOString();
   await rm(join(e.root,'recovery-state.json'),{force:true});await rm(join(e.root,'recovery.html'),{force:true});
   return{documentRef:ref,pathLabel:basename(target),sha256};
  });
 }
 async importMedia(ref:string,paths:string[],signal?:AbortSignal):Promise<{media:MediaAsset[];sources:SourceRef[]}>{if(paths.length>100)throw new Error('Too many files');const e=this.entry(ref),media:MediaAsset[]=[],sources:SourceRef[]=[];await mkdir(join(e.root,'assets'),{recursive:true});for(const input of paths){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');if(!isAbsolute(input))throw new Error('Native approved path required');const info=await stat(input);if(!info.isFile()||info.size>1024**3)throw new Error('Media file exceeds supported size');const ext=extname(input).toLowerCase(),kind:MediaAsset['kind']=['.png','.jpg','.jpeg','.gif','.webp','.bmp'].includes(ext)?'image':['.mp4','.mov','.m4v','.webm','.mkv'].includes(ext)?'video':['.mp3','.m4a','.wav','.ogg','.opus'].includes(ext)?'audio':'web';if(kind==='web')throw new Error('Unsupported local media type');const hash=await hashFile(input),relativePath='assets/'+hash+ext,target=join(e.root,relativePath);try{await copyFile(input,target,1);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST'||await hashFile(target)!==hash)throw error;}if(await hashFile(target)!==hash)throw new Error('Media changed while copying');const source:SourceRef={id:randomUUID(),title:basename(input),relativePath,capturedAt:new Date().toISOString()};const asset:MediaAsset={id:randomUUID(),kind,title:basename(input),relativePath,sourceId:source.id,state:'unverified'};try{if(kind==='image'){asset.verification=await verifyImage(target,{...this.#tools,signal});asset.state='verified';}else{const checked=await verifyMedia(target,{}, {...this.#tools,signal},{localFile:true});asset.verification=checked.verification;asset.state=checked.state;asset.duration=checked.verification.actualDuration;}}catch(error){if(signal?.aborted)throw error;asset.error='文件未通过完整解码验证；不会作为已验证媒体导出。';asset.state='failed';}sources.push(source);media.push(asset);}return{media,sources};}
 async recordOutput(ref:string,result:GenerationResult){const e=this.entry(ref),manifest=exportManifest(result,result.requestId),file=await resolveWithin(e.root,'outputs/'+result.requestId+'/.maviso-export.json',true);await atomicSave(file,JSON.stringify(manifest));e.outputs.set(result.requestId,structuredClone(result));}
 async #outputManifest(e:DocumentEntry,id:string):Promise<ExportManifest>{const cached=e.outputs.get(id);if(cached)return exportManifest(cached,id);if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw new Error('Invalid output reference');const file=await resolveWithin(e.root,'outputs/'+id+'/.maviso-export.json');if((await stat(file)).size>4*1024*1024)throw new Error('Invalid output manifest size');return exportManifest(JSON.parse(await readFile(file,'utf8')),id);}
 async exportOutputs(ref:string,requestId:string,target:string){const e=this.entry(ref),result=await this.#outputManifest(e,requestId);if(!isAbsolute(target))throw new Error('Native approved directory required');const base=join('outputs',requestId);const destination=join(target,'Maviso-'+requestId.slice(0,8));await mkdir(destination,{recursive:false});try{for(const output of result.outputs){const source=await resolveWithin(e.root,output.relativePath);if(await hashFile(source)!==output.sha256)throw new Error('Generated output changed since validation');if(!output.relativePath.startsWith(base+'/'))throw new Error('Invalid output path');const relative=output.relativePath.slice(base.length+1);await copyAssets(join(e.root,base),destination,[relative]);if(await hashFile(await resolveWithin(destination,relative))!==output.sha256)throw new Error('Exported output digest changed during copy');}return{pathLabel:basename(destination),files:result.outputs.length};}catch(error){await rm(destination,{recursive:true,force:true});throw error;}}
}
