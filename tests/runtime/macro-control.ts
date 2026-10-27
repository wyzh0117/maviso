// TEST ONLY. This profile is never shipped or used by the production wrapper.
import path from 'node:path';import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
export const activationProfile='<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>false</value></prop><prop oor:name="DisableActiveContent" oor:op="fuse"><value>false</value></prop><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>0</value></prop><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item></oor:items>';
/** Open only the smoke harness's original synthetic ODF in the SAME OS sandbox.
 * Unlike --convert-to (hidden, implicit NEVER_EXECUTE), ordinary headless opening
 * uses MacroExecMode::USE_CONFIG in pinned LO dispatchwatcher.cxx lines397–399.
 * The sole macro writes a job-local marker; no network/secret access is granted. */
export async function proveSyntheticMacroActivation(runtime:string,job:string){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Synthetic macro activation requires real macOS arm64');
 if(!/^\.maviso-import-[A-Za-z0-9_-]+$/.test(path.basename(job)))throw new Error('Expected synthetic private import job');
 const marker=path.join(job,'macro-executed'),input=path.join(job,'input.doc'),profile=path.join(job,'activation-profile'),office=path.join(runtime,'LibreOffice.app');
 await mkdir(path.join(profile,'user'),{recursive:true,mode:0o700});await writeFile(path.join(profile,'user/registrymodifications.xcu'),activationProfile,{mode:0o600});
 const child=spawn('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(runtime,'policy/soffice.sb'),path.join(office,'Contents/MacOS/soffice'),`-env:UserInstallation=${pathToFileURL(profile).href}`,'--headless','--nologo','--nodefault','--norestore',input],{
  cwd:job,detached:true,stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin',HOME:job,TMPDIR:job,LANG:'en_US.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.'}
 });
 let stdout='',stderr='',startupError='',closed=false;
 child.stdout?.on('data',data=>{stdout=(stdout+data.toString()).slice(-8000);});child.stderr?.on('data',data=>{stderr=(stderr+data.toString()).slice(-8000);});
 child.on('error',error=>{startupError=error.message;});const close=new Promise<void>(resolve=>child.once('close',()=>{closed=true;resolve();}));
 try{
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
   if(await stat(marker).then(s=>s.isFile(),()=>false)){
    if((await readFile(marker,'utf8')).trim()!=='macro ran')throw new Error('Unexpected synthetic macro marker');
    return {activated:true,mode:'normal headless open with test-only macro-enabled profile',sameOperatingSystemSandbox:true};
   }
   if(closed||startupError)break;await delay(100);
  }
  throw new Error(`Synthetic macro activation not established: ${JSON.stringify({startupError,exitCode:child.exitCode,signal:child.signalCode,stdout,stderr})}`);
 }finally{
  // Own detached group only, including any office child; no surviving converter.
  if(child.pid){try{process.kill(-child.pid,'SIGTERM');}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}}
  await Promise.race([close,delay(1000)]);
  if(!closed&&child.pid){try{process.kill(-child.pid,'SIGKILL');}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}await Promise.race([close,delay(1000)]);}
 }
}
