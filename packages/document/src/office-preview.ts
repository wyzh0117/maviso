import AdmZip from 'adm-zip';
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {chmod,lstat,mkdir,open,readFile,realpath,rename,rm,unlink,rmdir,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createInflateRaw} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {trackProcessGroup} from '../../process/src/groups.ts';
import {attribute,children,parseXML} from './xml.ts';

export type OfficePreviewFormat = 'pptx'|'docx';
export interface OfficePreviewResult {previewRef:string;sha256:string;format:OfficePreviewFormat}
export interface OfficePreviewOptions {
  /** Absolute path already resolved by the native file-grant boundary. */
  inputPath:string;
  /** Worker-private data root, never supplied by the renderer. */
  dataRoot:string;
  format:OfficePreviewFormat;
  /** Native initialization supplies the packaged runtime wrapper, not a renderer value. */
  sofficePath:string;
  signal?:AbortSignal;
  /** A lower bound is useful to exercise timeout behavior in deterministic fake-converter tests. */
  timeoutMs?:number;
  /** Internal monotonic deadline measured from receipt of the native worker request. */
  deadlineAt?:number;
}

const MAX_INPUT_BYTES=128*1024*1024;
const MAX_PACKAGE_UNCOMPRESSED_BYTES=256*1024*1024;
const MAX_ENTRY_UNCOMPRESSED_BYTES=64*1024*1024;
const MAX_PDF_BYTES=128*1024*1024;
const MAX_CONVERTER_OUTPUT_BYTES=128*1024;
const MAX_TIMEOUT_MS=120_000;
const MIN_PDF_BYTES=200;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NATIVE_RENDER_STAGING_PREFIX='.maviso-preview-';
function isNativeRenderStagingName(name:string):boolean{
  if(!name.startsWith(NATIVE_RENDER_STAGING_PREFIX))return false;
  const suffix=name.slice(NATIVE_RENDER_STAGING_PREFIX.length);
  return UUID.test(suffix)&&suffix===suffix.toUpperCase();
}
const FORMAT:Record<OfficePreviewFormat,{extension:string;filter:string;part:string;contentType:string}>={
  pptx:{extension:'.pptx',filter:'pdf:impress_pdf_Export',part:'ppt/presentation.xml',contentType:'presentationml.presentation.main+xml'},
  docx:{extension:'.docx',filter:'pdf:writer_pdf_Export',part:'word/document.xml',contentType:'wordprocessingml.document.main+xml'},
};

function fail(message:string):never{throw new Error(message);}
function hash(bytes:Buffer):string{return createHash('sha256').update(bytes).digest('hex');}
const CRC_TABLE=Uint32Array.from({length:256},(_,value)=>{let crc=value;for(let bit=0;bit<8;bit++)crc=(crc&1)?(0xedb88320^(crc>>>1)):(crc>>>1);return crc>>>0;});
function cancelled(signal?:AbortSignal):void{if(signal?.aborted)throw new DOMException('Office preview cancelled','AbortError');}
function checkPreviewBudget(deadlineAt:number,signal?:AbortSignal):void{cancelled(signal);if(performance.now()>=deadlineAt)fail('Office preview timed out');}
function yieldPreviewWork():Promise<void>{return new Promise(resolve=>setImmediate(resolve));}

/** @internal Cleanup sequencing is exported only for focused ownership/deadline tests. */
export async function finalizeOwnedOfficePreview(options:{
  resultReady:boolean;deadlineAt:number;signal?:AbortSignal;
  removeJob:()=>Promise<void>;removeArtifact:()=>Promise<void>;removePreviewRoot:()=>Promise<void>;
}):Promise<void>{
  let failed=false,firstFailure:unknown;
  const recordFailure=(error:unknown)=>{if(!failed){failed=true;firstFailure=error;}};
  const attempt=async(action:()=>Promise<void>)=>{try{await action();}catch(error){recordFailure(error);}};
  await attempt(options.removeJob);
  if(options.resultReady&&!failed)await attempt(async()=>checkPreviewBudget(options.deadlineAt,options.signal));
  if(!options.resultReady||failed)await attempt(options.removeArtifact);
  let rootFailed=false;
  try{await options.removePreviewRoot();}catch(error){recordFailure(error);rootFailed=true;}
  if(rootFailed&&options.resultReady){await attempt(options.removeArtifact);await attempt(options.removePreviewRoot);}
  if(failed)throw firstFailure;
}

