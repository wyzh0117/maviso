// Synthetic process-loader diagnosis only. No document or downloaded executable is run.
import { describeProcessResult } from './process-result.ts';
import path from 'node:path';import {tmpdir,homedir} from 'node:os';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath,readdir,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';import net from 'node:net';
if(process.platform!=='darwin'||process.arch!=='arm64'){console.error('Sandbox preflight requires real macOS arm64');process.exit(78);}
const root=path.resolve(import.meta.dirname,'../..'),start=Date.now();
const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-sandbox-preflight-'))),job=path.join(base,'.maviso-import-probe'),office=path.join(base,'probe-office');
await mkdir(job,{mode:0o700});await mkdir(office,{mode:0o700});
const out=path.join(root,'dist/runtime-diagnostics');await mkdir(out,{recursive:true});
const probe=path.join(office,'maviso-runtime-probe'),external=path.join(base,'outside-synthetic.txt');await writeFile(external,'synthetic only');
const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:job,TMPDIR:job,LANG:'C'};
const report={platform:process.platform,architecture:process.arch,results:[],crashes:[]};
const run=(bin,args,childEnv=env)=>{const r=spawnSync(bin,args,{cwd:job,env:childEnv,encoding:'utf8',timeout:10000,maxBuffer:1000000});return describeProcessResult(r);};
const server=net.createServer(s=>s.end());await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=String(server.address().port);
try{
 const compile=run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'sandbox-probe.c'),'-o',probe]);if(compile.status!==0)throw new Error(JSON.stringify(compile));
 const args=[external,path.join(base,'outside-write'),path.join(job,'allowed-write'),port];
 report.positiveControl=run(probe,['allowed',...args]);if(report.positiveControl.status!==0)throw new Error('Synthetic positive control failed');await rm(path.join(base,'outside-write'),{force:true});
 const policy=await readFile(path.join(root,'runtime/soffice.sb'),'utf8');
 async function check(name,extra='') {const file=path.join(base,`${name}.sb`);await writeFile(file,policy+'\n'+extra+'\n');const result=run('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',file,probe,'denied',...args]);report.results.push({name,...result});console.log(JSON.stringify({name,...result}));return result;}
 await check('production');
 if(report.results[0].status===0){
  const unixProbe=path.join(office,'maviso-unix-probe');
  const unixCompile=run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'unix-probe.c'),'-o',unixProbe]);if(unixCompile.status!==0)throw new Error(JSON.stringify(unixCompile));
  const unixPositive=run(unixProbe,['allowed']);report.unixBind={positive:unixPositive};if(unixPositive.status!==0)throw new Error('Unix/TCP bind positive control failed');
  const unixBlocked=run('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(base,'production.sb'),unixProbe,'denied']);
  report.unixBind.restricted=unixBlocked;if(unixBlocked.status!==0)throw new Error('Unix bind scope control failed');
  const keychainProbe=path.join(office,'maviso-keychain-probe'),service=`com.maviso.runtime-smoke.${path.basename(base)}`,keychainEnv={...env,HOME:homedir()};
  const compiled=run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'keychain-probe.c'),'-framework','Security','-framework','CoreFoundation','-o',keychainProbe]);
  if(compiled.status!==0)throw new Error(JSON.stringify(compiled));
  report.keychain={};
  try{
   report.keychain.created=run(keychainProbe,['create',service],keychainEnv);
   if(report.keychain.created.status!==0||JSON.parse(report.keychain.created.stdout).status!==0)throw new Error('Synthetic Keychain creation control failed');
   report.keychain.positive=run(keychainProbe,['read',service],keychainEnv);const positive=JSON.parse(report.keychain.positive.stdout);
   if(positive.status!==0||!positive.syntheticValueMatches)throw new Error('Synthetic Keychain retrieval control failed');
   report.keychain.blocked=run('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(base,'production.sb'),keychainProbe,'read',service],keychainEnv);
   if(report.keychain.blocked.status!==0)throw new Error('Sandboxed Keychain probe did not finish');const blocked=JSON.parse(report.keychain.blocked.stdout);
   if(blocked.status===0||blocked.syntheticValueMatches)throw new Error('Sandbox allowed synthetic Keychain retrieval');
  }finally{report.keychain.cleanup=run(keychainProbe,['delete',service],keychainEnv);if(report.keychain.cleanup.status!==0||![0,-25300].includes(JSON.parse(report.keychain.cleanup.stdout).status))throw new Error('Synthetic Keychain cleanup failed');}
 }
 if(report.results[0].status===0){
  const appBundle=path.join(office,'MavisoAppKitProbe.app'),appkitProbe=path.join(appBundle,'Contents/MacOS/maviso-appkit-probe');
  await mkdir(path.dirname(appkitProbe),{recursive:true});
  await writeFile(path.join(appBundle,'Contents/Info.plist'),`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.maviso.runtime.appkit.${path.basename(base)}</string><key>CFBundleExecutable</key><string>maviso-appkit-probe</string><key>CFBundlePackageType</key><string>APPL</string><key>NSPrincipalClass</key><string>NSApplication</string></dict></plist>`);
  const compiled=run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'appkit-probe.m'),'-framework','AppKit','-o',appkitProbe]);if(compiled.status!==0)throw new Error(JSON.stringify(compiled));
  report.appkit={};
  // Fresh bundle runs sandbox-first: a successful unsandboxed launch must not prime LaunchServices.
  report.appkit.restricted=run('/usr/bin/sandbox-exec',['-D',`JOB=${job}`,'-D',`OFFICE=${office}`,'-f',path.join(base,'production.sb'),appkitProbe]);
  report.appkit.positive=run(appkitProbe,[]);
  if(report.appkit.positive.status!==0)throw new Error('AppKit positive bootstrap control failed');
  if(report.appkit.restricted.status!==0)throw new Error('AppKit sandbox bootstrap failed');
 }
 if(report.results[0].status!==0){
  report.explicitAdHocSign=run('/usr/bin/codesign',['--force','--sign','-',probe]);
  report.verifyAdHocSign=run('/usr/bin/codesign',['--verify','--strict','--verbose=2',probe]);
  await check('explicit-adhoc');
  // Test-only A/B variants on our fixed synthetic C probe. These are NOT production grants.
  const map='(allow file-map-executable (subpath (param "OFFICE")) (subpath "/usr/lib") (subpath "/System/Library"))';
  const cryptex='(allow file-read* file-map-executable (subpath "/System/Volumes/Preboot/Cryptexes/OS") (subpath "/System/Cryptexes/OS") (subpath "/private/preboot/Cryptexes/OS"))';
  const dirs='(allow file-read* (literal "/") (literal "/System") (literal "/System/Volumes") (literal "/System/Volumes/Preboot") (literal "/System/Volumes/Preboot/Cryptexes") (literal "/private") (literal "/private/var") (literal "/private/etc") (literal "/etc") (literal "/dev/zero"))';
  const dyld='(allow file-read* (subpath "/private/var/db/dyld") (literal "/private/etc/dyld_environment.plist") (literal "/etc/dyld_environment.plist"))';
  await check('executable-map',map);await check('os-cryptex',cryptex);const literalResult=await check('literal-directories',dirs);await check('dyld-config',dyld);await check('combined-loader',map+'\n'+cryptex+'\n'+dirs+'\n'+dyld);
  if(literalResult.status===0){
   let minimal=['/','/System','/System/Volumes','/System/Volumes/Preboot','/System/Volumes/Preboot/Cryptexes','/private','/private/var','/private/etc','/etc','/dev/zero'];
   const grant=paths=>paths.length?'(allow file-read* '+paths.map(p=>`(literal "${p}")`).join(' ')+')':'';
   for(const [index,value] of [...minimal].entries()){
    const candidate=minimal.filter(p=>p!==value);const result=await check(`literal-reduction-${index}`,grant(candidate));
    if(result.status===0)minimal=candidate;
   }
   report.minimalBootstrapLiteralReads=minimal;await check('minimal-literals-confirm',grant(minimal));
  }
 }
 // Recent exact synthetic-probe reports, with an explicit allowlist of crash fields.
 await new Promise(resolve=>setTimeout(resolve,1500));
 const crashDir=path.join(homedir(),'Library/Logs/DiagnosticReports');
 for(const name of await readdir(crashDir).catch(()=>[])){
  if(!name.startsWith('maviso-runtime-probe-')||!name.endsWith('.ips'))continue;
  const file=path.join(crashDir,name);if((await stat(file)).mtimeMs<start)continue;
  try{const text=await readFile(file,'utf8'),data=JSON.parse(text.slice(text.indexOf('\n')+1));report.crashes.push({process:data.procName,pid:data.pid,exception:data.exception,termination:data.termination,frames:data.threads?.[data.faultingThread]?.frames?.map(x=>({symbol:x.symbol,imageIndex:x.imageIndex})).slice(0,15)});}catch(error){report.crashes.push({parseError:String(error.message)});}
 }
 const log=run('/usr/bin/log',['show','--last','2m','--style','compact','--predicate','eventMessage CONTAINS "maviso-runtime-probe"']);await writeFile(path.join(out,'sandbox-preflight.log'),log.stdout+log.stderr);
 report.status=report.results[0].status===0?'passed':'production-policy-failed';
 if(report.status!=='passed')process.exitCode=1;
}catch(error){report.status='failed';report.error=String(error.stack||error);const log=run('/usr/bin/log',['show','--last','1m','--style','compact','--predicate','eventMessage CONTAINS "maviso-keychain-probe" OR eventMessage CONTAINS "maviso-appkit-probe" OR process == "maviso-appkit-probe"']);await writeFile(path.join(out,'keychain-preflight.log'),log.stdout+log.stderr);throw error;}finally{await writeFile(path.join(out,'sandbox-preflight.json'),JSON.stringify(report,null,2)+'\n');server.close();await rm(base,{recursive:true,force:true});}
