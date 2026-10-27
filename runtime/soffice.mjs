import path from 'node:path';
import {access,realpath} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {validateInvocation,secureProfile} from '../policy/soffice-policy.ts';
try {
 if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Sandboxed converter requires verified macOS arm64 runtime');
 await access('/usr/bin/sandbox-exec');
 const runtime=await realpath(path.join(import.meta.dirname,'..'));
 const {job,args}=await validateInvocation(process.cwd(),process.argv.slice(2));
 await secureProfile(job,path.join(runtime,'policy','registrymodifications.xcu'));
 const office=path.join(runtime,'LibreOffice.app');
 const child=spawn('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(runtime,'policy','soffice.sb'),path.join(office,'Contents','MacOS','soffice'),...args],{
  cwd:job,stdio:'inherit',env:{PATH:'/usr/bin:/bin',HOME:job,TMPDIR:job,LANG:'en_US.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.'}
 });
 child.on('error',e=>{console.error(`Sandboxed converter could not start: ${e.message}`);process.exitCode=78;});
 child.on('exit',(code,signal)=>{process.exitCode=code??(signal?128:1);});
 // Keep the worker-created process group intact so its group cancellation reaches LibreOffice too.
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{child.kill(signal);});
}catch(e){console.error(`Converter blocked: ${e.message}`);process.exitCode=78;}