async function zipCRC32(bytes:Buffer,deadlineAt:number,signal?:AbortSignal):Promise<number>{
  let crc=0xffffffff;
  const chunkSize=256*1024;
  for(let start=0;start<bytes.length;start+=chunkSize){
    checkPreviewBudget(deadlineAt,signal);
    const end=Math.min(bytes.length,start+chunkSize);
    for(let index=start;index<end;index++)crc=CRC_TABLE[(crc^bytes[index]!)&0xff]^(crc>>>8);
    await yieldPreviewWork();
  }
  checkPreviewBudget(deadlineAt,signal);
  return (crc^0xffffffff)>>>0;
}

async function inflateRawBounded(compressed:Buffer,maximumOutput:number,deadlineAt:number,signal?:AbortSignal):Promise<Buffer>{
  const inflater=createInflateRaw(),chunks:Buffer[]=[];let total=0;
  const output=(async()=>{
    for await(const value of inflater){
      checkPreviewBudget(deadlineAt,signal);
      const chunk=Buffer.from(value as Uint8Array);total+=chunk.length;
      if(total>maximumOutput)fail('Office package DEFLATE expansion exceeded the preview limit or is malformed');
      chunks.push(chunk);
      await yieldPreviewWork();
    }
    return Buffer.concat(chunks,total);
  })();
  try{
    const chunkSize=64*1024;
    for(let start=0;start<compressed.length;start+=chunkSize){
      checkPreviewBudget(deadlineAt,signal);
      if(!inflater.write(compressed.subarray(start,Math.min(compressed.length,start+chunkSize)))){
        await Promise.race([new Promise<void>(resolve=>inflater.once('drain',resolve)),output.then(()=>{throw new Error('Office package inflater closed before input completed');})]);
      }
      await yieldPreviewWork();
    }
    inflater.end();
    const result=await output;
    checkPreviewBudget(deadlineAt,signal);
    return result;
  }catch(error){
    inflater.destroy();
    await output.catch(()=>{});
    throw error;
  }
}

async function privateDirectory(directory:string):Promise<void>{
  const info=await lstat(directory);
  if(info.isSymbolicLink()||!info.isDirectory()||info.uid!==process.getuid?.())fail('Office preview requires an owned private directory');
  if((info.mode&0o077)!==0){await chmod(directory,0o700);}
  const secured=await lstat(directory);
  if((secured.mode&0o077)!==0||await realpath(directory)!==directory)fail('Office preview directory is not private and canonical');
}

async function canonicalDataRoot(value:string):Promise<string>{
  if(typeof value!=='string'||!path.isAbsolute(value)||path.resolve(value)!==value)fail('Office preview requires the worker private data root');
  await privateDirectory(value);
  return value;
}

