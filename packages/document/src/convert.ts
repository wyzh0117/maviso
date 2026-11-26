import{trackProcessGroup}from'../../process/src/groups.ts';
import {spawn} from 'node:child_process';import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
export function checkCancelled(signal?:AbortSignal):void {if(signal?.aborted)throw new DOMException('Document import cancelled','AbortError');}
async function run(bin:string,args:string[],directory:string,signal?:AbortSignal):Promise<string>{
 checkCancelled(signal);return new Promise((resolve,reject)=>{let done=false,timedOut=false,cancelled=false,stopping=false,output='',killTimer:ReturnType<typeof setTimeout>|undefined;const p=spawn(bin,args,{cwd:directory,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:directory,TMPDIR:directory,XDG_CACHE_HOME:path.join(directory,'cache'),LANG:'C.UTF-8'}});
 const untrack=trackProcessGroup(p.pid);p.once('close',untrack);p.once('error',untrack);
 const kill=()=>{if(stopping)return;stopping=true;try{if(p.pid&&process.platform!=='win32')process.kill(-p.pid,'SIGTERM');else p.kill('SIGTERM');}catch{}killTimer=setTimeout(()=>{try{if(p.pid&&process.platform!=='win32')process.kill(-p.pid,'SIGKILL');else p.kill('SIGKILL');}catch{}},500);killTimer.unref();};
 const abort=()=>{cancelled=true;kill();};signal?.addEventListener('abort',abort,{once:true});const timer=setTimeout(()=>{timedOut=true;kill();},90_000);timer.unref();
 const cleanup=()=>{clearTimeout(timer);if(killTimer)clearTimeout(killTimer);signal?.removeEventListener('abort',abort);};
 p.stdout.on('data',b=>{output+=b.toString();if(output.length>1_000_000)kill();});p.stderr.on('data',b=>{output+=b.toString();if(output.length>1_000_000)kill();});
 p.on('error',err=>{if(done)return;done=true;cleanup();reject(new Error('Document converter could not start: '+err.message));});
 p.on('close',code=>{if(done)return;done=true;if(stopping&&p.pid&&process.platform!=='win32'){try{process.kill(-p.pid,'SIGKILL');}catch{}}cleanup();if(cancelled||signal?.aborted)return reject(new DOMException('Document import cancelled','AbortError'));if(timedOut)return reject(new Error('Document converter timed out'));if(code!==0)return reject(new Error(`Document converter failed (${code}): ${output.slice(-2000)}`));resolve(output);});
 if(signal?.aborted)abort();
 });
}
export async function convertDOC(input:Buffer,directory:string,options:{signal?:AbortSignal;sofficePath?:string}):Promise<{docx:Buffer;pdf?:Buffer;version:string;previewError?:string}>{
 const profile=path.join(directory,'profile');await mkdir(path.join(profile,'user'),{recursive:true});await mkdir(path.join(directory,'cache'),{recursive:true});await mkdir(path.join(directory,'converted'),{recursive:true});await mkdir(path.join(directory,'preview'),{recursive:true});
 await writeFile(path.join(profile,'user','registrymodifications.xcu'),'<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item><item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop><prop oor:name="Field" oor:op="fuse"><value>false</value></prop><prop oor:name="Chart" oor:op="fuse"><value>false</value></prop></item></oor:items>');
 const file=path.join(directory,'input.doc');await writeFile(file,input,{mode:0o400});const bin=options.sofficePath||'soffice';const base=[`-env:UserInstallation=${pathToFileURL(profile).href}`,'--headless','--nologo','--nodefault','--norestore'];
 const version=(await run(bin,[...base,'--version'],directory,options.signal)).trim();if(!/LibreOffice/i.test(version))throw new Error('Unexpected document converter identity');
 await run(bin,[...base,'--convert-to','docx:Office Open XML Text','--outdir',path.join(directory,'converted'),file],directory,options.signal);
 let docx:Buffer;try{if((await stat(path.join(directory,'converted','input.docx'))).size>64_000_000)throw new Error('Converted DOCX size limit exceeded');docx=await readFile(path.join(directory,'converted','input.docx'));}catch{throw new Error('Document conversion produced no DOCX output');}if(docx.length<4||docx[0]!==0x50||docx[1]!==0x4b)throw new Error('Converter output is not a DOCX ZIP');
 let pdf:Buffer|undefined,previewError:string|undefined;try{await run(bin,[...base,'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(directory,'preview'),file],directory,options.signal);if((await stat(path.join(directory,'preview','input.pdf'))).size>128_000_000)throw new Error('PDF preview size limit exceeded');pdf=await readFile(path.join(directory,'preview','input.pdf'));if(pdf.subarray(0,5).toString()!=='%PDF-')throw new Error('Invalid PDF preview output');}catch(error){checkCancelled(options.signal);previewError=error instanceof Error?error.message:String(error);pdf=undefined;}
 return {docx,pdf,version,previewError};
}

export async function extractPDFText(input:Buffer,directory:string,rendererPath:string,signal?:AbortSignal):Promise<string[]>{
 if(!path.isAbsolute(rendererPath))throw new Error('Invalid PDF renderer path');
 const file=path.join(directory,'input.pdf'),output=path.join(directory,'text.json');
 await writeFile(file,input,{mode:0o400});
 await run(rendererPath,['--extract-text',file,output],directory,signal);
 if((await stat(output)).size>4_000_000)throw new Error('PDF text extraction output exceeds limit');
 const pages:unknown=JSON.parse(await readFile(output,'utf8'));
 if(!Array.isArray(pages)||pages.length<1||pages.length>500||!pages.every(text=>typeof text==='string')||pages.reduce((bytes,text)=>bytes+Buffer.byteLength(text),0)>512_000)throw new Error('Invalid PDF text extraction result');
 return pages;
}
