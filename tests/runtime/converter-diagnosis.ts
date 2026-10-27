// TEST ONLY: finite diagnostics for a hash-pinned ORIGINAL synthetic DOC. Never shipped.
import {readFile,writeFile,mkdir,rm,realpath} from 'node:fs/promises';
import path from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';
import {validateInvocation,secureProfile} from '../../runtime/soffice-policy.ts';
import {describeProcessResult} from './process-result.ts';
import {candidateServices} from './diagnostics.ts';
export {candidateServices} from './diagnostics.ts';
export async function diagnoseSyntheticConverter(runtime:string,job:string){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Converter diagnosis requires real macOS arm64');
 const expected='7f916b842ed3ee0786e68235f1d646fb653394984b532c25d80cbeec8e09c87c';
 if(createHash('sha256').update(await readFile(path.join(job,'input.doc'))).digest('hex')!==expected)throw new Error('Only the original fixed synthetic DOC can be diagnosed');
 runtime=await realpath(runtime);job=await realpath(job);
 const office=path.join(runtime,'LibreOffice.app'),exe=path.join(office,'Contents/MacOS/soffice'),policy=await readFile(path.join(runtime,'policy/soffice.sb'),'utf8');
 const args=[`-env:UserInstallation=${pathToFileURL(path.join(job,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore','--convert-to','docx:Office Open XML Text','--outdir',path.join(job,'converted'),path.join(job,'input.doc')];
 await validateInvocation(job,args);
 const results: Array<Record<string,unknown>>=[];
 const env={PATH:'/usr/bin:/bin',HOME:job,TMPDIR:job,LANG:'en_US.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.'};
 async function attempt(name:string,names:readonly string[],unsandboxed=false){
  // Exact same private cwd, input, flags and clean trusted profile for each run.
  await rm(path.join(job,'profile'),{recursive:true,force:true});await mkdir(path.join(job,'profile'),{mode:0o700});
  await secureProfile(job,path.join(runtime,'policy/registrymodifications.xcu'));
  await rm(path.join(job,'converted/input.docx'),{force:true});
  const file=path.join(job,`diagnostic-${name}.sb`);
  await writeFile(file,policy+'\n'+(names.length?'(allow mach-lookup '+names.map(value=>`(global-name "${value}")`).join(' ')+')':'')+'\n',{mode:0o600});
  const result=spawnSync(unsandboxed?exe:'/usr/bin/sandbox-exec',unsandboxed?args:['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',file,exe,...args],{cwd:job,env,encoding:'utf8',timeout:15000,killSignal:'SIGKILL',maxBuffer:1_000_000});
  const validOutput=await readFile(path.join(job,'converted/input.docx')).then(bytes=>bytes.subarray(0,2).equals(Buffer.from('PK')),()=>false);
  const passed=result.status===0&&validOutput;
  results.push({name,additionalExactMachNames:[...names],unsandboxed,passed,validOutput,...describeProcessResult(result)});
  return passed;
 }
 // All experimental sandbox runs precede the sole approved unsandboxed control.
 const baseline=await attempt('baseline',[]);
 let minimal:string[]|undefined;
 if(!baseline){
  for(const [index,name] of candidateServices.entries())if(await attempt(`single-${index}`,[name])){minimal=[name];break;}
  if(!minimal&&await attempt('combined',candidateServices)){
   minimal=[...candidateServices];
   for(const [index,name] of candidateServices.entries()){
    const candidate:string[]=(minimal??[]).filter(value=>value!==name);
    if(await attempt(`leave-out-${index}`,candidate))minimal=candidate;
   }
  }
  if(minimal)await attempt('baseline-after-success',[]);
 }
 await attempt('original-synthetic-unsandboxed-positive',[],true);
 return {fixtureSHA256:expected,productionPolicyUnchanged:true,results,minimalCandidate: minimal??null};
}
