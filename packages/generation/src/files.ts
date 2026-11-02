import{trackProcessGroup}from'../../process/src/groups.ts';
import path from 'node:path';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {imageSize} from 'image-size';
import type {MediaAsset} from '../../contracts/src/index.ts';
import {abort,fail} from './planning.ts';
export const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
export function within(root:string,file:string):boolean {const rel=path.relative(root,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);}
export async function safeInput(root:string,relative:string):Promise<string>{if(!relative||path.isAbsolute(relative)||relative.includes('\\')||relative.split('/').some(p=>p==='..')||/^[a-z]+:/i.test(relative))fail('unsafe_path','Media path must be relative and remain within documentRoot.');const candidate=path.resolve(root,relative);if(!within(root,candidate))fail('unsafe_path','Media path is outside documentRoot.');let real:string;try{real=await fs.realpath(candidate);}catch{fail('missing_media','Referenced media file is missing: '+relative);}if(!within(root,real))fail('unsafe_path','Media symlink resolves outside documentRoot.');const stat=await fs.stat(real);if(!stat.isFile()||stat.size>512*1024*1024)fail('invalid_media','Media file is not a supported bounded regular file.');return real;}
export interface PreparedMedia {asset:MediaAsset;path?:string;relativePath?:string;posterPath?:string;posterRelativePath?:string;width?:number;height?:number;embedded:boolean}
export async function prepareMedia(root:string,stage:string,assets:MediaAsset[],signal?:AbortSignal,ffmpegPath='ffmpeg'):Promise<Map<string,PreparedMedia>> {const map=new Map<string,PreparedMedia>();let decoderVersion:string|undefined;await fs.mkdir(path.join(stage,'assets'),{recursive:true});
 const copyImage=async(relative:string,expectedHash?:string)=>{const source=await safeInput(root,relative);const bytes=await fs.readFile(source);if(expectedHash&&sha256(bytes)!==expectedHash)fail('image_hash_mismatch','Verified image changed since the input snapshot; source hash does not match.');let dimensions;try{dimensions=imageSize(bytes);}catch{fail('invalid_image','The referenced image cannot be decoded.');}if(bytes.length>64*1024*1024||!dimensions.width||!dimensions.height||dimensions.width*dimensions.height>32_000_000||!['png','jpg','gif','bmp'].includes(dimensions.type??''))fail('invalid_image','Use a decoded PNG, JPEG, GIF or BMP image for Office generation.');const ext=dimensions.type==='jpg'?'jpg':dimensions.type!;const target='assets/'+sha256(bytes)+'.'+ext;await fs.writeFile(path.join(stage,target),bytes,{flag:'w'});try{await command(ffmpegPath,['-v','error','-xerror','-err_detect','explode','-max_alloc','268435456','-threads','1','-protocol_whitelist','file,pipe','-i',path.join(stage,target),'-map','0:v:0','-f','null','-'],signal,120_000,stage);decoderVersion??=(await command(ffmpegPath,['-version'],signal,120_000,stage)).split('\n')[0];}catch(error){if((error as Error).name==='AbortError')throw error;fail('invalid_image','Image cannot be fully decoded, or the packaged image decoder is unavailable. No result was published.');}if(sha256(await fs.readFile(path.join(stage,target)))!==sha256(bytes))fail('image_hash_mismatch','Image changed during decoding; staged hash does not match.');return {path:path.join(stage,target),relativePath:target,width:dimensions.width,height:dimensions.height,verification:{checkedAt:new Date().toISOString(),toolVersions:{ffmpeg:decoderVersion},sha256:sha256(bytes),decoded:true,reasons:[]}};};
 for(const asset of assets){abort(signal);const item:PreparedMedia={asset,embedded:false};if(asset.kind==='image'&&asset.relativePath){const image=await copyImage(asset.relativePath,asset.state==='verified'?asset.verification?.sha256:undefined);Object.assign(item,image);item.asset={...asset,state:'verified',verification:image.verification};item.embedded=true;}else if(['video','audio'].includes(asset.kind)&&asset.state==='verified'){if(!asset.relativePath)fail('missing_media','Verified media is missing its local file.');const report=asset.verification;if(!report?.decoded||!report.sha256||!Object.keys(report.toolVersions??{}).length||!report.checkedAt||report.reasons?.length||report.fragmentsComplete===false)fail('unverified_media','Verified media lacks a complete successful tool verification report.');const source=await safeInput(root,asset.relativePath);const bytes=await fs.readFile(source);const hash=sha256(bytes);if(hash!==report.sha256)fail('media_hash_mismatch','Verified media changed since verification; reverify before export.');const ext=path.extname(asset.relativePath).toLowerCase();if(!['.mp4','.mov','.m4v','.mp3','.m4a','.wav','.ogg','.webm'].includes(ext))fail('unsupported_media','Verified media has an unsupported container.');item.relativePath='assets/'+hash+ext;item.path=path.join(stage,item.relativePath);await fs.writeFile(item.path,bytes);item.embedded=true;}
 if(asset.posterPath){const poster=await copyImage(asset.posterPath);item.posterPath=poster.path;item.posterRelativePath=poster.relativePath;item.width=poster.width;item.height=poster.height;}map.set(asset.id,item);}
 return map;
}
async function executablePath(executable:string):Promise<string>{
 if(path.isAbsolute(executable))return executable;
 if(executable.includes(path.sep))return path.resolve(executable);
 for(const directory of (process.env.PATH??'').split(path.delimiter).filter(Boolean)){
  const candidate=path.resolve(directory,executable);try{await fs.access(candidate);return candidate;}catch{}
 }
 fail('tool_unavailable','Required packaged document or media tool is unavailable: '+path.basename(executable));
}
function rendererDiagnostic(stderr:string):string {
 const text=stderr.toLowerCase();
 if(/operation not permitted|permission denied|access denied/.test(text))return 'permission-denial-marker';
 if(/\bsandbox(?:-exec)?\b/.test(text)&&/\b(?:deny|denied|violation)\b/.test(text))return 'sandbox-denial-marker';
 if(text.includes('converter blocked:'))return 'runtime-preflight-blocked';
 if(text.includes('sandboxed converter could not start:'))return 'runtime-spawn-failed';
 return stderr.trim()?'unclassified-stderr':'empty';
}
export async function command(executable:string,args:string[],signal?:AbortSignal,timeoutMs=120_000,cwd?:string):Promise<string>{
 abort(signal);const resolved=await executablePath(executable);
 const home=await fs.mkdtemp(path.join(cwd??tmpdir(),'.maviso-tool-home-'));
 try{return await new Promise((resolve,reject)=>{
  let output='',stderrSample='',settled=false;
  const child=spawn(resolved,args,{cwd,env:{PATH:[path.dirname(resolved),'/usr/bin','/bin','/usr/sbin','/sbin'].join(path.delimiter),HOME:home,TMPDIR:home,LANG:'en_US.UTF-8'},stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
  const untrack=trackProcessGroup(child.pid);child.once('close',untrack);child.once('error',untrack);
  const kill=()=>{try{if(child.pid&&process.platform!=='win32')process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}};
  const done=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);if(error)reject(error);else resolve(output);};
  const cancel=()=>{kill();done(new DOMException('Generation cancelled; no partial result was published.','AbortError'));};
  const timer=setTimeout(()=>{kill();done(new Error(`Document/media renderer timed out after ${timeoutMs}ms (diagnostic ${rendererDiagnostic(stderrSample)}). No result was published.`));},timeoutMs);
  // Never reflect stderr: a converter may echo document text or sensitive path data.
  child.stdout?.on('data',chunk=>{if(output.length<8192)output+=chunk.toString().slice(0,8192-output.length);});child.stderr?.on('data',chunk=>{if(stderrSample.length<4096)stderrSample+=chunk.toString().slice(0,4096-stderrSample.length);});
  child.on('error',error=>{const code=(error as NodeJS.ErrnoException).code;const safeCode=typeof code==='string'&&/^[A-Z0-9_]{1,32}$/.test(code)?code:'unknown';done(new Error(`Document/media renderer unavailable: ${path.basename(executable)} (spawn error ${safeCode}; diagnostic ${rendererDiagnostic(stderrSample)}). Install the packaged tools.`));});
  child.on('close',(code,signalCode)=>{if(code===0)return done();const exit=code===null?'unknown':String(code);const closedBy=signalCode&&/^SIG[A-Z0-9]+$/.test(signalCode)?signalCode:'none';done(new Error(`Document/media renderer ${path.basename(executable)} failed (exit ${exit}; signal ${closedBy}; diagnostic ${rendererDiagnostic(stderrSample)}).`));});
  signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 });}finally{await fs.rm(home,{recursive:true,force:true});}
}
export async function renderPDF(input:string,stage:string,soffice:string,pdfRenderer:string,expectedPages:number,signal?:AbortSignal):Promise<{pdf:string;previews:string[];rendererVersion:string}>{stage=await fs.realpath(stage);const profile=path.join(stage,'profile');await fs.mkdir(profile,{mode:0o700});const out=path.join(stage,'preview');await fs.mkdir(out,{recursive:true});let version:string;
 try{const flags=['-env:UserInstallation='+pathToFileURL(profile).href,'--headless','--nologo','--nodefault','--norestore'];version=(await command(soffice,[...flags,'--version'],signal,120_000,stage)).trim();const filter=path.extname(input)==='.pptx'?'pdf:impress_pdf_Export':'pdf:writer_pdf_Export';await command(soffice,[...flags,'--convert-to',filter,'--outdir',out,input],signal,120_000,stage);}finally{await fs.rm(profile,{recursive:true,force:true});}
 const generated=path.join(out,path.basename(input,path.extname(input))+'.pdf');let pdf:Buffer;try{pdf=await fs.readFile(generated);}catch{fail('pdf_failed','LibreOffice did not produce a PDF; no preview can be claimed.');}if(pdf.subarray(0,5).toString()!=='%PDF-'||pdf.length<500)fail('pdf_failed','Renderer returned an invalid PDF.');const pdfPath=path.join(stage,'document.pdf');await fs.rename(generated,pdfPath);await fs.rm(out,{recursive:true,force:true});const previewDir=path.join(stage,'previews');if(/^pdftoppm(?:\.exe)?$/i.test(path.basename(pdfRenderer))){await fs.mkdir(previewDir);await command(pdfRenderer,['-png','-r','110',pdfPath,path.join(previewDir,'page')],signal,120_000,stage);}else await command(pdfRenderer,[pdfPath,previewDir],signal,120_000,stage);
 const files=(await fs.readdir(previewDir)).filter(f=>/^page-\d+\.png$/.test(f)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]));if(files.length!==expectedPages)fail('rendered_page_mismatch','Rendered page count '+files.length+' differs from planned '+expectedPages+'. Content may overflow; revise the plan, do not truncate it.');const previews:string[]=[];for(let i=0;i<files.length;i++){const bytes=await fs.readFile(path.join(previewDir,files[i]));let size;try{size=imageSize(bytes);}catch{fail('preview_failed','PDF renderer did not return a real page PNG.');}if(size.type!=='png'||!size.width||size.width<300||!size.height||size.height<300)fail('preview_failed','PDF preview dimensions are invalid.');const filename='page-'+(i+1)+'.png';if(files[i]!==filename)await fs.rename(path.join(previewDir,files[i]),path.join(previewDir,filename));previews.push('previews/'+filename);}return {pdf:'document.pdf',previews,rendererVersion:version};}