async function readNativeGrant(inputPath:string,format:OfficePreviewFormat,deadlineAt:number,signal?:AbortSignal):Promise<Buffer>{
  checkPreviewBudget(deadlineAt,signal);
  if(typeof inputPath!=='string'||!path.isAbsolute(inputPath)||path.resolve(inputPath)!==inputPath)fail('Only native-approved absolute source paths are accepted');
  if(!Object.hasOwn(FORMAT,format)||path.extname(inputPath).toLowerCase()!==FORMAT[format].extension)fail('Only matching PPTX or DOCX original-layout previews are supported');
  const canonicalInput=await realpath(inputPath);checkPreviewBudget(deadlineAt,signal);
  if(canonicalInput!==inputPath)fail('Source path is not canonical');
  const beforePath=await lstat(inputPath);checkPreviewBudget(deadlineAt,signal);
  if(beforePath.isSymbolicLink()||!beforePath.isFile()||beforePath.size<4||beforePath.size>MAX_INPUT_BYTES)fail('Office source file exceeds the supported size or format limits');
  const handle=await open(inputPath,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  let bytes:Buffer;
  try{
    const before=await handle.stat({bigint:true});checkPreviewBudget(deadlineAt,signal);
    if(!before.isFile()||before.size<4n||before.size>BigInt(MAX_INPUT_BYTES)||before.ino!==BigInt(beforePath.ino)||before.dev!==BigInt(beforePath.dev))fail('Office source changed before it could be safely copied');
    bytes=await handle.readFile();
    checkPreviewBudget(deadlineAt,signal);
    const after=await handle.stat({bigint:true});checkPreviewBudget(deadlineAt,signal);
    if(bytes.length!==Number(before.size)||after.size!==before.size||after.ino!==before.ino||after.dev!==before.dev||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs)fail('Office source changed while it was being copied');
  }finally{await handle.close();}
  if(!bytes||bytes.length<4||bytes.length>MAX_INPUT_BYTES||bytes[0]!==0x50||bytes[1]!==0x4b)fail('Source is not a valid Office Open XML package');
  await validatePackage(bytes,format,deadlineAt,signal);
  checkPreviewBudget(deadlineAt,signal);
  return bytes;
}

async function validatePackage(bytes:Buffer,format:OfficePreviewFormat,deadlineAt:number,signal?:AbortSignal):Promise<void>{
  try{
    checkPreviewBudget(deadlineAt,signal);
    const zip=new AdmZip(bytes),main=FORMAT[format],entries=zip.getEntries();
    checkPreviewBudget(deadlineAt,signal);
    if(entries.length>20_000)fail('Office package contains too many entries');
    let advertisedTotal=0;
    for(let index=0;index<entries.length;index++){
      checkPreviewBudget(deadlineAt,signal);
      const entry=entries[index]!;
      const {size,compressedSize,method}=entry.header;
      if(!Number.isSafeInteger(size)||size<0||size>MAX_ENTRY_UNCOMPRESSED_BYTES||!Number.isSafeInteger(compressedSize)||compressedSize<0||compressedSize>bytes.length)fail('Office package entry exceeds the preview size limit');
      if(method===0&&compressedSize!==size)fail('Office package stored entry has inconsistent sizes');
      advertisedTotal+=size;
      if(!Number.isSafeInteger(advertisedTotal)||advertisedTotal>MAX_PACKAGE_UNCOMPRESSED_BYTES)fail('Office package aggregate uncompressed size exceeds the preview limit');
      if((index&127)===127)await yieldPreviewWork();
    }
    // Force a bounded decompression and CRC pass before handing the archive to
    // LibreOffice. DEFLATE output is capped by our remaining aggregate budget,
    // independent of attacker-controlled declared sizes, so understated headers
    // cannot make a tiny archive expand without bound.
    let actualTotal=0;
    for(let index=0;index<entries.length;index++){
      checkPreviewBudget(deadlineAt,signal);
      const entry=entries[index]!;
      if(entry.header.flags&0x01)fail('Office package encrypted entries are not supported for preview');
      let compressed:Buffer;try{compressed=entry.getCompressedData();}catch{fail('Office package compressed entry is malformed');}
      checkPreviewBudget(deadlineAt,signal);
      if(compressed.length!==entry.header.compressedSize)fail('Office package compressed size is inconsistent');
      const remaining=MAX_PACKAGE_UNCOMPRESSED_BYTES-actualTotal;
      let data:Buffer;
      if(entry.header.method===0)data=compressed;
      else if(entry.header.method===8){
        try{data=await inflateRawBounded(compressed,Math.max(1,Math.min(MAX_ENTRY_UNCOMPRESSED_BYTES,remaining)),deadlineAt,signal);}
        catch(error){if(error instanceof Error&&(error.name==='AbortError'||error.message==='Office preview timed out'||/Office package/.test(error.message)))throw error;fail('Office package DEFLATE expansion exceeded the preview limit or is malformed');}
      }else fail('Office package uses an unsupported compression method');
      const local=(entry.header as unknown as {localHeader:{method:number;size:number;compressedSize:number}}).localHeader,descriptor=(entry.header.flags&0x08)!==0;
      if(data.length>MAX_ENTRY_UNCOMPRESSED_BYTES||data.length!==entry.header.size)fail('Office package entry has inconsistent uncompressed size');
      actualTotal+=data.length;
      if(!Number.isSafeInteger(actualTotal)||actualTotal>MAX_PACKAGE_UNCOMPRESSED_BYTES)fail('Office package actual uncompressed size exceeds the preview limit');
      if(await zipCRC32(data,deadlineAt,signal)!==entry.header.crc)fail('Office package entry checksum is invalid');
      if(local.method!==entry.header.method||(!descriptor&&(local.size!==entry.header.size||local.compressedSize!==entry.header.compressedSize))||(descriptor&&((local.size!==0&&local.size!==entry.header.size)||(local.compressedSize!==0&&local.compressedSize!==entry.header.compressedSize))))fail('Office package local and central entry headers disagree');
      if((index&31)===31)await yieldPreviewWork();
    }
    checkPreviewBudget(deadlineAt,signal);
    const contentTypes=zip.getEntry('[Content_Types].xml');
    if(!contentTypes||contentTypes.header.size>1024*1024||contentTypes.header.compressedSize>1024*1024||!zip.getEntry(main.part))fail('Office package is missing required presentation/document parts');
    const types=contentTypes.getData().toString('utf8');
    checkPreviewBudget(deadlineAt,signal);
    if(!types.includes(main.part)||!types.includes(main.contentType))fail('Office package does not match the selected preview format');
    for(let index=0;index<entries.length;index++){
      checkPreviewBudget(deadlineAt,signal);
      const entry=entries[index]!;
      if(!entry.entryName.endsWith('.rels'))continue;
      if(entry.header.size>1_000_000||entry.header.compressedSize>1_000_000)fail('Office relationship part exceeds the preview safety limit');
      const relationships=parseXML(entry.getData());
      checkPreviewBudget(deadlineAt,signal);
      if(relationships.name!=='Relationships'||relationships.uri!=='http://schemas.openxmlformats.org/package/2006/relationships')fail('Office relationship part is malformed');
      const relations=children(relationships,'Relationship');
      for(let relationIndex=0;relationIndex<relations.length;relationIndex++){
        checkPreviewBudget(deadlineAt,signal);
        const relationship=relations[relationIndex]!;
        const target=attribute(relationship,'Target')??'',type=attribute(relationship,'Type')??'',mode=attribute(relationship,'TargetMode');
        if(mode==='External'){
          // Hyperlinks are inert while rendering the rasterized preview; linked
          // images, objects, templates and other external relations can trigger
          // an implicit fetch in Office converters and are refused.
          if(!type.endsWith('/hyperlink')||!/^https?:\/\//i.test(target))fail('Office package contains a linked external resource; preview will not fetch it');
        }else if(/^[a-z][a-z0-9+.-]*:/i.test(target)&&!type.endsWith('/hyperlink')){
          fail('Office package contains an external resource without safe hyperlink semantics');
        }
        if((relationIndex&127)===127)await yieldPreviewWork();
      }
      if((index&31)===31)await yieldPreviewWork();
    }
  }catch(error){if(error instanceof Error&&(error.name==='AbortError'||error.message==='Office preview timed out'||/Office package/.test(error.message)))throw error;fail('Office source package is malformed');}
}

function pdfValid(bytes:Buffer):boolean{
  if(bytes.length<MIN_PDF_BYTES||bytes.length>MAX_PDF_BYTES||bytes.subarray(0,5).toString()!=='%PDF-')return false;
  return bytes.subarray(Math.max(0,bytes.length-2048)).lastIndexOf(Buffer.from('%%EOF'))>=0;
}

function stderrCategory(sample:Buffer):string{
  const text=sample.toString('utf8').toLowerCase();
  if(/operation not permitted|permission denied|\beperm\b/.test(text))return 'permission-denial-marker';
  return sample.length?'unclassified-stderr':'no-stderr';
}

async function run(bin:string,args:string[],job:string,deadline:number,signal?:AbortSignal):Promise<string>{
  checkPreviewBudget(deadline,signal);
  const remaining=deadline-performance.now();if(remaining<=0)fail('Office preview converter timed out');
  return await new Promise<string>((resolve,reject)=>{
    let done=false,timedOut=false,cancelRequested=false,stopping=false,overflow=false,outputBytes=0,stdout='',stderr=Buffer.alloc(0),killTimer:ReturnType<typeof setTimeout>|undefined;
    const stage=args.includes('--version')?'version':'convert';
    const child=spawn(bin,args,{cwd:job,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:job,TMPDIR:job,XDG_CACHE_HOME:path.join(job,'cache'),LANG:'C.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.'}});
    const untrack=trackProcessGroup(child.pid);
    const kill=()=>{
      if(stopping)return;stopping=true;
      try{if(child.pid&&process.platform!=='win32')process.kill(-child.pid,'SIGTERM');else child.kill('SIGTERM');}catch{}
      killTimer=setTimeout(()=>{try{if(child.pid&&process.platform!=='win32')process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}},500);killTimer.unref();
    };
    const abort=()=>{cancelRequested=true;kill();};
    const timer=setTimeout(()=>{timedOut=true;kill();},remaining);timer.unref();
    signal?.addEventListener('abort',abort,{once:true});
    const cleanup=()=>{clearTimeout(timer);if(killTimer)clearTimeout(killTimer);signal?.removeEventListener('abort',abort);untrack();};
    const onOutput=(chunk:Buffer,keep:boolean)=>{
      outputBytes+=chunk.length;
      if(keep)stdout+=chunk.toString('utf8');
      else if(stderr.length<4096)stderr=Buffer.concat([stderr,chunk.subarray(0,4096-stderr.length)]);
      if(outputBytes>MAX_CONVERTER_OUTPUT_BYTES){overflow=true;kill();}
    };
    child.stdout.on('data',(chunk:Buffer)=>onOutput(chunk,true));
    child.stderr.on('data',(chunk:Buffer)=>onOutput(chunk,false));
    child.once('error',()=>{if(done)return;done=true;cleanup();reject(new Error('Packaged Office preview converter could not start (spawn-failed)'));});
    child.once('close',(code,signalName)=>{
      if(done)return;done=true;
      if(stopping&&child.pid&&process.platform!=='win32'){try{process.kill(-child.pid,'SIGKILL');}catch{}}
      cleanup();
      if(cancelRequested||signal?.aborted)return reject(new DOMException('Office preview cancelled','AbortError'));
      if(timedOut)return reject(new Error('Office preview converter timed out'));
      if(overflow)return reject(new Error('Office preview converter exceeded its output limit'));
      if(code!==0){
        const exit=Number.isInteger(code)?`exit ${code}`:'exit unknown';
        const signalLabel=typeof signalName==='string'&&/^SIG[A-Z0-9]+$/.test(signalName)?signalName:'none';
        return reject(Object.assign(new Error(`Office preview ${stage} failed (${exit}; signal ${signalLabel}; ${stderrCategory(stderr)})`),{code:'office_preview_failed'}));
      }
      resolve(stdout);
    });
    if(signal?.aborted)abort();
  });
}
async function sourcePdf(job:string,deadlineAt:number,signal?:AbortSignal):Promise<Buffer>{
  checkPreviewBudget(deadlineAt,signal);
  const file=path.join(job,'preview','document.pdf');
  let info;try{info=await lstat(file);}catch{fail('Office preview converter produced no PDF');}
  checkPreviewBudget(deadlineAt,signal);
  if(info.isSymbolicLink()||!info.isFile()||info.size<MIN_PDF_BYTES||info.size>MAX_PDF_BYTES)fail('Office preview PDF failed validation');
  if(await realpath(file)!==file)fail('Office preview PDF failed validation');
  checkPreviewBudget(deadlineAt,signal);
  const bytes=await readFile(file);
  checkPreviewBudget(deadlineAt,signal);
  if(bytes.length!==info.size||!pdfValid(bytes))fail('Office preview PDF failed validation');
  return bytes;
}

/**
 * Produces a read-only original-layout PDF through the packaged LibreOffice wrapper.
 * Source bytes are copied into a unique 0700 job and never opened for writing. The
 * returned nonce names a separate native-openable artifact under dataRoot/previews.
 */
export async function previewOfficeDocument(options:OfficePreviewOptions):Promise<OfficePreviewResult>{
  const {inputPath,format,sofficePath,signal}=options;
  if(typeof format!=='string'||!Object.hasOwn(FORMAT,format))fail('Only PPTX and DOCX original-layout previews are supported');
  if(typeof sofficePath!=='string'||!path.isAbsolute(sofficePath)||path.resolve(sofficePath)!==sofficePath)fail('The packaged Office runtime is unavailable');
  const requestedTimeout=options.timeoutMs??MAX_TIMEOUT_MS;
  if(!Number.isSafeInteger(requestedTimeout)||requestedTimeout<1||requestedTimeout>MAX_TIMEOUT_MS)fail('Office preview timeout is invalid');
  const startedAt=performance.now(),deadlineAt=options.deadlineAt??startedAt+requestedTimeout;
  if(!Number.isFinite(deadlineAt))fail('Office preview deadline is invalid');
  checkPreviewBudget(deadlineAt,signal);
  const root=await canonicalDataRoot(options.dataRoot);checkPreviewBudget(deadlineAt,signal);
  const source=await readNativeGrant(inputPath,format,deadlineAt,signal);checkPreviewBudget(deadlineAt,signal);
  const nonce=randomUUID().toLowerCase();
  const previewRoot=path.join(root,'previews');
  const artifactDirectory=path.join(previewRoot,nonce),job=path.join(root,`.maviso-preview-${nonce}`);
  let resultReady=false,jobCreated=false,artifactCreated=false,previewRootCreated=false;
  try{
    checkPreviewBudget(deadlineAt,signal);
    try{await mkdir(previewRoot,{mode:0o700});previewRootCreated=true;}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    checkPreviewBudget(deadlineAt,signal);
    await privateDirectory(previewRoot);checkPreviewBudget(deadlineAt,signal);
    await mkdir(artifactDirectory,{mode:0o700});artifactCreated=true;checkPreviewBudget(deadlineAt,signal);
    await privateDirectory(artifactDirectory);checkPreviewBudget(deadlineAt,signal);
    await mkdir(job,{mode:0o700});jobCreated=true;checkPreviewBudget(deadlineAt,signal);
    await privateDirectory(job);checkPreviewBudget(deadlineAt,signal);
    for(const directory of ['profile','preview','cache']){await mkdir(path.join(job,directory),{mode:0o700});checkPreviewBudget(deadlineAt,signal);}
    const stagedInput=path.join(job,`document${FORMAT[format].extension}`);
    await writeFile(stagedInput,source,{flag:'wx',mode:0o400});
    checkPreviewBudget(deadlineAt,signal);
    const base=[`-env:UserInstallation=${pathToFileURL(path.join(job,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore'];
    const version=(await run(sofficePath,[...base,'--version'],job,deadlineAt,signal)).trim();
    checkPreviewBudget(deadlineAt,signal);
    if(!/^LibreOffice\b/i.test(version))fail('Unexpected Office preview converter identity');
    await run(sofficePath,[...base,'--convert-to',FORMAT[format].filter,'--outdir',path.join(job,'preview'),stagedInput],job,deadlineAt,signal);
    checkPreviewBudget(deadlineAt,signal);
    const names=await import('node:fs/promises').then(fs=>fs.readdir(path.join(job,'preview')));
    checkPreviewBudget(deadlineAt,signal);
    if(names.length!==1||names[0]!=='document.pdf')fail('Office preview converter produced an unexpected output set');
    const pdf=await sourcePdf(job,deadlineAt,signal),target=path.join(artifactDirectory,'preview.pdf');
    await chmod(path.join(job,'preview','document.pdf'),0o600);
    checkPreviewBudget(deadlineAt,signal);
    await rename(path.join(job,'preview','document.pdf'),target);
    checkPreviewBudget(deadlineAt,signal);
    await chmod(target,0o600);
    checkPreviewBudget(deadlineAt,signal);
    const publishedInfo=await lstat(target);
    checkPreviewBudget(deadlineAt,signal);
    if(publishedInfo.isSymbolicLink()||!publishedInfo.isFile()||publishedInfo.size!==pdf.length||await realpath(target)!==target)fail('Office preview artifact could not be safely published');
    checkPreviewBudget(deadlineAt,signal);
    resultReady=true;
    return{previewRef:nonce,sha256:hash(pdf),format};
  }finally{
    await finalizeOwnedOfficePreview({
      resultReady,deadlineAt,signal,
      removeJob:async()=>{if(jobCreated)await rm(job,{recursive:true,force:true});},
      removeArtifact:async()=>{if(artifactCreated)await rm(artifactDirectory,{recursive:true,force:true});},
      removePreviewRoot:async()=>{if(previewRootCreated){try{await rmdir(previewRoot);}catch(error){const code=(error as NodeJS.ErrnoException).code;if(code!=='ENOTEMPTY'&&code!=='ENOENT')throw error;}}},
    });
  }
}

/**
 * Remove only the exact generated, private nonce directory; no renderer path is
 * accepted. allowMissing is for a caller retaining in-memory session ownership
 * across partial cleanup; it does not authorize discovery or adoption from disk.
 */
export async function discardOfficePreview(dataRoot:string,previewRef:string,options:{allowMissing?:boolean}={}):Promise<void>{
  const root=await canonicalDataRoot(dataRoot);
  if(typeof previewRef!=='string'||!UUID.test(previewRef))fail('Invalid office preview reference');
  const base=path.join(root,'previews');
  const directory=path.join(base,previewRef.toLowerCase());
  try{await privateDirectory(base);await privateDirectory(directory);}catch(error){if(options.allowMissing&&(error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  const entries=await (await import('node:fs/promises')).readdir(directory);
  if(options.allowMissing&&entries.length===0){await rmdir(directory);return;}
  const stagingNames=entries.filter(isNativeRenderStagingName);
  if(stagingNames.length>1||!entries.includes('preview.pdf')||entries.some(name=>name!=='preview.pdf'&&name!=='pages'&&!isNativeRenderStagingName(name)))fail('Office preview artifact is not an owned generated preview');
  const file=path.join(directory,'preview.pdf'),info=await lstat(file);
  if(info.isSymbolicLink()||!info.isFile()||info.size<MIN_PDF_BYTES||info.size>MAX_PDF_BYTES||await realpath(file)!==file)fail('Office preview artifact is invalid');
  const bytes=await readFile(file);
  if(bytes.length!==info.size||!pdfValid(bytes))fail('Office preview artifact is invalid');
  // Native rendering may leave one exact UUID staging directory if its helper
  // is killed before its Swift defer runs. Validate every leaf before deleting
  // any; never recurse through arbitrary hidden directories or links.
  const pageDirectories:string[]=[];
  if(entries.includes('pages'))pageDirectories.push(path.join(directory,'pages'));
  for(const name of stagingNames)pageDirectories.push(path.join(directory,name));
  const pageFiles:string[]=[];
  let total=0;
  for(const pages of pageDirectories){
    const isStaging=isNativeRenderStagingName(path.basename(pages));
    await privateDirectory(pages);
    const names=await (await import('node:fs/promises')).readdir(pages);
    if(names.length>500)fail('Office preview pages exceed the supported limit');
    for(const name of names.sort()){
      if(!/^page-([1-9][0-9]{0,2})\.png$/.test(name)||Number(name.slice(5,-4))>500)fail('Office preview page name is invalid');
      const page=path.join(pages,name),pageInfo=await lstat(page);
      if(pageInfo.isSymbolicLink()||!pageInfo.isFile()||pageInfo.size<(isStaging?0:8)||pageInfo.size>64*1024*1024||await realpath(page)!==page)fail('Office preview page is invalid');
      if(pageFiles.length>=500)fail('Office preview pages exceed the supported limit');
      total+=pageInfo.size;if(total>512*1024*1024)fail('Office preview pages exceed the supported limit');
      const handle=await open(page,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try{
        const opened=await handle.stat();
        if(!opened.isFile()||opened.ino!==pageInfo.ino||opened.dev!==pageInfo.dev||opened.size!==pageInfo.size)fail('Office preview page is invalid');
        if(!isStaging){
          const signature=Buffer.alloc(8),{bytesRead}=await handle.read(signature,0,8,0);
          if(bytesRead!==8||!signature.equals(Buffer.from([137,80,78,71,13,10,26,10])))fail('Office preview page is invalid');
        }
      }finally{await handle.close();}
      pageFiles.push(page);
    }
  }
  for(const page of pageFiles)await unlink(page);
  for(const pages of pageDirectories)await rmdir(pages);
  // PDF last permits retries after a partial PNG cleanup. An empty owned nonce
  // directory is the only permitted remainder after a final rmdir failure.
  await unlink(file);await rmdir(directory);
}
