// Local, read-only attestation for one exact app archive. This does not publish.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {lstat,mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=path.resolve(import.meta.dirname,'..'),EVIDENCE_HOME=path.resolve(ROOT,'../..','.maviso-acceptance-evidence'),SHA=/^[a-f0-9]{64}$/,COMMIT=/^[a-f0-9]{40}$/,CRITERIA=Array.from({length:26},(_,i)=>`A${String(i+1).padStart(2,'0')}`),CANDIDATE_ARCHIVE=/^dist\/(?:Maviso-macos26-arm64\.zip|(?:candidate|staged|delivery-stage|provisional-notice-repack)-[A-Za-z0-9-]+\/(?:app-build\/)?Maviso(?:-[A-Za-z0-9._-]+)?\.zip)$/;
const fail=(condition,message)=>assert(condition,message);
export function sourceApplicationBuild(script){
 const builds=[...script.matchAll(/^APP_BUILD=([1-9][0-9]*)$/gm)].map(([,value])=>value);
 fail(builds.length===1,'Expected one positive APP_BUILD in scripts/native-build.sh');
 return builds[0];
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const crc32=bytes=>{let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return(crc^0xffffffff)>>>0;};
function validPng(bytes){
 if(bytes.length<45||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return false;
 let offset=8,header=false,ended=false,width=0,height=0;const imageData=[];
 try{
  while(offset+12<=bytes.length){const length=bytes.readUInt32BE(offset),end=offset+12+length;if(end>bytes.length)return false;const type=bytes.toString('ascii',offset+4,offset+8),chunk=bytes.subarray(offset+4,offset+8+length);if(bytes.readUInt32BE(offset+8+length)!==crc32(chunk))return false;
   if(!header){if(type!=='IHDR'||length!==13)return false;width=bytes.readUInt32BE(offset+8);height=bytes.readUInt32BE(offset+12);if(!width||!height||width*height>100_000_000)return false;header=true;}
   if(type==='IDAT')imageData.push(bytes.subarray(offset+8,offset+8+length));
   if(type==='IEND'){if(length!==0||end!==bytes.length)return false;ended=true;break;}
   offset=end;
  }
  return header&&ended&&imageData.length>0&&inflateSync(Buffer.concat(imageData),{maxOutputLength:200_000_000}).length>0;
 }catch{return false;}
}
const safeRelative=value=>typeof value==='string'&&value.length>0&&!path.isAbsolute(value)&&!value.split(/[\\/]/).some(part=>!part||part==='.'||part==='..');
async function plainPath(base,relative){fail(safeRelative(relative),'Evidence path must be relative and traversal-free');const root=await realpath(base);let current=root;for(const part of relative.split('/')){current=path.join(current,part);const info=await lstat(current);fail(!info.isSymbolicLink(),'Symlinked evidence rejected');if(current!==path.join(root,relative))fail(info.isDirectory(),'Evidence path parent is not a directory');}const info=await lstat(current);fail(info.isFile(),'Evidence is not a regular file');const resolved=await realpath(current);fail(resolved.startsWith(root+path.sep),'Evidence escaped its allowed root');return resolved;}
async function plainFile(base,relative){const file=await plainPath(base,relative);return{path:file,bytes:await readFile(file)};}
async function hashFile(file){const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('hex');}
async function shaAt(base,relative,expected){const file=await plainFile(base,relative);fail(SHA.test(expected)&&digest(file.bytes)===expected,'Evidence SHA-256 mismatch');return file;}
function pointerValue(value,pointer){
 fail(typeof pointer==='string'&&(pointer===''||pointer.startsWith('/')),'Invalid JSON Pointer');
 let current=value;if(pointer==='')return current;
 for(const part of pointer.slice(1).split('/')){const key=part.replaceAll('~1','/').replaceAll('~0','~');fail(current!==null&&typeof current==='object'&&Object.hasOwn(current,key),'Assertion path missing');current=current[key];}
 return current;
}
function assertionsHold(value,assertions){
 fail(Array.isArray(assertions)&&assertions.length>=2,'Structured evidence needs multiple concrete assertions');
 fail(assertions.some(item=>!['/passed','/status'].includes(item.pointer)),'A generic pass flag is not evidence');
 for(const item of assertions)fail(JSON.stringify(pointerValue(value,item.pointer))===JSON.stringify(item.equals),'Evidence assertion did not match');
}
function candidateBound(actual,expected){return actual?.sourceCommit===expected?.sourceCommit&&(!expected?.sourceTree||actual?.sourceTree===expected.sourceTree)&&actual?.productionInputFingerprint===expected?.productionInputFingerprint&&(!expected?.archiveSha256||actual?.archiveSha256===expected.archiveSha256)&&(!expected?.mainExecutableSha256||actual?.mainExecutableSha256===expected.mainExecutableSha256)&&(actual?.version?.shortVersion??actual?.version)===expected?.version?.shortVersion&&String(actual?.version?.build??actual?.build)===String(expected?.version?.build);}
function requireProof(item,receipts,candidate,proofType,label,check=()=>true){
 const proof=item?.evidence?.map(id=>receipts.get(id)).find(receipt=>receipt?.kind==='json'&&receipt.parsed.proofType===proofType&&candidateBound(receipt.parsed.candidate,candidate)&&check(receipt.parsed));
 fail(proof,`${label} lacks candidate-bound ${proofType} evidence`);return proof.parsed;
}
export async function validateLocalEvidence(packet,evidenceRoot){
 fail(packet?.schemaVersion===1,'Unsupported local attestation schema');const evidence=packet.evidence??{};
 fail(Array.isArray(evidence.receipts)&&evidence.receipts.length>0,'No evidence receipts supplied');
 const receipts=new Map();
 for(const item of evidence.receipts){
  fail(/^[a-z0-9][a-z0-9._-]{0,80}$/.test(item.id)&&!receipts.has(item.id),'Duplicate or invalid receipt id');
  const file=await shaAt(evidenceRoot,item.path,item.sha256);fail(typeof item.claim==='string'&&item.claim.trim().length>=20,'Evidence needs a specific claim');
  if(item.kind==='json'){let parsed;try{parsed=JSON.parse(file.bytes.toString('utf8'));}catch{fail(false,'Invalid JSON receipt');}assertionsHold(parsed,item.assertions);if(parsed.proofType)fail(candidateBound(parsed.candidate,packet.candidate),'Structured proof does not bind the candidate commit/fingerprint/version');receipts.set(item.id,{...item,parsed});}
  else if(item.kind==='png'){fail(validPng(file.bytes),'Invalid screenshot PNG');receipts.set(item.id,item);}
  else if(item.kind==='file'){fail(file.bytes.length>0,'Empty evidence file');receipts.set(item.id,item);}
  else fail(false,'Unsupported evidence kind');
 }
 fail(Array.isArray(evidence.screenshots)&&evidence.screenshots.length>=5,'Five actual screenshots and review receipts are required');const distinctScreenshots=new Set(),screenshotIds=new Set();
 for(const shot of evidence.screenshots){
  const image=receipts.get(shot.imageReceiptId),receipt=receipts.get(shot.reviewReceiptId);
  fail(image?.kind==='png'&&receipt?.kind==='json'&&typeof shot.id==='string'&&!screenshotIds.has(shot.id),'Screenshot must bind both image and review receipt with a unique id');screenshotIds.add(shot.id);fail(!distinctScreenshots.has(image.sha256),'Release screenshots must be distinct images');distinctScreenshots.add(image.sha256);
  fail(receipt.parsed.screenshotSha256===image.sha256,'Review receipt does not bind the screenshot bytes');
  fail(receipt.parsed.review?.outcome==='accepted'&&typeof receipt.parsed.review?.summary==='string'&&receipt.parsed.review.summary.trim().length>=20,'Screenshot review is incomplete');
  fail(candidateBound(receipt.parsed.candidate,packet.candidate),'Screenshot review does not bind the candidate fingerprint/version');
 }
 const ids=new Set(CRITERIA);fail(Array.isArray(evidence.criteria)&&evidence.criteria.length===CRITERIA.length,'A01–A26 must be listed individually');
 for(const item of evidence.criteria){fail(ids.delete(item.id),'Missing, duplicate, or unexpected acceptance criterion');fail(['passed','failed','unverified'].includes(item.status),'Invalid criterion status');fail(item.status==='passed',`${item.id} is not verified`);fail(typeof item.summary==='string'&&item.summary.trim().length>=20,'Criterion needs a concrete status summary');fail(Array.isArray(item.evidence)&&item.evidence.length>0,'Criterion has no linked evidence');for(const id of item.evidence)fail(receipts.has(id),'Criterion references absent evidence');const proof=item.evidence.map(id=>receipts.get(id)).find(receipt=>receipt?.kind==='json'&&receipt.parsed.proofType==='criterion'&&receipt.parsed.criterionId===item.id&&receipt.parsed.result==='passed'&&candidateBound(receipt.parsed.candidate,packet.candidate));fail(proof,'Criterion does not have its own candidate-bound result receipt');fail(item.evidence.some(id=>{const receipt=receipts.get(id);return['file','png'].includes(receipt?.kind)&&receipt.sha256===proof.parsed.sourceEvidenceSha256;}),'Criterion result is not bound to its source evidence digest');}
 fail(ids.size===0,'Acceptance criteria incomplete');
 const evidenceRefs=items=>Array.isArray(items)&&items.length>0&&items.every(id=>receipts.has(id));
 const passed=(item,label)=>{fail(item?.status==='passed',`${label} is not verified`);fail(typeof item.summary==='string'&&item.summary.trim().length>=20,`${label} lacks a specific summary`);fail(evidenceRefs(item.evidence),`${label} lacks digest-bound evidence`);};
 passed(evidence.regression,'Regression');const regression=requireProof(evidence.regression,receipts,packet.candidate,'regression','Regression',proof=>proof.sourceCommit===packet.candidate.sourceCommit&&proof.exitCode===0&&Number.isSafeInteger(proof.testsDiscovered)&&proof.testsDiscovered>0&&Number.isSafeInteger(proof.failures)&&proof.failures===0&&SHA.test(proof.commandSha256)&&SHA.test(proof.stdoutSha256)&&typeof proof.runId==='string'&&proof.runId.length>0);fail(regression.sourceCommit===packet.candidate.sourceCommit,'Regression proof source commit mismatch');
 passed(evidence.update?.successfulUpgrade,'Successful client update');requireProof(evidence.update.successfulUpgrade,receipts,packet.candidate,'successful-upgrade','Successful client update',proof=>typeof proof.fromVersion==='string'&&proof.fromVersion!==packet.candidate.version.shortVersion&&proof.toVersion===packet.candidate.version.shortVersion&&SHA.test(proof.previousBundleSha256)&&SHA.test(proof.installedBundleSha256)&&proof.previousBundleSha256!==proof.installedBundleSha256&&proof.exitCode===0);
 passed(evidence.update?.dataPreserved,'Update data preservation');requireProof(evidence.update.dataPreserved,receipts,packet.candidate,'data-preserved','Update data preservation',proof=>SHA.test(proof.beforeDataSha256)&&proof.beforeDataSha256===proof.afterDataSha256&&proof.fromVersion!==proof.toVersion);
 passed(evidence.update?.failedUpdate,'Failed-update recovery');requireProof(evidence.update.failedUpdate,receipts,packet.candidate,'failed-update','Failed-update recovery',proof=>SHA.test(proof.attemptedPackageSha256)&&proof.result==='rejected'&&SHA.test(proof.installedBeforeSha256)&&proof.installedBeforeSha256===proof.installedAfterSha256);
 passed(evidence.update?.rollback,'Update rollback');requireProof(evidence.update.rollback,receipts,packet.candidate,'rollback','Update rollback',proof=>typeof proof.fromVersion==='string'&&typeof proof.restoredVersion==='string'&&proof.fromVersion!==proof.restoredVersion&&SHA.test(proof.previousBundleSha256)&&proof.previousBundleSha256===proof.restoredBundleSha256&&proof.exitCode===0);
 fail(evidence.licenseSource?.status==='passed'&&evidence.licenseSource.conclusion==='verified-source-and-license','Source/license conclusion is not verified');fail(evidenceRefs(evidence.licenseSource.evidence),'Source/license evidence missing');requireProof(evidence.licenseSource,receipts,packet.candidate,'license-source','Source/license conclusion',proof=>proof.conclusion==='verified-source-and-license'&&SHA.test(proof.sourceManifestSha256)&&SHA.test(proof.noticesSha256)&&Number.isSafeInteger(proof.reviewedComponentCount)&&proof.reviewedComponentCount>0);
 return{receiptCount:receipts.size,screenshotCount:evidence.screenshots.length,criterionCount:26};
}
function command(program,args){const result=spawnSync(program,args,{cwd:ROOT,encoding:'utf8',timeout:120_000,stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:'/tmp',TMPDIR:'/tmp',LANG:'C.UTF-8'}});fail(!result.error&&result.status===0,'Required local verification command failed');return result.stdout.trim();}
async function zipInfo(archive){
 const source=`import json,posixpath,stat,sys,zipfile,plistlib
p=sys.argv[1]
def inside(name): return name=='Maviso.app' or name.startswith('Maviso.app/')
def valid_name(name):
 if '\\\\' in name or name.startswith('/') or any(part in ('','.','..') for part in name.rstrip('/').split('/')): return False
 top=name.split('/',1)[0]
 return top in ('Maviso.app','__MACOSX')
with zipfile.ZipFile(p) as z:
 entries=z.infolist()
 if not entries or len(entries)>60000: raise SystemExit('entry-count')
 names=set();normal=set();apple=[];links={};total=0;info=None
 for item in entries:
  name=item.filename;mode=item.external_attr>>16;kind=stat.S_IFMT(mode)
  if name in names or not valid_name(name): raise SystemExit('unsafe-path-or-duplicate')
  if kind not in (0,stat.S_IFDIR,stat.S_IFREG,stat.S_IFLNK): raise SystemExit('unsupported-entry-type')
  if total+item.file_size>4000000000 or item.file_size>1000000000 or (item.compress_size==0 and item.file_size>0) or (item.compress_size and item.file_size/item.compress_size>1000) or item.flag_bits&1: raise SystemExit('unsafe-size-or-encryption')
  names.add(name);total+=item.file_size
  if name.startswith('__MACOSX/'):
   if kind==stat.S_IFLNK: raise SystemExit('appledouble-symlink')
   apple.append(item);continue
  normal.add(name)
  if kind==stat.S_IFLNK:
   try: target=z.read(item).decode('utf-8')
   except Exception: raise SystemExit('invalid-symlink-target')
   resolved=posixpath.normpath(posixpath.join(posixpath.dirname(name),target))
   if not target or '\\\\' in target or '\\x00' in target or posixpath.isabs(target) or not inside(resolved): raise SystemExit('unsafe-symlink-target')
   links[name]=resolved
  if name=='Maviso.app/Contents/Info.plist': info=plistlib.loads(z.read(item))
 for item in apple:
  name=item.filename[len('__MACOSX/'):]
  if not name and item.is_dir(): continue
  if not inside(name): raise SystemExit('appledouble-outside-app')
  if item.is_dir(): counterpart=name
  else:
   parent,leaf=posixpath.split(name)
   if not leaf.startswith('._') or len(leaf)<=2: raise SystemExit('invalid-appledouble-name')
   counterpart=posixpath.join(parent,leaf[2:])
  if counterpart not in normal and counterpart.rstrip('/')+'/' not in normal: raise SystemExit('unpaired-appledouble-entry')
 for name in normal:
  parts=name.rstrip('/').split('/')
  for i in range(1,len(parts)):
   if '/'.join(parts[:i]) in links: raise SystemExit('symlink-parent')
 def resolve_inside(name,seen=()):
  normalized=posixpath.normpath(name)
  if not inside(normalized): raise SystemExit('symlink-escape')
  parts=normalized.split('/');current=parts[0]
  for index,part in enumerate(parts[1:],1):
   current=current+'/'+part
   if current in links:
    if current in seen: raise SystemExit('symlink-cycle')
    rest='/'.join(parts[index+1:]);nextname=links[current]+('/'+rest if rest else '')
    return resolve_inside(nextname,seen+(current,))
  if current not in normal and current+'/' not in normal and not any(x.startswith(current.rstrip('/')+'/') for x in normal): raise SystemExit('dangling-symlink')
 for link,target in links.items():
  parent=posixpath.dirname(link)
  if any('/'.join(parent.split('/')[:i]) in links for i in range(1,len(parent.split('/')))): raise SystemExit('symlink-parent')
  resolve_inside(target,(link,))
 if info is None or z.testzip() is not None: raise SystemExit('invalid-archive')
 print(json.dumps({'bundleIdentifier':info.get('CFBundleIdentifier'),'executable':info.get('CFBundleExecutable'),'version':info.get('CFBundleShortVersionString'),'build':info.get('CFBundleVersion'),'proofOnly':info.get('MavisoProofOnly'),'entries':len(entries),'internalSymlinks':len(links),'appleDoubleEntries':len(apple)},separators=(',',':')))`;
 const result=spawnSync('/usr/bin/python3',['-c',source,archive],{cwd:ROOT,encoding:'utf8',timeout:180_000,stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin',HOME:'/tmp',TMPDIR:'/tmp',LANG:'C.UTF-8'}});fail(!result.error&&result.status===0,'Archive safety inspection failed');return JSON.parse(result.stdout.trim());
}
export async function inspectCandidateArchive(archiveRel){
 fail(typeof archiveRel==='string'&&CANDIDATE_ARCHIVE.test(archiveRel),'Candidate must be a named archive under an allowed dist staging directory');
 const archivePath=await plainPath(ROOT,archiveRel),actualSha=await hashFile(archivePath),sidecar=(await plainFile(ROOT,archiveRel+'.sha256')).bytes.toString('utf8').trim(),name=path.posix.basename(archiveRel);
 fail(sidecar===`${actualSha}  ${archiveRel}`||sidecar===`${actualSha}  ${name}`,'Candidate SHA sidecar mismatch');
 const info=await zipInfo(archivePath),temp=await mkdtemp('/tmp/maviso-local-attest-');
 try{command('/usr/bin/ditto',['-x','-k',archivePath,temp]);const app=path.join(temp,'Maviso.app');command('/usr/bin/codesign',['--verify','--deep','--strict',app]);return{archiveSha256:actualSha,bundleIdentifier:info.bundleIdentifier,executable:info.executable,version:info.version,build:String(info.build),proofOnly:info.proofOnly,entries:info.entries,internalSymlinks:info.internalSymlinks,appleDoubleEntries:info.appleDoubleEntries,strictSignature:true,app,temp};}
 catch(error){await rm(temp,{recursive:true,force:true});throw error;}
}
async function verifyCandidate(candidate){
 fail(process.platform==='darwin','Candidate verification requires macOS');
 const head=command('/usr/bin/git',['rev-parse','HEAD']),tree=command('/usr/bin/git',['rev-parse','HEAD^{tree}']),dirty=command('/usr/bin/git',['status','--porcelain']);
 fail(COMMIT.test(candidate.sourceCommit)&&candidate.sourceCommit===head&&COMMIT.test(candidate.sourceTree)&&candidate.sourceTree===tree&&!dirty,'Candidate must bind the exact clean source commit and tree');
 const pkg=JSON.parse(await readFile(path.join(ROOT,'package.json'),'utf8'));
 const sourceBuild=sourceApplicationBuild(await readFile(path.join(ROOT,'scripts/native-build.sh'),'utf8'));
 fail(candidate.version?.shortVersion===pkg.version&&String(candidate.version?.build)===sourceBuild,'Candidate version/build does not match source');
 const productionInputFingerprint=command(process.execPath,[path.join(ROOT,'scripts/runtime-fingerprint.mjs')]);fail(SHA.test(productionInputFingerprint)&&candidate.productionInputFingerprint===productionInputFingerprint,'Production input fingerprint mismatch');
 const sourceManifestPath='release/runtime-sources.json',manifestFile=await readFile(path.join(ROOT,sourceManifestPath));fail(candidate.runtimeSourcesManifestSha256===digest(manifestFile),'Runtime source manifest digest mismatch');
 const sourceManifest=JSON.parse(manifestFile.toString('utf8'));fail(sourceManifest.schemaVersion===1&&Array.isArray(sourceManifest.artifacts)&&sourceManifest.artifacts.length>0&&sourceManifest.artifacts.every(x=>SHA.test(x.sha256)&&Number.isSafeInteger(x.bytes)&&x.bytes>0&&new URL(x.url).protocol==='https:'),'Runtime source manifest invalid');command('/bin/bash',['scripts/release-runtime-sources.sh','--check']);
 fail(CANDIDATE_ARCHIVE.test(candidate.archivePath)&&SHA.test(candidate.archiveSha256),'Unexpected candidate archive identity');const inspected=await inspectCandidateArchive(candidate.archivePath);fail(inspected.archiveSha256===candidate.archiveSha256,'Candidate archive digest mismatch');fail(inspected.version===pkg.version&&inspected.build===String(candidate.version.build)&&inspected.proofOnly!==true,'Archive version/build mismatch or proof build');
 const temp=inspected.temp;
 try{
  const app=inspected.app;
  const runtime=path.join(app,'Contents/Resources/Runtime'),embedded=(await readFile(path.join(runtime,'evidence/packaging-source.sha256'),'utf8')).trim();fail(embedded===productionInputFingerprint,'Archive embeds a stale production runtime');
  for(const [source,packed] of [['runtime/soffice.mjs','bin/soffice.mjs'],['runtime/soffice.sb','policy/soffice.sb']])fail(digest(await readFile(path.join(ROOT,source)))===digest(await readFile(path.join(runtime,packed))),'Archive renderer runtime differs from its production source');
  return{head,tree,productionInputFingerprint,archiveSha256:candidate.archiveSha256,version:inspected.version,build:inspected.build,app,runtime,temp};
 }catch(error){await rm(temp,{recursive:true,force:true});throw error;}
}
async function verifyLiveGeneration(record,evidenceRoot,candidate){
 fail(record&&typeof record.runDirectory==='string'&&safeRelative(record.runDirectory),'Live generation run directory missing');const runDir=(await plainFile(evidenceRoot,`${record.runDirectory}/PROFILE.json`)).path.replace(/\/PROFILE\.json$/,'');
 fail(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+\.[0-9]{3}Z-[a-f0-9]{8}$/.test(path.basename(runDir)),'Live run identity is not a real durable runner directory');
 const runner=await shaAt(evidenceRoot,record.runnerPath,record.runnerSha256),profileFile=await shaAt(evidenceRoot,`${record.runDirectory}/PROFILE.json`,record.profileSha256),ledgerFile=await shaAt(evidenceRoot,`${record.runDirectory}/ledger.jsonl`,record.ledgerSha256),planFile=await shaAt(evidenceRoot,`${record.runDirectory}/validated-plan.json`,record.planSha256),summaryFile=await shaAt(evidenceRoot,`${record.runDirectory}/SUMMARY.json`,record.summarySha256);
 const profile=JSON.parse(profileFile.bytes.toString('utf8')),lines=ledgerFile.bytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line)),summary=JSON.parse(summaryFile.bytes.toString('utf8')),plan=JSON.parse(planFile.bytes.toString('utf8'));
 fail(profile.mode==='live-plan-render-once'&&profile.origin==='https://api.deepseek.com'&&profile.model==='deepseek-flash'&&profile.endpoint==='/chat/completions'&&profile.maxDispatches===1&&profile.maxOutputTokens===512&&profile.userRequestCap===100&&profile.operatorCostCeilingUSD==='0.31','Live profile is not the approved one-shot route/budget');
 const expectedTools={generationRenderer:'packages/generation/src/renderers.ts',generationPipeline:'packages/generation/src/index.ts',planValidation:'packages/generation/src/planning.ts',contentMaterializer:'packages/generation/src/content.ts',modelAdapter:'packages/models/src/index.ts',workerErrorMapping:'workers/tasks/src/jobs.ts',runtimeSofficeSource:'runtime/soffice.mjs',runtimeSandboxSource:'runtime/soffice.sb',syntheticInputFixture:'tests/fixtures/generation/sample.ts'};
 for(const [key,relative]of Object.entries(expectedTools))fail(profile.sourceToolSha256?.[key]===digest(await readFile(path.join(ROOT,relative))),`Live source digest mismatch: ${key}`);
 const packagedTools={runtimeSofficePackaged:path.join(candidate.runtime,'bin/soffice.mjs'),runtimeSandboxPackaged:path.join(candidate.runtime,'policy/soffice.sb'),sofficePath:path.join(candidate.runtime,'bin/soffice'),ffmpegPath:path.join(candidate.runtime,'bin/ffmpeg'),ffprobePath:path.join(candidate.runtime,'bin/ffprobe'),pdfRendererPath:path.join(candidate.app,'Contents/Resources/Helpers/MavisoRenderPDF')};
 fail(profile.sourceToolSha256?.runner===digest(runner.bytes),'Live runner source digest mismatch');for(const [key,file]of Object.entries(packagedTools))fail(profile.sourceToolSha256?.[key]===digest(await readFile(file)),`Live packaged tool digest mismatch: ${key}`);
 const one=event=>lines.filter(x=>x.event===event);fail(one('run-start').length===1&&one('attempt').length===1&&one('result').length===1&&one('plan-result').length===1&&one('run-summary').length===1&&!one('run-aborted').length,'Live ledger event sequence incomplete or ambiguous');
 const start=one('run-start')[0],attempt=one('attempt')[0],result=one('result')[0],planResult=one('plan-result')[0],recorded=one('run-summary')[0];
 fail(start.profileSha256===record.profileSha256&&attempt.ordinal===1&&attempt.method==='POST'&&attempt.path==='/chat/completions'&&attempt.origin===profile.origin&&attempt.maxOutputTokens===512&&attempt.requestBytes<=16384&&result.httpStatus===200&&result.redirected===false,'Live dispatch does not match recorded profile');
 fail(planResult.passed===true&&planResult.planSha256===digest(planFile.bytes)&&planResult.dispatches===1&&planResult.requiredBlocksRetained===true,'Validated production plan evidence mismatch');
 const used=new Set(plan.pages.flatMap(page=>page.blockIds??[]));for(const id of ['block-p','block-t','block-image'])fail(used.has(id),`Plan did not preserve required content reference: ${id}`);
 fail(recorded.passed===true&&recorded.dispatches===1&&recorded.maximumRequests===1&&recorded.cumulativeCountedRequests<=recorded.requestCap&&recorded.requestCap===100&&recorded.retryRefusals===0&&recorded.profileSha256===record.profileSha256,'Live run summary did not pass its cumulative request ledger');
 const expectedFormats=['pptx','docx','pdf','html','md'];const formatEvents=one('format-result');fail(formatEvents.length===5&&formatEvents.every(x=>x.passed===true)&&expectedFormats.every(name=>formatEvents.some(x=>x.format===name)),'Production renderer did not complete every required format');
 const workspace=path.join(runDir,'workspace');for(const output of formatEvents.flatMap(x=>x.outputs??[])){fail(safeRelative(output.relativePath)&&SHA.test(output.sha256),'Rendered artifact manifest invalid');await shaAt(workspace,output.relativePath,output.sha256);}
 const mustBeTrue=['pptxEditableTable','pptxExactAmount','pptxCitation','pptxImage','pptxPdfTextCjk','docxEastAsianFont','docxEditableTable','docxExactAmount','docxCitation','docxImage','docxPdfTextCjk','docxPdfExactAmount','htmlExactAmount','htmlImage','htmlCitation','markdownExactAmount','markdownTable','pdfSignature','styleGuideMatchesPlan','styleGuideEastAsianFont'];
 fail(recorded.contentChecks&&mustBeTrue.every(key=>recorded.contentChecks[key]===true)&&recorded.artifactChecks?.effectiveFont==='Heiti SC'&&recorded.artifactChecks?.pptxEastAsianFont===true,'Rendered content/font evidence is incomplete');
 return{runDirectory:path.basename(runDir),profileSha256:record.profileSha256,ledgerSha256:record.ledgerSha256,planSha256:record.planSha256,summarySha256:record.summarySha256,dispatches:1,formats:expectedFormats};
}
async function verifySavedPlanReplay(record,evidenceRoot,liveRecord,candidate){
 fail(record&&typeof record.runDirectory==='string'&&safeRelative(record.runDirectory),'Zero-request saved-plan replay is required');
 const profileFile=await shaAt(evidenceRoot,`${record.runDirectory}/PROFILE.json`,record.profileSha256),ledgerFile=await shaAt(evidenceRoot,`${record.runDirectory}/ledger.jsonl`,record.ledgerSha256),planFile=await shaAt(evidenceRoot,`${record.runDirectory}/validated-plan.json`,record.planSha256),summaryFile=await shaAt(evidenceRoot,`${record.runDirectory}/SUMMARY.json`,record.summarySha256),runner=await shaAt(evidenceRoot,record.runnerPath,record.runnerSha256),profile=JSON.parse(profileFile.bytes.toString('utf8')),ledger=ledgerFile.bytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line)),summary=JSON.parse(summaryFile.bytes.toString('utf8'));
 fail(path.basename(record.runDirectory)!==path.basename(liveRecord.runDirectory),'Replay must use the real plan run recorded above');
 fail(profile.mode==='saved-live-plan-replay'&&profile.providerRequests===0&&profile.savedRun===path.basename(liveRecord.runDirectory)&&profile.savedPlanSha256===liveRecord.planSha256&&profile.savedPlanSha256===digest(planFile.bytes),'Replay does not bind the same saved provider plan');
 const liveProfile=JSON.parse((await plainFile(evidenceRoot,`${liveRecord.runDirectory}/PROFILE.json`)).bytes.toString('utf8'));
 fail(profile.inputSha256===liveProfile.inputSha256&&profile.imageSha256===liveProfile.imageSha256&&profile.sourceToolSha256?.runner===digest(runner.bytes),'Replay input or runner source does not match the recorded run');
 const expectedTools={generationRenderer:'packages/generation/src/renderers.ts',generationPipeline:'packages/generation/src/index.ts',planValidation:'packages/generation/src/planning.ts',contentMaterializer:'packages/generation/src/content.ts',modelAdapter:'packages/models/src/index.ts',workerErrorMapping:'workers/tasks/src/jobs.ts',runtimeSofficeSource:'runtime/soffice.mjs',runtimeSandboxSource:'runtime/soffice.sb',syntheticInputFixture:'tests/fixtures/generation/sample.ts'};
 for(const[key,relative]of Object.entries(expectedTools))fail(profile.sourceToolSha256?.[key]===digest(await readFile(path.join(ROOT,relative))),`Replay source digest mismatch: ${key}`);
 const packagedTools={runtimeSofficePackaged:path.join(candidate.runtime,'bin/soffice.mjs'),runtimeSandboxPackaged:path.join(candidate.runtime,'policy/soffice.sb'),sofficePath:path.join(candidate.runtime,'bin/soffice'),ffmpegPath:path.join(candidate.runtime,'bin/ffmpeg'),ffprobePath:path.join(candidate.runtime,'bin/ffprobe'),pdfRendererPath:path.join(candidate.app,'Contents/Resources/Helpers/MavisoRenderPDF')};
 for(const[key,file]of Object.entries(packagedTools))fail(profile.sourceToolSha256?.[key]===digest(await readFile(file)),`Replay packaged tool digest mismatch: ${key}`);
 const one=event=>ledger.filter(item=>item.event===event),formats=one('format-result'),expectedFormats=['pptx','docx','pdf','html','md'];
 fail(one('run-start').length===1&&one('plan-result').length===1&&one('run-summary').length===1&&one('attempt').length===0&&one('result').length===0&&one('run-aborted').length===0,'Saved-plan replay ledger is incomplete or shows a provider dispatch');
 fail(one('run-start')[0].mode==='saved-live-plan-replay'&&one('run-start')[0].providerRequests===0&&one('plan-result')[0].passed===true&&one('plan-result')[0].dispatches===0&&one('plan-result')[0].planSha256===liveRecord.planSha256&&formats.length===5&&formats.every(item=>item.passed===true),'Saved-plan replay did not complete with zero provider requests');
 for(const output of formats.flatMap(item=>item.outputs??[])){fail(safeRelative(output.relativePath)&&SHA.test(output.sha256),'Replay artifact manifest invalid');await shaAt(evidenceRoot,`${record.runDirectory}/workspace/${output.relativePath}`,output.sha256);}
 fail(summary.mode==='saved-live-plan-replay'&&summary.providerRequests===0&&summary.passed===true&&summary.savedRun===path.basename(liveRecord.runDirectory)&&summary.savedPlanSha256===liveRecord.planSha256&&summary.profileSha256===record.profileSha256,'Replay summary does not bind the original plan and profile');
 const required=['pptxEditableTable','pptxExactAmount','pptxCitation','pptxImage','pptxPdfTextCjk','docxEastAsianFont','docxEditableTable','docxExactAmount','docxCitation','docxImage','docxPdfTextCjk','docxPdfExactAmount','htmlExactAmount','htmlImage','htmlCitation','markdownExactAmount','markdownTable','pdfSignature','styleGuideMatchesPlan','styleGuideEastAsianFont'];
 fail(required.every(key=>summary.contentChecks?.[key]===true)&&summary.artifactChecks?.effectiveFont==='Heiti SC'&&summary.artifactChecks?.pptxEastAsianFont===true,'Saved-plan replay content/font evidence is incomplete');
 return{runDirectory:path.basename(record.runDirectory),sourceRun:path.basename(liveRecord.runDirectory),savedPlanSha256:liveRecord.planSha256,profileSha256:record.profileSha256,ledgerSha256:record.ledgerSha256,summarySha256:record.summarySha256,providerRequests:0,formats:expectedFormats};
}
export async function verifyLocalAttestation(packetPath){
 const evidenceBase=await realpath(EVIDENCE_HOME),packetReal=await realpath(packetPath);fail(packetReal.startsWith(evidenceBase+path.sep),'Attestation packet must be inside the private evidence root');
 const packet=JSON.parse(await readFile(packetReal,'utf8')),candidate=await verifyCandidate(packet.candidate);
 try{const evidence=await validateLocalEvidence(packet,evidenceBase),generation=await verifyLiveGeneration(packet.liveGeneration,evidenceBase,candidate),replay=await verifySavedPlanReplay(packet.liveGeneration.replayRun,evidenceBase,packet.liveGeneration,candidate);return{schemaVersion:1,sourceCommit:candidate.head,sourceTree:candidate.tree,productionInputFingerprint:candidate.productionInputFingerprint,version:candidate.version,build:candidate.build,archiveSha256:candidate.archiveSha256,liveGeneration:generation,finalToolchainReplay:replay,evidence};}
 finally{await rm(candidate.temp,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv[2]==='--inspect-archive'){
   fail(process.argv.length===4,'Usage: node scripts/local-release-attestation.mjs --inspect-archive <dist candidate ZIP>');const result=await inspectCandidateArchive(process.argv[3]);console.log(JSON.stringify({archivePreflight:true,strictSignature:result.strictSignature,sourceBound:false,releaseAccepted:false,archiveSha256:result.archiveSha256,bundleIdentifier:result.bundleIdentifier,executable:result.executable,version:result.version,build:result.build,proofOnly:result.proofOnly,entries:result.entries,internalSymlinks:result.internalSymlinks,appleDoubleEntries:result.appleDoubleEntries}));await rm(result.temp,{recursive:true,force:true});
  }else{fail(process.argv.length===3,'Usage: node scripts/local-release-attestation.mjs <private-evidence-packet.json>');console.log(JSON.stringify(await verifyLocalAttestation(path.resolve(process.argv[2]))));}
 }
 catch(error){console.error(`Local attestation failed closed: ${error?.message??'invalid evidence'}`);process.exitCode=1;}
}
