import path from 'node:path';
import {access,lstat,mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {validateInvocation,secureProfile} from '../policy/soffice-policy.ts';
const FONTCONFIG='<?xml version="1.0"?><fontconfig><dir>/System/Library/Fonts</dir><dir>/System/Library/Fonts/Supplemental</dir><cachedir prefix="xdg">fontconfig</cachedir></fontconfig>';
async function assertPrivateDirectory(directory){
 const stat=await lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid?.()||(stat.mode&0o077)!==0||await realpath(directory)!==directory)throw new Error('Unsafe private fontconfig directory');
}
async function secureFontconfig(job){
 const canonicalJob=await realpath(job),root=await mkdtemp(path.join(canonicalJob,'.maviso-fontconfig-'));
 try{
  await assertPrivateDirectory(root);const cacheHome=path.join(root,'cache');await mkdir(cacheHome,{mode:0o700});await assertPrivateDirectory(cacheHome);
  const cacheDir=path.join(cacheHome,'fontconfig');await mkdir(cacheDir,{mode:0o700});await assertPrivateDirectory(cacheDir);
  const config=path.join(root,'fonts.conf');await writeFile(config,FONTCONFIG,{mode:0o600,flag:'wx'});const file=await lstat(config);if(!file.isFile()||file.isSymbolicLink()||file.uid!==process.getuid?.()||(file.mode&0o077)!==0)throw new Error('Unsafe private fontconfig file');
  return{root,config,configDir:root,cacheHome};
 }catch(error){await rm(root,{recursive:true,force:true});throw error;}
}
let fontconfigRoot;
try {
 if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Sandboxed converter requires verified macOS arm64 runtime');
 await access('/usr/bin/sandbox-exec');
 const runtime=await realpath(path.join(import.meta.dirname,'..'));
 const {job,args}=await validateInvocation(process.cwd(),process.argv.slice(2));
 await secureProfile(job,path.join(runtime,'policy','registrymodifications.xcu'));
 const fontconfig=await secureFontconfig(job);fontconfigRoot=fontconfig.root;
 const office=path.join(runtime,'LibreOffice.app');
 const child=spawn('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(runtime,'policy','soffice.sb'),path.join(office,'Contents','MacOS','soffice'),...args],{
  cwd:job,stdio:'inherit',env:{PATH:'/usr/bin:/bin',HOME:job,TMPDIR:job,LANG:'en_US.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.',FONTCONFIG_FILE:fontconfig.config,FONTCONFIG_PATH:fontconfig.configDir,XDG_CACHE_HOME:fontconfig.cacheHome}
 });
 const cleanup=async()=>{if(fontconfigRoot){const root=fontconfigRoot;fontconfigRoot=undefined;await rm(root,{recursive:true,force:true});}};
 child.on('error',async e=>{console.error(`Sandboxed converter could not start: ${e.message}`);process.exitCode=78;await cleanup();});
 child.on('exit',async(code,signal)=>{process.exitCode=code??(signal?128:1);await cleanup();});
 // Keep the worker-created process group intact so its group cancellation reaches LibreOffice too.
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{child.kill(signal);});
}catch(e){if(fontconfigRoot)await rm(fontconfigRoot,{recursive:true,force:true});console.error(`Converter blocked: ${e.message}`);process.exitCode=78;}
