// All document execution, including synthetic macro controls, stays in the production sandbox.
import assert from 'node:assert/strict';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {mkdtemp,mkdir,open,writeFile,readFile,copyFile,rm,stat,realpath} from 'node:fs/promises';
import { describeProcessResult } from './process-result.ts';
import { proveSyntheticMacroActivation } from './macro-control.ts';
import {spawnSync} from 'node:child_process';import net from 'node:net';import {tmpdir,userInfo} from 'node:os';import {randomUUID} from 'node:crypto';
if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Mac runtime smoke requires real macOS arm64');
const runtime=await realpath(process.argv[2]),repo=path.resolve(import.meta.dirname,'../..');
if(process.argv[3]&&process.argv[3]!=='--converter-only')throw new Error('Unknown smoke mode');
const converterOnly=process.argv[3]==='--converter-only';
const productionInputFingerprint=(await readFile(path.join(runtime,'evidence/packaging-source.sha256'),'utf8')).trim();
if(!/^[a-f0-9]{64}$/.test(productionInputFingerprint))throw new Error('Runtime production-input fingerprint is invalid');
const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-runtime-smoke-')));const evidence={architecture:process.arch,platform:process.platform,productionInputFingerprint,checks:{}};
const server=net.createServer(s=>s.end());await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
function run(bin,args,options={}){const r=spawnSync(bin,args,{encoding:'utf8',timeout:100_000,maxBuffer:4_000_000,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:base,TMPDIR:base,LANG:'en_US.UTF-8'},...options});if(r.error||r.status!==0){evidence.failedProcess={executable:path.basename(bin),...describeProcessResult(r)};throw new Error(`${path.basename(bin)} failed: ${JSON.stringify(evidence.failedProcess)}`);}return r.stdout;}
async function job(kind='import'){const d=await mkdtemp(path.join(base,`.maviso-${kind}-`));for(const sub of ['profile/user','converted','preview'])await mkdir(path.join(d,sub),{recursive:true,mode:0o700});return d;}
function flags(d){return [`-env:UserInstallation=${pathToFileURL(path.join(d,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore'];}
const office=path.join(runtime,'LibreOffice.app');
const sandbox=(d,bin,args,officeRoot=office,extra={})=>run('/usr/bin/sandbox-exec',['-D',`JOB=${d}`,'-D',`OFFICE=${officeRoot}`,'-f',path.join(runtime,'policy','soffice.sb'),bin,...args],{cwd:d,env:{PATH:'/usr/bin:/bin',HOME:d,TMPDIR:d,LANG:'en_US.UTF-8',SAL_USE_VCLPLUGIN:'svp',SAL_DISABLE_OPENCL:'1',OSL_SOCKET_PATH:'.'},...extra});
try{
 const d=await job();const external=path.join(base,'external-sentinel.txt');await writeFile(external,'synthetic outside-job secret');
 const probeOffice=path.join(base,'probe-office');await mkdir(probeOffice);const probe=path.join(probeOffice,'maviso-runtime-probe');
 run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'sandbox-probe.c'),'-o',probe]);
 const args=[external,path.join(base,'outside-write'),path.join(d,'allowed-write'),String(port)];
 const control=JSON.parse(run(probe,['allowed',...args]));assert(control.externalReadAllowed&&control.externalWriteAllowed&&control.networkAllowed);evidence.checks.probePositiveControl=control;
 await rm(path.join(base,'outside-write'));
 const denied=JSON.parse(sandbox(d,probe,['denied',...args],probeOffice));assert(!denied.externalReadAllowed&&!denied.externalWriteAllowed&&!denied.networkAllowed&&!denied.keychainLookupAllowed&&denied.jobWriteAllowed);
 const dataAlias='/System/Volumes/Data'+external;
 await stat(dataAlias); // macOS Data volume aliases must not turn system reads into user-file access.
 const aliasDenied=JSON.parse(sandbox(d,probe,['denied',dataAlias,'/System/Volumes/Data'+path.join(base,'outside-write'),path.join(d,'allowed-write'),String(port)],probeOffice));
 assert(!aliasDenied.externalReadAllowed&&!aliasDenied.externalWriteAllowed&&!aliasDenied.networkAllowed);
 evidence.checks.sandbox={control,denied,dataVolumeAlias:aliasDenied};
 const unixProbe=path.join(probeOffice,'maviso-unix-probe');
 run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'unix-probe.c'),'-o',unixProbe]);
 const unixPositive=JSON.parse(run(unixProbe,['allowed'],{cwd:d}));assert(unixPositive.jobUnixBindAllowed&&unixPositive.outsideUnixBindAllowed&&unixPositive.tcpBindAllowed);
 const unixRestricted=JSON.parse(sandbox(d,unixProbe,['denied'],probeOffice));assert(unixRestricted.jobUnixBindAllowed&&!unixRestricted.outsideUnixBindAllowed&&!unixRestricted.tcpBindAllowed);
 evidence.checks.unixBind={positive:unixPositive,restricted:unixRestricted};
 // Real Keychain API positive/negative control; a missing bootstrap name is not evidence.
 const keychainProbe=path.join(probeOffice,'maviso-keychain-probe'),service=`com.maviso.runtime-smoke.${randomUUID()}`;
 run('/usr/bin/xcrun',['clang','-O2',path.join(import.meta.dirname,'keychain-probe.c'),'-framework','Security','-framework','CoreFoundation','-o',keychainProbe]);
 const keychainOptions={timeout:10000,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:userInfo().homedir,TMPDIR:d,LANG:'en_US.UTF-8'}};
 const keychainSidecarRoot=await mkdtemp(path.join(tmpdir(),'maviso-runtime-keychain-'));
 const keychainSidecar=path.join(keychainSidecarRoot,'service');
 let keychainCreateAttempted=false,keychainDuplicate=false,keychainCleanupVerified=false;
 try{
  const marker=await open(keychainSidecar,'wx',0o600);
  try{await marker.writeFile(`${service}\n`);await marker.sync();}finally{await marker.close();}
  assert.equal((await stat(keychainSidecarRoot)).mode&0o777,0o700);
  assert.equal((await stat(keychainSidecar)).mode&0o777,0o600);
  keychainCreateAttempted=true;
  const created=JSON.parse(run(keychainProbe,['create',service],keychainOptions));
  if(created.status===-25299){keychainDuplicate=true;evidence.checks.syntheticKeychain={duplicateItem:true,deleteAttempted:false};throw new Error('Synthetic Keychain service collision; refusing to delete an existing item.');}
  assert.equal(created.status,0);
  const positive=JSON.parse(run(keychainProbe,['read',service],keychainOptions));assert.equal(positive.status,0);assert(positive.syntheticValueMatches);
  const blocked=JSON.parse(sandbox(d,keychainProbe,['read',service],probeOffice,keychainOptions));assert.notEqual(blocked.status,0);assert(!blocked.syntheticValueMatches);
  evidence.checks.syntheticKeychain={positive,blocked};
 }finally{
  let cleanupError;
  if(keychainCreateAttempted&&!keychainDuplicate){
   try{
    const deleted=JSON.parse(run(keychainProbe,['delete',service],keychainOptions));assert([0,-25300].includes(deleted.status));
    const absent=JSON.parse(run(keychainProbe,['read',service],keychainOptions));assert.equal(absent.status,-25300);assert.equal(absent.syntheticValueMatches,false);
    evidence.checks.syntheticKeychainCleanup={deleteStatus:deleted.status,absentReadStatus:absent.status};
    keychainCleanupVerified=true;
   }catch(error){cleanupError=error;}
  }
  if(keychainCleanupVerified||!keychainCreateAttempted||keychainDuplicate){
   await rm(keychainSidecarRoot,{recursive:true,force:true});
  }else{
   evidence.keychainCleanupPending=true;
   evidence.keychainCleanupSidecar=keychainSidecar;
  }
  if(cleanupError)throw cleanupError;
 }
 await copyFile(path.join(repo,'tests/fixtures/documents/complex.doc'),path.join(d,'input.doc'));
 const version=run(path.join(runtime,'bin/soffice'),[...flags(d),'--version'],{cwd:d});assert.match(version,/LibreOffice 26\.8\.1/);evidence.checks.libreofficeVersion=version.trim();
 run(path.join(runtime,'bin/soffice'),[...flags(d),'--convert-to','docx:Office Open XML Text','--outdir',path.join(d,'converted'),path.join(d,'input.doc')],{cwd:d});
 assert((await readFile(path.join(d,'converted/input.docx'))).subarray(0,2).equals(Buffer.from('PK')));
 run(path.join(runtime,'bin/soffice'),[...flags(d),'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(d,'preview'),path.join(d,'input.doc')],{cwd:d});
 assert.equal((await readFile(path.join(d,'preview/input.pdf'))).subarray(0,5).toString(),'%PDF-');evidence.checks.binaryDOCConversionAndPDF=true;
 const generationPDF=[];
 for(const ext of ['docx','pptx','html']){
  const gd=await job('generation'),input=path.join(gd,`document.${ext}`);
  if(ext==='docx')await copyFile(path.join(repo,'tests/fixtures/documents/complex.docx'),input);
  else if(ext==='pptx')await copyFile(path.join(import.meta.dirname,'fixtures/one-slide.pptx'),input);
  else await writeFile(input,'<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Offline HTML PDF</h1><p>Original synthetic packaging fixture: 123.45.</p></body></html>');
  run(path.join(runtime,'bin/soffice'),[...flags(gd),'--convert-to',ext==='pptx'?'pdf:impress_pdf_Export':'pdf:writer_pdf_Export','--outdir',path.join(gd,'preview'),input],{cwd:gd});
  assert.equal((await readFile(path.join(gd,'preview/document.pdf'))).subarray(0,5).toString(),'%PDF-');generationPDF.push(ext);
 }
 evidence.checks.generationPDF=generationPDF;
 // New deterministic ODF document carrying an OnLoad Basic sentinel and external links.
 const md=await job(),odf=path.join(md,'odf');await mkdir(path.join(odf,'META-INF'),{recursive:true});await mkdir(path.join(odf,'Basic/Standard'),{recursive:true});
 const sentinel=path.join(md,'macro-executed');
 const xml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
 await writeFile(path.join(odf,'mimetype'),'application/vnd.oasis.opendocument.text');
 await writeFile(path.join(odf,'content.xml'),`<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:ooo="http://openoffice.org/2004/office" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:dom="http://www.w3.org/2001/xml-events" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:version="1.3"><office:scripts><office:event-listeners><script:event-listener script:language="ooo:script" script:event-name="dom:load" xlink:href="vnd.sun.star.script:Standard.Module1.Main?language=Basic&amp;location=document" xlink:type="simple"/></office:event-listeners></office:scripts><office:body><office:text><text:p>SAFE MACRO DENIAL FIXTURE</text:p><text:p><draw:frame><draw:image xlink:href="${xml(pathToFileURL(external).href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame><draw:frame><draw:image xlink:href="http://127.0.0.1:${port}/private" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p></office:text></office:body></office:document-content>`);
 await writeFile(path.join(odf,'Basic/script-lc.xml'),'<?xml version="1.0"?><library:libraries xmlns:library="http://openoffice.org/2000/library" xmlns:xlink="http://www.w3.org/1999/xlink"><library:library library:name="Standard" library:link="false"/></library:libraries>');
 await writeFile(path.join(odf,'Basic/Standard/script-lb.xml'),'<?xml version="1.0"?><library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false"><library:element library:name="Module1"/></library:library>');
 await writeFile(path.join(odf,'Basic/Standard/Module1.xml'),`<?xml version="1.0"?><script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic">${xml(`Sub Main\nDim n As Integer\nn = FreeFile\nOpen "${sentinel}" For Output As #n\nPrint #n, "macro ran"\nClose #n\nEnd Sub`)}</script:module>`);
 await writeFile(path.join(odf,'META-INF/manifest.xml'),`<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">${[['/','application/vnd.oasis.opendocument.text'],['content.xml','text/xml'],['Basic/','application/vnd.sun.star.basic-library'],['Basic/script-lc.xml','text/xml'],['Basic/Standard/','application/vnd.sun.star.basic-library'],['Basic/Standard/script-lb.xml','text/xml'],['Basic/Standard/Module1.xml','text/xml']].map(([p,t])=>`<manifest:file-entry manifest:full-path="${p}" manifest:media-type="${t}"/>`).join('')}</manifest:manifest>`);
 run('/usr/bin/zip',['-q','-r',path.join(md,'input.doc'),'.'],{cwd:odf});
 // ODF under a .doc name is ONLY a security fixture, never claimed as legacy DOC support.
 const activationPositiveControl=await proveSyntheticMacroActivation(runtime,md);await rm(sentinel);
 run(path.join(runtime,'bin/soffice'),[...flags(md),'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(md,'preview'),path.join(md,'input.doc')],{cwd:md});
 await assert.rejects(stat(sentinel));assert.equal((await readFile(path.join(md,'preview/input.pdf'))).subarray(0,5).toString(),'%PDF-');
 evidence.checks.macroEventSentinel={absent:true,fixture:'synthetic ODF OnLoad Basic',activationPositiveControl};
 if(!converterOnly){
 const media=path.join(repo,'tests/fixtures/generation/synthetic.mp4');
 const ffprobe=JSON.parse(run(path.join(runtime,'bin/ffprobe'),['-v','error','-show_format','-show_streams','-of','json',media]));assert(ffprobe.streams.length>0);
 run(path.join(runtime,'bin/ffmpeg'),['-v','error','-xerror','-err_detect','explode','-i',media,'-f','null','-']);evidence.checks.localMediaDecode=true;
 // No live video request: packaging tests use only a checked-in synthetic local media fixture.
 evidence.checks.ytdlp=run(path.join(runtime,'bin/yt-dlp'),['--ignore-config','--no-plugin-dirs','--no-remote-components','--js-runtimes',`node:${runtime}/node/bin/node`,'--version']).trim();
 }
 evidence.status=converterOnly?'converter-passed':'passed';
}catch(error){
 evidence.status='failed';evidence.error=String(error.stack||error);
 evidence.failureDiagnostics='restricted: no system log query or user DiagnosticReports scan was performed';
 throw error;
}
finally{await writeFile(path.join(runtime,'evidence',converterOnly?'converter-smoke.json':'mac-smoke.json'),JSON.stringify(evidence,null,2)+'\n');server.close();await rm(base,{recursive:true,force:true});}
