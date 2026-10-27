// TEST ONLY: original tiny AppKit program, fresh bundle identity for EVERY attempt.
import path from 'node:path';import {mkdir,writeFile,copyFile,readFile,readdir,stat} from 'node:fs/promises';import {homedir} from 'node:os';import {spawnSync} from 'node:child_process';
import {candidateServices,compactSandboxDenials,safeCrashFields} from './diagnostics.ts';
import {describeProcessResult} from './process-result.ts';
export async function diagnoseSyntheticAppKit(office:string,job:string,policy:string){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('AppKit diagnosis requires real macOS arm64');
 const started=Date.now(),template=path.join(office,'appkit-template');
 const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:job,TMPDIR:job,LANG:'C'};
 const run=(bin:string,args:string[])=>spawnSync(bin,args,{cwd:job,env,encoding:'utf8',timeout:10000,killSignal:'SIGKILL',maxBuffer:1_000_000});
 const compiled=run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'appkit-probe.m'),'-framework','AppKit','-o',template]);
 if(compiled.status!==0)throw new Error(JSON.stringify(describeProcessResult(compiled)));
 const results:Array<Record<string,unknown>>=[];
 async function attempt(name:string,names:readonly string[],unsandboxed=false){
  const bundle=path.join(office,`Probe-${name}.app`),exe=path.join(bundle,'Contents/MacOS/maviso-appkit-probe');
  await mkdir(path.dirname(exe),{recursive:true});await copyFile(template,exe);
  const identifier=`com.maviso.runtime.appkit.${path.basename(path.dirname(office))}.${name}`;
  await writeFile(path.join(bundle,'Contents/Info.plist'),`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string><key>CFBundleExecutable</key><string>maviso-appkit-probe</string><key>CFBundlePackageType</key><string>APPL</string><key>NSPrincipalClass</key><string>NSApplication</string></dict></plist>`);
  const file=path.join(job,`appkit-${name}.sb`);
  await writeFile(file,policy+'\n'+(names.length?'(allow mach-lookup '+names.map(value=>`(global-name "${value}")`).join(' ')+')':'')+'\n');
  const result=run(unsandboxed?exe:'/usr/bin/sandbox-exec',unsandboxed?[]:['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',file,exe]);
  const passed=result.status===0&&result.stdout.includes('"appKitLoaded":true');
  const ownLog=run('/usr/bin/log',['show','--last','1m','--style','compact','--predicate',`processID == ${Number(result.pid)||0}`]);
  results.push({name,additionalExactMachNames:[...names],unsandboxed,passed,...describeProcessResult(result),processLog:describeProcessResult(ownLog)});
  return passed;
 }
 const baseline=await attempt('baseline',[]);let minimal:string[]|undefined;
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
 const positive=await attempt('positive',[],true);
 const denials=run('/usr/bin/log',['show','--last','2m','--style','compact','--predicate','eventMessage CONTAINS "Sandbox: maviso-appkit-probe"']);
 const crashes=[];await new Promise(resolve=>setTimeout(resolve,1500));
 const crashDir=path.join(homedir(),'Library/Logs/DiagnosticReports');
 for(const name of await readdir(crashDir).catch(()=>[])){
  if(!name.startsWith('maviso-appkit-probe-')||!name.endsWith('.ips'))continue;
  const file=path.join(crashDir,name);if((await stat(file)).mtimeMs<started)continue;
  try{const text=await readFile(file,'utf8');crashes.push(safeCrashFields(JSON.parse(text.slice(text.indexOf('\n')+1))));}catch(error){crashes.push({parseError:String((error as Error).message)});}
 }
 return {baselinePassed:baseline,positivePassed:positive,minimalCandidate:minimal??null,productionPolicyUnchanged:true,results,distinctDenials:compactSandboxDenials(denials.stdout),crashes};
}
