import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {verifyReleaseEvidence,verifyModelLedgerEvidence,verifyGenerationRaceEvidence} from '../../scripts/release-verify.mjs';
import {generationRaceEvidence} from '../fixtures/release/generation-race.ts';
const sha='a'.repeat(40),digest='b'.repeat(64);
const formalCheckNames=['official catalog selected the explicitly requested model','formal real Keychain value can be read and updated','formal actual provider capability authentication','formal actual provider capability text','formal actual provider capability structuredOutput','formal actual provider capability image','formal authenticated text through actual Chat UI','formal search result explicitly adopted via UI','formal structured plan with actual image pixels produces real preview','formal generation returns to organizer, edits content and regenerates with real model','edited plan regenerates locally without another model request','four output formats complete real generation preview and UI export','formal configured task cancellation publishes no result','formal native HTML save and reopen retains synthetic content','formal provider error remains visible without losing draft','formal corrected model retries retained draft','owned temporary Keychain cleanup','owned worker exit confirmed'];
const nativeGateNames=['workspace','editor','ime','import','save-picker','model-cancel','real-browser','public-media','acceptance-gaps','document-review','shipped-lifecycle'];
type HTTPOutcome={count:number;maximum:number;method:string;path:string;phase:string;httpStatus:number|null;errorCategory:string|null;elapsedMs:number};
function formalTraffic(){
 const http=[{count:1,maximum:17,method:'GET',path:'/compatible-mode/v1/models'},{count:2,maximum:17,method:'GET',path:'/compatible-mode/v1/models'}];
 for(let count=3;count<=15;count++)http.push({count,maximum:17,method:'POST',path:'/compatible-mode/v1/chat/completions'});
 const httpOutcomes:HTTPOutcome[]=http.map((entry,index)=>({...entry,phase:'response_headers',httpStatus:index===13?404:200,errorCategory:index===13?'not_found':null,elapsedMs:index+1}));
 httpOutcomes[12]={...httpOutcomes[12],phase:'transport_failure',httpStatus:null,errorCategory:'cancelled'};
 return {http,httpOutcomes};
}
function nativeGateEvidence(){
 const results:Record<string,any>={};
 const gates=nativeGateNames.map(name=>{
  const status=name==='acceptance-gaps'?'partial_ui_passed':name==='document-review'?'document_review_preflight_passed':'passed';
  const checks=[{name:name+' acceptance',passed:true}],screenshots=name==='acceptance-gaps'?['1.png','2.png','3.png','4.png','5.png']:[];
  results[name]={status,checks,screenshots};
  return {name,status,checks:checks.length,screenshots:screenshots.length,result:'gates/'+name+'/results.json'};
 });
 return {summary:{status:'passed',sourceCommit:sha,gates},results};
}
function fixture(){const value={manifest:{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest},run:{id:123,status:'completed',conclusion:'success',head_sha:sha,head_branch:'main',path:'.github/workflows/application.yml',event:'push',repository:{id:1435368889,full_name:'wyzh0117/maviso',private:true}},results:{status:'passed',checks:formalCheckNames.map(name=>({name,passed:true})),screenshots:['1.png','2.png','3.png','4.png','5.png'],ownedWorkerStopped:true,liveModelGate:{status:'passed',maximum:17,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',...formalTraffic(),credentialStore:'unique temporary real Keychain item',credentialCleanup:'deleted and absent',workerStopped:true,keychainCreated:true,keychainReadCount:2,keychainSuccessfulUpdates:1}},literalScan:'passed',keychainCleanup:'true',keychainRecovery:'recovered_and_absent',keychainRecoveries:{'invalid-key':'confirmed_absent','generation-race':'recovered_and_absent'},actualArchiveSHA256:digest,coreTests:{status:'passed',exitCode:0,sourceCommit:sha,command:'npm test',runtime:'packaged Node and media tools'},nativeGates:nativeGateEvidence(),invalidKey:{status:'passed',maximumModelRequests:1,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',http:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models'}],httpOutcomes:[{count:1,maximum:1,method:'GET',path:'/compatible-mode/v1/models',phase:'response_headers',httpStatus:401,errorCategory:'authentication',elapsedMs:1}],credentialCleanup:'deleted and absent',workerStopped:true,checks:[{name:'O01 real Qwen invalid key returns 401 and stops without retry',passed:true}]},generationRace:generationRaceEvidence()};
 return value;
}
type Evidence=ReturnType<typeof fixture>;
function modelLedgerInput(evidence:Evidence){return {results:evidence.results,invalidKey:evidence.invalidKey,generationRace:evidence.generationRace};}
function crc32(bytes:Buffer){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function pngChunk(type:string,data:Buffer){const name=Buffer.from(type,'ascii'),length=Buffer.alloc(4),checksum=Buffer.alloc(4);length.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([length,name,data,checksum]);}
function evidencePNG(seed:number,pixels=Buffer.alloc((640*3+1)*480)){const header=Buffer.alloc(13);header.writeUInt32BE(640,0);header.writeUInt32BE(480,4);header[8]=8;header[9]=2;const note=Buffer.from('screenshot-'+seed+' '+ 'x'.repeat(2048));return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('tEXt',note),pngChunk('IDAT',deflateSync(pixels)),pngChunk('IEND',Buffer.alloc(0))]);}
function indexedPNG(palette:Buffer|null,critical?:string){const header=Buffer.alloc(13);header.writeUInt32BE(640,0);header.writeUInt32BE(480,4);header[8]=8;header[9]=3;const chunks=[pngChunk('IHDR',header),pngChunk('tEXt',Buffer.from('indexed screenshot '+'x'.repeat(2048)))];if(palette)chunks.push(pngChunk('PLTE',palette));if(critical)chunks.push(pngChunk(critical,Buffer.alloc(0)));chunks.push(pngChunk('IDAT',deflateSync(Buffer.alloc((640+1)*480))),pngChunk('IEND',Buffer.alloc(0)));return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),...chunks]);}
function writeEvidenceFile(root:string,relativePath:string,bytes:Buffer|string){const path=join(root,relativePath);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,bytes);}
function writeEvidenceJSON(root:string,relativePath:string,value:unknown){writeEvidenceFile(root,relativePath,JSON.stringify(value)+'\n');}
function materializeReleaseArtifact(temp:string){
 const evidence=fixture(),artifact=join(temp,'artifact'),manifestPath=join(temp,'publish.json'),runPath=join(temp,'run.json');
 const archive=Buffer.from('synthetic accepted release archive\n'),archiveSHA256=createHash('sha256').update(archive).digest('hex');
 evidence.manifest.archiveSHA256=archiveSHA256;
 writeEvidenceFile(artifact,'dist/Maviso-macos26-arm64.zip',archive);writeEvidenceJSON(temp,'publish.json',evidence.manifest);writeEvidenceJSON(temp,'run.json',evidence.run);
 writeEvidenceJSON(artifact,'artifacts/native-integration/results.json',evidence.results);
 evidence.results.screenshots.forEach((name,index)=>writeEvidenceFile(artifact,join('artifacts/native-integration',name),evidencePNG(index)));
 writeEvidenceFile(artifact,'artifacts/native-integration/secret-literal-scan.txt',evidence.literalScan+'\n');writeEvidenceFile(artifact,'artifacts/native-integration/keychain-cleanup.txt',evidence.keychainCleanup+'\n');writeEvidenceFile(artifact,'artifacts/native-integration/keychain-recovery.txt',evidence.keychainRecovery+'\n');
 for(const [name,state] of Object.entries(evidence.keychainRecoveries))writeEvidenceFile(artifact,join('artifacts/native-integration/integration-gates',name,'keychain-recovery.txt'),state+'\n');
 writeEvidenceJSON(artifact,'artifacts/native-integration/integration-gates/invalid-key/invalid-credential-results.json',evidence.invalidKey);writeEvidenceJSON(artifact,'artifacts/native-integration/integration-gates/generation-race/generation-race-results.json',evidence.generationRace);
 writeEvidenceJSON(artifact,'artifacts/core-tests/results.json',evidence.coreTests);writeEvidenceJSON(artifact,'artifacts/native-final-gates/gate-summary.json',evidence.nativeGates.summary);
 for(const gate of evidence.nativeGates.summary.gates){const result=evidence.nativeGates.results[gate.name],path=join('artifacts/native-final-gates',gate.result);writeEvidenceJSON(artifact,path,result);result.screenshots.forEach((name:string,index:number)=>writeEvidenceFile(artifact,join(dirname(path),name),evidencePNG(index+10)));}
 return {artifact,manifestPath,runPath};
}
function verifyMaterializedRelease(paths:ReturnType<typeof materializeReleaseArtifact>){return spawnSync(process.execPath,['scripts/release-verify.mjs',paths.manifestPath,paths.runPath,paths.artifact],{encoding:'utf8',timeout:30000});}
test('shipped lifecycle binds LaunchServices activation to the owned PID before the bounded foreground wait and HID',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift',import.meta.url),'utf8');
 const compact=source.replace(/\s+/g,'');
 const guardStart=compact.indexOf('privatefuncrequireForegroundOwnedProcess()throws{');
 const activationStart=compact.indexOf('privatefuncactivateActiveProcess()asyncthrows{');
 const activationEnd=compact.indexOf('privatefuncisPanelSurface(',activationStart);
 assert(guardStart>=0&&activationStart>guardStart&&activationEnd>activationStart);
 const guard=compact.slice(guardStart,activationStart),activation=compact.slice(activationStart,activationEnd);
 assert.match(guard,/guardletpid=activePID,activeProcess\?\.isRunning==true,/);
 assert.match(guard,/Int\(NSWorkspace\.shared\.frontmostApplication\?\.processIdentifier\?\?-1\)==pid,/,'HID requires the exact owned child PID');
 assert.match(guard,/\(\$0\.role\.lowercased\(\)\.contains\("secure"\)\|\|\$0\.roleDescription\.lowercased\(\)\.contains\("secure"\)\)&&!\$0\.value\.isEmpty/,'HID retains the nonempty secure-field guard');
 assert.match(guard,/throwHostError\.denied\("HIDinputrequirestheexactforegroundshippedchildprocessandnosecurefield"\)/);
 assert.doesNotMatch(guard,/try[?!]|returnfalse|returntrue/,'foreground failures must throw');
 assert.match(activation,/guardletinput,letpid=activePID,letprocess=activeProcess,process\.isRunningelse\{throwHostError\.unavailable/,'activation retains the owned running child');
 assert.match(activation,/letconfiguration=NSWorkspace\.OpenConfiguration\(\)/);
 assert.match(activation,/configuration\.activates=true/,'LaunchServices must activate the existing app');
 assert.match(activation,/configuration\.createsNewApplicationInstance=false/,'LaunchServices must not create another instance');
 assert.doesNotMatch(activation,/configuration\.(arguments|environment)=|NSRunningApplication|\.activate\(options:/,'activation must not pass arguments, environment, or use NSRunningApplication.activate');
 const openStart=activation.indexOf('tryawaitNSWorkspace.shared.openApplication(at:input.app,configuration:configuration)');
 const binding=activation.indexOf('guardactivated.processIdentifier==pidelse{throwHostError.denied(',openStart);
 assert(openStart>=0&&binding>openStart,'LaunchServices must open the already-launched input.app and bind its PID');
 assert.ok(activation.slice(binding).includes('ownedPID=')&&activation.slice(binding).includes('activatedPID='),'a different LaunchServices PID must fail closed');
 const waitStart=activation.indexOf('tryawaitwaitFor("shippedchildisforeground",seconds:10)');
 const exactPID=activation.indexOf('==pid}',waitStart);
 assert(waitStart>binding&&exactPID>waitStart,'the bounded wait must follow activation and require the exact owned PID');
 assert.match(activation,/==pid\}\}catch\{/,'foreground timeout must add diagnostics without weakening the failed wait');
 assert.ok(activation.includes('ownedPID=')&&activation.includes('frontmostPID=')&&activation.includes('frontmostBundleIdentifier='),'diagnostics include only owned/frontmost PIDs and bundle identifier');
 const axStart=activation.indexOf('letapplication=AXUIElementCreateApplication(process.processIdentifier)');
 assert(axStart>exactPID,'AX frontmost assignment must follow the exact-PID wait');
 assert.match(activation.slice(axStart),/AXUIElementSetAttributeValue\(application,kAXFrontmostAttributeasCFString,kCFBooleanTrue\)/);
 for(const name of ['click','postKey','typeText']){
  const start=compact.indexOf(`privatefunc${name}(`),end=compact.indexOf('privatefunc',start+1);
  assert(start>=0&&end>start,name+' must exist');
  const input=compact.slice(start,end);
  const ownership=name==='click'?input.indexOf('tryawaitactivateActiveProcess()'):input.indexOf('tryrequireForegroundOwnedProcess()');
  const posting=input.indexOf('.post(tap:.cghidEventTap)');
  assert(ownership>=0&&posting>ownership,name+' must enforce foreground ownership before posting HID');
 }
});

test('shipped native picker evidence rejects the main-window toolbar false positive',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift',import.meta.url),'utf8');
 const traversal=await readFile(new URL('../../apps/macos/Tests/AcceptanceSupport/NativePanelAXTraversal.swift',import.meta.url),'utf8');
 const compact=source.replace(/\/\/[^\n]*$/gm,'').replace(/\s+/g,'');
 const helper=traversal.replace(/\/\/[^\n]*$/gm,'').replace(/\s+/g,'');
 const nodeStart=compact.indexOf('privatestructShippedAXNode{'),nodeEnd=compact.indexOf('privatestructShippedAXPanel{',nodeStart);
 const findStart=compact.indexOf('privatefuncfindPanel(kind:'),scanStart=compact.indexOf('privatefuncscanNativeSurface(identifier:',findStart),scanEnd=compact.indexOf('privatefuncpanelAXDescriptor(',scanStart);
 const nativeStart=helper.indexOf('publicstaticfuncisNativeFilePanel<Element>'),nativeEnd=helper.indexOf('privatestaticfuncprecedes<',nativeStart);
 assert(nodeStart>=0&&nodeEnd>nodeStart&&findStart>=0&&scanStart>findStart&&scanEnd>scanStart&&nativeStart>=0&&nativeEnd>nativeStart);
 const node=compact.slice(nodeStart,nodeEnd),find=compact.slice(findStart,scanStart),scan=compact.slice(scanStart,scanEnd),native=helper.slice(nativeStart,nativeEnd);
 assert.match(node,/letidentifier:String/,'AX nodes retain the native AXIdentifier');
 assert.match(compact,/identifier:string\(kAXIdentifierAttributeasCFString\)/,'AXIdentifier is read from Accessibility, not inferred from labels');
 assert.match(find,/letidentifier=kind==\.open\?"open-panel":"save-panel"/);
 assert.match(find,/guardletcandidate=scanNativeSurface\(identifier:identifier\),isNativeFilePanel\(\(window:candidate\.window,nodes:candidate\.nodes\),kind:kind\)else\{returnnil\}/);
 assert.match(find,/ShippedAXPanel\(window:candidate\.window,nodes:candidate\.nodes,kind:kind\)/);
 assert.match(scan,/letdeadline=ProcessInfo\.processInfo\.systemUptime\+3/,'the real scan retains the original deadline');
 assert.match(scan,/varremaining=8000/,'the real scan retains the original node budget');
 assert.match(scan,/stopAfter:\{NativePanelAXTraversal\.isSurface\(\$0\)&&\$0\.identifier==identifier\}/,'surface discovery stops on the exact requested native identifier');
 assert.match(scan,/NativePanelAXTraversal\.isHighVolumeRole\(\$0\.role,identifier:\$0\.identifier\)/,'the bounded scan prunes high-volume file-list branches');
 assert.match(native,/letexpectedIdentifier=kind==\.open\?"open-panel":"save-panel"/);
 assert.match(native,/guardsurface\.identifier==expectedIdentifier,isNativeFilePanelSurface\(role:surface\.role,subrole:surface\.subrole,identifier:surface\.identifier\),/,'the exact native surface and identifier are mandatory');
 assert.match(native,/\$0\.role=="AXButton"&&\$0\.identifier=="OKButton"/);
 assert.match(native,/\$0\.role=="AXButton"&&\$0\.identifier=="CancelButton"/);
 assert.match(native,/kind==\.open\{returntrue\}/);
 assert.match(native,/letconfirmTitles=kind==\.open\?\["打开","Choose","Open"\]:\["存储","Save","另存为"\]/,'the picker must require the localized native confirmation title');
 assert.match(native,/guardnodes\.contains\(where:\{confirmTitles\.contains\(\$0\.title\)\}\)else\{returnfalse\}/,'the picker must observe a matching native confirmation title');
 assert.match(native,/\$0\.role=="AXTextField"&&\$0\.identifier=="saveAsNameTextField"/,'Save requires the native filename field, not any text field');
 const surfaces=helper.slice(helper.indexOf('publicstaticfuncisNativeFilePanelSurface('),helper.indexOf('publicstaticfuncshouldDescend('));
 const highVolume=helper.slice(helper.indexOf('publicstaticfuncisHighVolumeRole('),helper.indexOf('publicstaticfuncisNativeFilePanelSurface('));
 assert.match(surfaces,/role=="AXSheet"\|\|\(role=="AXWindow"&&subrole=="AXDialog"\)/,'only a sheet or panel-specific dialog window can qualify');
 assert.match(surfaces,/\["open-panel","save-panel"\]\.contains\(identifier\)/,'only the exact open/save panel identifiers can qualify');
 assert.match(highVolume,/"AXList"/);
 assert.match(highVolume,/role=="AXBrowser"&&identifier=="ColumnView"/,'column-view contents are pruned');
 assert.doesNotMatch(find,/frame|width|1200|isPanelSurface|hasConfirm/,'no main-window width/title/surface heuristic may remain in picker detection');
 assert.doesNotMatch(native,/AXStandardWindow|frame|width|1200|hasField/,'attempt20 AXStandardWindow + toolbar 打开 must never qualify');
 const attempt20MainWindow={role:'AXWindow',subrole:'AXStandardWindow',width:1024,title:'新的工作空间 — 满视 Maviso',toolbarTitle:'打开'};
 assert.equal(attempt20MainWindow.role==='AXSheet'||attempt20MainWindow.role==='AXWindow'&&attempt20MainWindow.subrole==='AXDialog',false,'the canonical failed-run main window is not a native panel surface');
});

test('shipped Open waits for the loaded welcome UI and guarded HID while Go-to-Folder stays native',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift',import.meta.url),'utf8');
 const compact=source.replace(/\s+/g,'');
 const openStart=compact.indexOf('privatefuncopenColdBundle('),openEnd=compact.indexOf('privatefuncplaceCaretAtEnd(',openStart),navigateStart=compact.indexOf('privatefuncnavigatePanel(',openEnd),goStart=compact.indexOf('privatefuncfindGoToFolderField(',navigateStart),filenameStart=compact.indexOf('privatefuncenterFilename(',goStart);
 assert(openStart>=0&&openEnd>openStart&&navigateStart>openEnd&&goStart>navigateStart&&filenameStart>goStart);
 const open=compact.slice(openStart,openEnd),navigate=compact.slice(navigateStart,goStart),go=compact.slice(goStart,filenameStart),filename=compact.slice(filenameStart,compact.indexOf('privatefuncreturnFromPanel(',filenameStart));
 const welcomeStart=open.indexOf('waitFor("shippedWebViewwelcomebutton",seconds:45)'),nativeOpenStart=open.indexOf('waitFor("nativeshippedOpenbutton",seconds:30)');
 assert(welcomeStart>=0&&nativeOpenStart>welcomeStart,'the shipped welcome UI must load before native Open is located');
 assert.match(open.slice(welcomeStart,nativeOpenStart),/findButton\(title:"新建空白稿"\)/,'readiness requires the exact welcome Accessibility button');
 assert.match(open.slice(welcomeStart,nativeOpenStart),/letframe=welcome\.frame/,'welcome readiness requires Accessibility geometry');
 assert.match(open.slice(welcomeStart,nativeOpenStart),/frame\.width>1&&frame\.height>1/,'welcome readiness requires a visible enabled control');
 const guardStart=open.indexOf('tryrequireForegroundOwnedProcess()'),hidStart=open.indexOf('tryawaitclick(open)');
 assert(guardStart>nativeOpenStart&&hidStart>guardStart,'the exact foreground/security guard precedes HID Open');
 assert.equal(open.slice(guardStart,hidStart),'tryrequireForegroundOwnedProcess()','nothing may intervene between the foreground/security guard and HID Open');
 assert.doesNotMatch(open,/press\(open\)|AXUIElementPerformAction|kAXPressAction/,'Open must not use AXPress');
 assert.doesNotMatch(source,/dismissFirstRunModelSettingsIfNeeded|返回工作台|放弃此连接/,'no first-run draft handler remains');
 assert.doesNotMatch(open,/输入APIKey|获取模型|typeText|postKey|pasteText|evaluateJavaScript|WKWebView|maviso\.|bridge/i,'no credential entry, injected script or test bridge is used');
 assert.match(navigate,/letapproved=tryrequireInside\(location,root:output\)/);
 assert.ok(navigate.indexOf('tryrequireForegroundOwnedProcess()')<0,'navigation delegates HID guards to postKey/pasteText without bypassing them');
 assert.match(go,/guardletcurrent=findPanel\(kind:panel\.kind\),CFEqual\(current\.window\.element,panel\.window\.element\)/,'the exact current genuine picker AX element is required');
 assert.match(go,/scanNativeSurface\(identifier:"GoToWindow"\)/,'Go-to-Folder discovery must request the exact native child sheet');
 assert.match(go,/current\.nodes\.contains\(where:/,'the child-sheet element must be found within the current genuine picker');
 assert.match(go,/CFEqual\(\$0\.element,candidate\.window\.element\)/,'the current picker must contain the exact Go-to-Folder sheet element');
 assert.match(go,/\$0\.identifier=="PathTextField"/,'the exact native path field is required');
 assert.doesNotMatch(go,/axWindows\(\)\.flatMap|frame\?\.width\)<600/,'path lookup cannot fall back to the main window or a generic small sheet');
 assert.doesNotMatch(navigate,/axWindows\(\)\.flatMap/,'exact-path polling is scoped through findGoToFolderField');
 assert.match(filename,/\$0\.role=="AXTextField"&&\$0\.identifier=="saveAsNameTextField"/,'filename input cannot select search/tag/model fields');
});

test('shipped lifecycle inventories canonicalize the root before enumeration and relative hashing',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift',import.meta.url),'utf8');
 const compact=source.replace(/\s+/g,'');
 const helperStart=compact.indexOf('privatefunccanonicalExistingPath('),inventoryStart=compact.indexOf('privatefuncbundleInventory('),inventoryEnd=compact.indexOf('privatefuncrelativeResourceReferences(',inventoryStart);
 assert(helperStart>=0&&inventoryStart>helperStart&&inventoryEnd>inventoryStart);
 const helper=compact.slice(helperStart,inventoryStart),inventory=compact.slice(inventoryStart,inventoryEnd);
 assert.match(helper,/privatefunccanonicalExistingPath\(_path:String\)->String\?\{/,'canonical identity uses one small optional-path helper');
 assert.match(helper,/realpath\(path,buffer\.baseAddress\)/,'POSIX realpath must resolve /tmp to the same canonical /private/tmp spelling returned by FileManager enumeration');
 assert.match(helper,/guardletresolved=realpath\(path,buffer\.baseAddress\)else\{returnnil\}/,'missing or unresolvable paths return nil');
 assert.match(helper,/returnString\(cString:resolved\)/);
 const canonicalStart=inventory.indexOf('guardletcanonicalPath=canonicalExistingPath(root.path)else{throwHostError.unavailable("Cannotcanonicalizecoldbundleroot")}'),enumeratorStart=inventory.indexOf('FileManager.default.enumerator(at:canonicalRoot'),relativeStart=inventory.indexOf('result[String(file.path.dropFirst(canonicalRoot.path.count+1))]');
 assert(canonicalStart>=0&&enumeratorStart>canonicalStart&&relativeStart>enumeratorStart,'one canonical root must drive both enumeration and relative-path calculation');
 assert.doesNotMatch(inventory,/dropFirst\(root\.path\.count/,'the noncanonical input root cannot determine relative inventory keys');
});

test('shipped lifecycle checkpoint requires canonical source identity, exact hash equality and fail-closed target resolution',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift',import.meta.url),'utf8');
 const compact=source.replace(/\s+/g,'');
 const beforeKillStart=compact.indexOf('letbeforeKill:ShippedRecoveryState='),identityStart=compact.indexOf('letcanonicalTarget=beforeKill.target.flatMap(canonicalExistingPath)',beforeKillStart),bytesStart=compact.indexOf('tryassert(sha256(tryreadOwnedFile(input.markdown',identityStart);
 assert(beforeKillStart>=0&&identityStart>beforeKillStart&&bytesStart>identityStart);
 const identity=compact.slice(identityStart,bytesStart);
 assert.match(identity,/letcanonicalTarget=beforeKill\.target\.flatMap\(canonicalExistingPath\)/,'the persisted target must resolve through the existing-path realpath helper');
 assert.match(identity,/letcanonicalSource=canonicalExistingPath\(input\.markdown\.path\)/,'the expected source must be independently canonicalized');
 assert.ok(identity.includes('tryassert(canonicalTarget!=nil&&canonicalTarget==canonicalSource&&beforeKill.sourceHash==input.expectedHash,'),'canonical identity, fail-closed target resolution and exact source-hash equality are all mandatory in one assertion');
 assert.doesNotMatch(identity,/\|\||beforeKill\.target==input\.markdown\.path/,'path aliases cannot bypass resolution and hash equality cannot be replaced by path equality');
 for(const field of ['rawTarget=','canonicalTarget=','rawSource=','canonicalSource=','sourceHash=','expectedHash='])assert.ok(identity.includes(field),'assertion detail retains '+field);
 for(const field of ['"rawTarget"','"canonicalTarget"','"rawSource"','"canonicalSource"','"sourceHash"','"expectedHash"'])assert.ok(identity.includes(field),'checkpoint evidence retains '+field);
 assert.ok(identity.indexOf('checkpointEvidence=beforeKill.evidence.merging(["sourceIdentity":identityEvidence])')<identity.indexOf('tryassert(canonicalTarget!=nil'),'canonical identity evidence is recorded before a failing assertion can throw');
 assert.ok(compact.includes('checkpointEvidence=["beforeKill":beforeKill.evidence,"afterRelaunch":afterRelaunch.evidence,"afterRestoreEdit":afterRecoveryEdit.evidence,"sourceIdentity":identityEvidence]'),'the final recovery evidence must retain the canonical identity instead of replacing it');
});

test('releases only exact tested private-repo commit and scanned live acceptance archive',()=>{
 assert.deepEqual(verifyReleaseEvidence(fixture()),{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest});
});
test('shared model-ledger module and offline CLI enforce exact caps, endpoints and outcomes',()=>{
 const evidence=fixture();
 assert.deepEqual(verifyModelLedgerEvidence(modelLedgerInput(evidence)),{status:'verified',formalLiveRequests:15,invalidKeyRequests:1,generationRaceRequests:6});
 for(const change of [
  (x:Evidence)=>{x.results.liveModelGate.http[0].maximum=15;},
  (x:Evidence)=>{x.results.liveModelGate.http[0].path='/v1/models';},
  (x:Evidence)=>{x.invalidKey.httpOutcomes[0].elapsedMs=-1;},
  (x:Evidence)=>{x.generationRace.http[0].maximum=5;},
  (x:Evidence)=>{x.generationRace.http[0].method='GET';x.generationRace.http[0].path='/compatible-mode/v1/models';},
  (x:Evidence)=>{x.generationRace.httpOutcomes[0].httpStatus=500;x.generationRace.httpOutcomes[0].errorCategory='service_unavailable';}
 ]){const changed=fixture();change(changed);assert.throws(()=>verifyModelLedgerEvidence(modelLedgerInput(changed)));}
 const verifier=fileURLToPath(new URL('../../scripts/release-verify.mjs',import.meta.url));
 const valid=spawnSync(process.execPath,[verifier,'--model-ledgers'],{input:JSON.stringify(modelLedgerInput(evidence)),encoding:'utf8',timeout:30000});
 assert.equal(valid.status,0,valid.stderr);assert.equal(JSON.parse(valid.stdout).status,'verified');
 evidence.generationRace.http[0].path='/unexpected';evidence.generationRace.httpOutcomes[0].path='/unexpected';
 const invalid=spawnSync(process.execPath,[verifier,'--model-ledgers'],{input:JSON.stringify(modelLedgerInput(evidence)),encoding:'utf8',timeout:30000});
 assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/Invalid bounded Qwen API accounting/);
});

test('G04 requires six linked remote scenarios and launcher verifies them before formal-live',async()=>{
 const evidence=fixture();
 assert.deepEqual(verifyGenerationRaceEvidence(evidence.generationRace),{status:'verified',generationRaceRequests:6});
 for(const change of [
  (x:Evidence)=>{x.generationRace.http.pop();x.generationRace.httpOutcomes.pop();x.generationRace.realNetworkRequests=5;x.generationRace.counts.modelGenerationDispatches=5;x.generationRace.counts.observedModelHTTPDispatches=5;x.generationRace.counts.generateTaskDispatches=6;},
  (x:Evidence)=>{x.generationRace.http.push({...x.generationRace.http[5],count:7});x.generationRace.httpOutcomes.push({...x.generationRace.httpOutcomes[5],count:7});x.generationRace.realNetworkRequests=7;},
  (x:Evidence)=>{delete x.generationRace.scenarios.cancelRetry;},
  (x:Evidence)=>{x.generationRace.scenarios.fresh.localPlan=true;x.generationRace.scenarios.fresh.httpDispatchDelta=0;x.generationRace.counts.modelGenerationDispatches=5;x.generationRace.counts.localPlanRegenerations=2;},
  (x:Evidence)=>{x.generationRace.scenarios.cancelled.dispatchObservedBeforeCancel=false;},
  (x:Evidence)=>{x.generationRace.scenarios.cancelRetry.inputSnapshotSHA256='c'.repeat(64);},
  (x:Evidence)=>{x.generationRace.scenarios.duplicate.secondSubmissionHTTPDelta=1;},
  (x:Evidence)=>{x.generationRace.httpOutcomes[0].httpStatus=401;x.generationRace.httpOutcomes[0].errorCategory='authentication';},
  (x:Evidence)=>{x.generationRace.httpOutcomes[0].httpStatus=402;x.generationRace.httpOutcomes[0].errorCategory='insufficient_balance';}
 ]){const changed=fixture();change(changed);assert.throws(()=>verifyGenerationRaceEvidence(changed.generationRace));}
 const verifier=fileURLToPath(new URL('../../scripts/release-verify.mjs',import.meta.url));
 const valid=spawnSync(process.execPath,[verifier,'--generation-race'],{input:JSON.stringify(evidence.generationRace),encoding:'utf8',timeout:30000});
 assert.equal(valid.status,0,valid.stderr);assert.deepEqual(JSON.parse(valid.stdout),{status:'verified',generationRaceRequests:6});
 const five=fixture();five.generationRace.http.pop();five.generationRace.httpOutcomes.pop();five.generationRace.realNetworkRequests=5;
 const rejected=spawnSync(process.execPath,[verifier,'--generation-race'],{input:JSON.stringify(five.generationRace),encoding:'utf8',timeout:30000});
 assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/observed 5 HTTP dispatches/);
 const {readFile}=await import('node:fs/promises');
 const launcher=await readFile(new URL('../../scripts/native-integration-test.sh',import.meta.url),'utf8');
 const nativeGate=launcher.indexOf('--generation-race-live'),verifyGate=launcher.indexOf('release-verify.mjs --generation-race'),formalGate=launcher.indexOf('"${LIVE_ARGS[@]}" --formal-live');
 assert(nativeGate>=0&&verifyGate>nativeGate&&formalGate>verifyGate,'the launcher must independently verify G04 immediately before formal-live');
 const env={...process.env,NATIVE_FORMAL_LIVE:'1',NATIVE_INCLUDE_LIVE_GATES:'0',NATIVE_LIVE_REQUIRED:'0',MAVISO_MODEL_TEST_KEY:'offline-only-test-key',MAVISO_DEEPSEEK_TEST_KEY:'',MAVISO_TEST_PROVIDER:'openai-compatible',MAVISO_TEST_BASE_URL:'https://maas.qianwenaiapi.com/compatible-mode/v1',MAVISO_TEST_MODEL:'qwen3.8-flash'};
 const omitted=spawnSync('bash',[fileURLToPath(new URL('../../scripts/native-integration-test.sh',import.meta.url)),'--run-only'],{env,encoding:'utf8',timeout:30000});
 assert.equal(omitted.status,65,omitted.stderr);assert.match(omitted.stderr,/requires the invalid-key and generation-race gates/);
});

test('rejects missing live acceptance, failed checks, leaked archive and undeleted key',()=>{
 for(const change of [(x:Evidence)=>x.results.liveModelGate.status='not_requested',(x:Evidence)=>x.results.checks[0].passed=false,(x:Evidence)=>x.literalScan='failed',(x:Evidence)=>x.keychainCleanup='false',(x:Evidence)=>x.actualArchiveSHA256='c'.repeat(64),(x:Evidence)=>x.results.screenshots=[]]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
 const overCeiling=fixture(),overCeilingHTTP=Array.from({length:18},(_,index)=>({count:index+1,maximum:17,method:index<2?'GET':'POST',path:index<2?'/compatible-mode/v1/models':'/compatible-mode/v1/chat/completions'}));
 overCeiling.results.liveModelGate.http=overCeilingHTTP;
 overCeiling.results.liveModelGate.httpOutcomes=overCeilingHTTP.map((entry,index)=>({...entry,phase:'response_headers',httpStatus:200,errorCategory:null,elapsedMs:index+1})) as HTTPOutcome[];
 assert.throws(()=>verifyReleaseEvidence(overCeiling),/Invalid bounded HTTP ledger/,'an eighteenth formal request must exceed the real ceiling');
});
test('release refuses a failed acceptance or failed live gate even with perfect cleanup evidence',()=>{
 const failedAcceptance=fixture();failedAcceptance.results.status='failed';
 assert.throws(()=>verifyReleaseEvidence(failedAcceptance),/Native acceptance did not pass/,'a failed final result cannot be rescued by perfect Keychain cleanup');
 const failedGate=fixture();failedGate.results.liveModelGate.status='failed';
 assert.throws(()=>verifyReleaseEvidence(failedGate),/Bounded real model acceptance missing/,'a failed live gate cannot be hidden behind a passed final result');
});
test('rejects incomplete model discovery, mismatched outcomes and unverified credential or worker cleanup',()=>{
 for(const change of [(x:Evidence)=>x.results.liveModelGate.http.shift(),(x:Evidence)=>x.results.liveModelGate.httpOutcomes=[],(x:Evidence)=>x.results.liveModelGate.httpOutcomes[2].count=4,(x:Evidence)=>x.results.liveModelGate.credentialStore='in-memory native test session',(x:Evidence)=>x.results.liveModelGate.credentialCleanup='cleanup_pending',(x:Evidence)=>x.results.liveModelGate.workerStopped=false,(x:Evidence)=>x.results.liveModelGate.keychainSuccessfulUpdates=0,(x:Evidence)=>x.keychainRecovery='failed',(x:Evidence)=>x.keychainRecoveries['generation-race']='failed',(x:Evidence)=>x.results.liveModelGate.httpOutcomes[13].httpStatus=200,(x:Evidence)=>x.results.liveModelGate.httpOutcomes[12].errorCategory='network']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('rejects completion traffic before discovery and interleaved or extra model-list requests',()=>{
 for(const change of [
  (x:Evidence)=>{x.results.liveModelGate.http[1]={count:2,maximum:17,method:'POST',path:'/compatible-mode/v1/chat/completions'};x.results.liveModelGate.httpOutcomes[1]={...x.results.liveModelGate.httpOutcomes[1],method:'POST',path:'/compatible-mode/v1/chat/completions'};},
  (x:Evidence)=>{x.results.liveModelGate.http[2]={count:3,maximum:17,method:'GET',path:'/compatible-mode/v1/models'};x.results.liveModelGate.httpOutcomes[2]={...x.results.liveModelGate.httpOutcomes[2],method:'GET',path:'/compatible-mode/v1/models'};},
  (x:Evidence)=>{x.results.liveModelGate.http[3]={count:4,maximum:17,method:'GET',path:'/compatible-mode/v1/models'};x.results.liveModelGate.httpOutcomes[3]={...x.results.liveModelGate.httpOutcomes[3],method:'GET',path:'/compatible-mode/v1/models'};}
 ]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f),/exactly two model-list requests/);}
});
test('rejects missing core tests, independent gates, invalid-key or generation-race evidence',()=>{
 for(const change of [(x:Evidence)=>x.coreTests.sourceCommit='c'.repeat(40),(x:Evidence)=>x.coreTests.exitCode=1,(x:Evidence)=>x.nativeGates.summary.gates.pop(),(x:Evidence)=>x.nativeGates.summary.sourceCommit='c'.repeat(40),(x:Evidence)=>x.nativeGates.results['acceptance-gaps'].status='failed',(x:Evidence)=>x.invalidKey.httpOutcomes[0].httpStatus=200,(x:Evidence)=>x.invalidKey.workerStopped=false,(x:Evidence)=>x.generationRace.realNetworkRequests=2,(x:Evidence)=>x.generationRace.credentialCleanup='cleanup_pending']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('supplemental HTTP outcomes must match complete bounded ledgers and valid transport results',()=>{
 for(const change of [
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].method='POST',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].path='/compatible-mode/v1/chat/completions',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].phase='transport_failure',
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].maximum=2,
  (x:Evidence)=>x.invalidKey.httpOutcomes[0].elapsedMs=-1,
  (x:Evidence)=>x.generationRace.http[0].count=2,
  (x:Evidence)=>x.generationRace.httpOutcomes[0].method='GET',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].path='/compatible-mode/v1/models',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].phase='unexpected',
  (x:Evidence)=>{x.generationRace.httpOutcomes[0].httpStatus=500;x.generationRace.httpOutcomes[0].errorCategory='service_unavailable';},
  (x:Evidence)=>x.generationRace.httpOutcomes[0].errorCategory='network',
  (x:Evidence)=>x.generationRace.httpOutcomes[0].elapsedMs=-1
 ]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
 const cancelled=fixture();cancelled.generationRace.httpOutcomes[1]={...cancelled.generationRace.httpOutcomes[1],phase:'transport_failure',httpStatus:null,errorCategory:'cancelled'};
 assert.doesNotThrow(()=>verifyReleaseEvidence(cancelled));
});
test('rejects foreign/untrusted workflow, mismatched run or mutable tag inputs',()=>{
 for(const change of [(x:Evidence)=>x.run.repository.private=false,(x:Evidence)=>x.run.repository.id=1,(x:Evidence)=>x.run.event='pull_request',(x:Evidence)=>x.run.path='.github/workflows/native.yml',(x:Evidence)=>x.run.head_sha='d'.repeat(40),(x:Evidence)=>x.run.id=124,(x:Evidence)=>x.run.conclusion='failure',(x:Evidence)=>x.manifest.tag='../main',(x:Evidence)=>x.manifest.sourceCommit='main']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});

test('release workflow retains verified source addendum beside exact tested binary before publishing',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes('bash scripts/release-runtime-sources.sh --addendum-only release-download'));
 const publish=workflow.split('gh release create')[1];
 assert(publish.includes('release-download/maviso-runtime-source-addendum.tar.gz'));
 assert(workflow.includes('sha256sum Maviso-macos26-arm64.zip libreoffice-26.8.1.1.tar.xz maviso-runtime-source-addendum.tar.gz native-acceptance.json Maviso-update.json > SHA256SUMS'));
 assert(workflow.indexOf('--addendum-only')<workflow.indexOf('gh release create'));
});

test('release verifies and includes its client updater metadata before creating the tag',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 const original=workflow.indexOf('node scripts/release-verify.mjs');
 const sidecar=workflow.indexOf('node scripts/release-update-metadata.mjs release/publish.json release-download/verified.json release-download/Maviso-macos26-arm64.zip');
 const tag=workflow.indexOf('gh api --method POST');
 assert(original>=0&&original<sidecar&&sidecar<tag);
 assert(workflow.split('gh release create')[1].includes('release-download/Maviso-update.json'));
});

test('native live credentials follow a successful complete secret-free UI baseline',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Complete bundled UI baseline without live credentials');
 const live=workflow.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert(gate>0&&gate<live);const baseline=workflow.slice(gate,live);
 assert(baseline.includes("NATIVE_LIVE_REQUIRED: '0'"));assert(baseline.includes('artifacts/native-baseline'));
 assert(baseline.includes('bash scripts/native-integration-test.sh --run-only'));
 assert(!baseline.includes('continue-on-error: true'));
 assert(workflow.includes('MAVISO_TEST_PROVIDER: openai-compatible'));
 assert(workflow.includes('MAVISO_TEST_BASE_URL: https://maas.qianwenaiapi.com/compatible-mode/v1'));
 assert(workflow.includes('MAVISO_TEST_MODEL: qwen3.8-flash'));
 assert(workflow.includes("NATIVE_FORMAL_LIVE: '1'"));
 assert(workflow.includes("NATIVE_INCLUDE_LIVE_GATES: '1'"));
 assert(!workflow.includes('MAVISO_DEEPSEEK_TEST_KEY'));
});

test('application CI requires core tests, every independent native gate and crash recovery before live credentials',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const tests=workflow.indexOf('Run complete core tests against the packaged runtime'),gates=workflow.indexOf('Run every independent secret-free native acceptance gate'),live=workflow.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert(tests>0&&tests<gates&&gates<live);
 assert(workflow.includes('bash scripts/native-final-gates.sh "$BIN" "$APP/Contents/Resources" artifacts/native-final-gates "$APP"'));
 const recovery=workflow.indexOf('Recover any timed-out formal Keychain fixture and confirm absence');
 assert(recovery>live&&workflow.slice(recovery).includes('if: always()'));
 assert(workflow.includes('bash scripts/native-keychain-recover.sh "$BIN" "$OUT"'));
 assert(workflow.includes('artifacts/native-final-gates/\n            artifacts/core-tests/'));
});

test('application CI preserves Swift failure status and produces canonical same-job regression evidence',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const swift=workflow.indexOf('name: Test native boundary, recovery, and acceptance predicates before credentials');
 const producer=workflow.indexOf('name: Produce canonical same-job regression evidence before credentials');
 const live=workflow.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert(swift>0&&producer>swift&&live>producer);
 const swiftBlock=workflow.slice(swift,producer);
 assert.match(swiftBlock,/set -euo pipefail/);
 assert.match(swiftBlock,/python3 - <<'PY' > artifacts\/swift-tests\/test\.log/,'the execution envelope must be written before appending test output');
 const envelope=swiftBlock.slice(swiftBlock.indexOf("python3 - <<'PY'"),swiftBlock.indexOf('\n          PY'));
 assert.match(envelope,/print\('MAVISO_EXECUTION_ENVELOPE '\+json\.dumps\(value,sort_keys=True,separators=\(',',':'\),allow_nan=False\),flush=True\)/);
 for(const field of ["'schemaVersion':1","'runId':int(os.environ['GITHUB_RUN_ID'])","'runAttempt':int(os.environ['GITHUB_RUN_ATTEMPT'])","'headSha':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()","'command':'swift test --package-path apps/macos --configuration release'"])assert.ok(envelope.includes(field),field);
 assert.match(swiftBlock,/swift test --package-path apps\/macos --configuration release 2>&1 \| tee -a artifacts\/swift-tests\/test\.log/);
 assert.ok(swiftBlock.includes('STATUSES=("${PIPESTATUS[@]}")'),'both pipeline statuses must be captured before another command overwrites PIPESTATUS');
 assert.ok(swiftBlock.includes('SWIFT_CODE=${STATUSES[0]}'));
 assert.ok(swiftBlock.includes('TEE_CODE=${STATUSES[1]}'));
 assert.match(swiftBlock,/swift_code==0 and tee_code==0/,'results pass only when Swift and tee both succeed');
 assert.match(swiftBlock,/if \[\[ "\$SWIFT_CODE" != 0 \]\]; then\n\s+exit "\$SWIFT_CODE"\n\s+fi\n\s+exit "\$TEE_CODE"/,'Swift failure takes precedence, while tee failure still fails the step');
 assert.ok(!swiftBlock.includes('continue-on-error'));
 const producerBlock=workflow.slice(producer,workflow.indexOf('name: Upload secret-free build',producer));
 for(const argument of ['--core-log artifacts/core-tests/test.log','--core-results artifacts/core-tests/results.json','--swift-log artifacts/swift-tests/test.log','--swift-results artifacts/swift-tests/results.json','--archive dist/Maviso-macos26-arm64.zip','--archive-sidecar dist/Maviso-macos26-arm64.zip.sha256','--output artifacts/regression-evidence'])assert.ok(producerBlock.includes(argument),argument);
 assert.ok(producerBlock.includes('python3 scripts/regression-evidence.py'));
 const verified=workflow.indexOf('name: Upload verified runnable app archive and matching evidence');
 const preflight=workflow.indexOf('name: Require nonempty verified archive and canonical regression evidence',producer);
 assert.ok(preflight>producer&&verified>preflight,'verified upload must be preceded by its nonempty-input preflight');
 const preflightBlock=workflow.slice(preflight,verified);
 assert.match(preflightBlock,/if: always\(\) && steps\.native_acceptance\.outcome == 'success' && steps\.evidence_safety\.outputs\.safe == 'true'/);
 assert.match(preflightBlock,/set -euo pipefail/);
 assert.match(preflightBlock,/\[\[ -f "\$path" && -s "\$path" \]\] \|\|.*exit 1/,'missing or empty verified inputs must block upload');
 for(const path of ['dist/Maviso-macos26-arm64.zip','dist/Maviso-macos26-arm64.zip.sha256','artifacts/regression-evidence/ci-regression-binding.json','artifacts/regression-evidence/postbuild-regression-summary.json','artifacts/regression-evidence/skipped-tests-review.json','artifacts/regression-evidence/core-tests/test.log','artifacts/regression-evidence/core-tests/results.json','artifacts/regression-evidence/swift-tests/test.log','artifacts/regression-evidence/swift-tests/results.json','artifacts/regression-evidence/regression-evidence.py'])assert.ok(preflightBlock.includes('"'+path+'"'),path);
 const uploadBlock=workflow.slice(verified);
 assert.ok(uploadBlock.includes('artifacts/core-tests/\n            artifacts/swift-tests/\n            artifacts/regression-evidence/'));
 assert.ok(uploadBlock.includes('if-no-files-found: error'));
});

test('CI-only Pinyin preflight enables the parent before the mode and preserves the strict IME gate',async()=>{
 const {readFile}=await import('node:fs/promises');
 const [script,gate]=await Promise.all([
  readFile(new URL('../../scripts/ci-enable-pinyin.swift',import.meta.url),'utf8'),
  readFile(new URL('../../apps/macos/Tests/MavisoIntegrationTest/IMEGate.swift',import.meta.url),'utf8')
 ]);
 const guard=script.indexOf('guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true"');
 const firstCarbonCall=script.indexOf('TISCreateInputSourceList');
 assert(guard>=0&&guard<firstCarbonCall);
 assert.match(script,/CI-only Pinyin preflight requires GITHUB_ACTIONS=true; refusing to run outside GitHub Actions\./);
 assert.match(script,/let identifier = "com\.apple\.inputmethod\.SCIM\.ITABC"/);
 assert.ok(script.includes('let installedFilter = [kTISPropertyInputSourceID: identifier] as CFDictionary'));
 assert.ok(script.includes('TISCreateInputSourceList(installedFilter, true)'));
 assert.ok(script.includes('TISCreateInputSourceList(nil, false)'));
 for(const property of ['kTISPropertyInputSourceID','kTISPropertyInputSourceType','kTISPropertyBundleID','kTISPropertyInputSourceIsEnableCapable','kTISTypeKeyboardInputMode','kTISTypeKeyboardInputMethodModeEnabled'])assert.ok(script.includes(property),property);
 assert.doesNotMatch(script,/kTISPropertyInputSourceIsEnabled/,'installed-source IsEnabled is not proof of enabled-list membership');
 const parentCall=script.indexOf('TISEnableInputSource(parent)'),modeCall=script.indexOf('TISEnableInputSource(source)');
 assert.equal(script.match(/TISEnableInputSource\(/g)?.length,2);
 assert(parentCall>=0&&modeCall>parentCall,'the parent input method must be enabled before the Pinyin mode');
 const verificationStart=script.indexOf('let deadline ='),verificationEnd=script.indexOf('let detail =');
 const verification=script.slice(verificationStart,verificationEnd);
 assert.match(verification,/repeat \{[\s\S]*TISCreateInputSourceList\(nil, false\)[\s\S]*enabled\.contains\(where: \{ sourceID\(\$0\) == identifier \}\)[\s\S]*exit\(0\)[\s\S]*TISEnableInputSource\(parent\)[\s\S]*\} else if !modeEnableRequested[\s\S]*TISEnableInputSource\(source\)[\s\S]*Thread\.sleep\(forTimeInterval: pollInterval\)[\s\S]*\} while Date\(\) < deadline/);
 assert.ok(verification.includes('!enabled.contains(where: { sourceID($0) == parentID })'));
 assert.doesNotMatch(verification,/\bcontinue\b/,'enumeration failures must still reach the deadline check');
 const initialCheck=script.indexOf('guard let initiallyEnabled = enabledInputSources()'),installedLookup=script.indexOf('let installedFilter =');
 assert(initialCheck>=0&&installedLookup>initialCheck&&parentCall>installedLookup);
 const fastPath=script.slice(initialCheck,installedLookup);
 assert.match(fastPath,/if initiallyEnabled\.contains\(where: \{ sourceID\(\$0\) == identifier \}\)[\s\S]*exit\(0\)/,'an already-enabled runner must be read-only');
 assert.doesNotMatch(script,/TISSelectInputSource|TISCopyCurrentKeyboard|TISDisableInputSource|UserDefaults|\.defaults|defaults write|TISRegisterInputSource/);
 assert.doesNotMatch(script,/continue-on-error|\|\| true|try[?!]/);
 for(const message of [
  'Cannot enumerate enabled native input sources; refusing to run the IME gate.',
  'Cannot enumerate installed native input sources; refusing to run the IME gate.',
  String.raw`Required Pinyin input source \(identifier) is not installed uniquely; provision Pinyin in the macOS runner image before IME acceptance.`,
  String.raw`Required Pinyin input source \(identifier) is not a keyboard input mode on this runner; refusing to run the IME gate.`,
  String.raw`Required Pinyin input source \(identifier) cannot be programmatically enabled; refusing to run the IME gate.`,
  String.raw`Cannot uniquely identify the parent input method for \(identifier); refusing to run the IME gate.`,
  String.raw`Cannot enable parent input method \(parentID) for \(identifier) (OSStatus \(status)); refusing to run the IME gate.`,
  String.raw`Cannot enable required Pinyin input source \(identifier) (OSStatus \(status)); refusing to run the IME gate.`,
  String.raw`Pinyin input source \(identifier) did not become enabled within \(verificationSeconds) seconds after provisioning parent \(parentID); refusing to run the IME gate.`
 ])assert.ok(script.includes(message),message);
 assert.match(gate,/let identifier="com\.apple\.inputmethod\.SCIM\.ITABC"/);
 assert.ok(gate.indexOf('TISCreateInputSourceList(nil,false)')>=0);
 assert.ok(gate.indexOf('TISCreateInputSourceList(nil,false)')<gate.indexOf('TISSelectInputSource(source)'));
 assert.ok(gate.includes('Required Pinyin input source is unavailable'));
});

test('application CI runs the fail-closed Pinyin preflight immediately before independent native gates',async()=>{
 const {readFile}=await import('node:fs/promises');
 const [workflow,mirror]=await Promise.all([
  readFile(new URL('../../.github/workflows/application.yml',import.meta.url)),
  readFile(new URL('../../docs/application-workflow.yml',import.meta.url))
 ]);
 assert.deepEqual(mirror,workflow,'application workflow documentation must remain byte-identical');
 const source=workflow.toString('utf8'),step='name: Enable the installed Pinyin input source for the native IME gate (CI only)',gates='name: Run every independent secret-free native acceptance gate';
 const preflight=source.indexOf(step),gate=source.indexOf(gates),live=source.indexOf('MAVISO_MODEL_TEST_KEY:');
 assert.equal(source.indexOf(step,preflight+1),-1,'Pinyin preflight must run exactly once');
 assert(preflight>0&&gate>preflight&&live>gate);
 const block=source.slice(preflight,gate);
 assert.match(block,/name: Enable the installed Pinyin input source for the native IME gate \(CI only\)\n        run: xcrun swift scripts\/ci-enable-pinyin\.swift\n/);
 assert.doesNotMatch(block,/continue-on-error|\|\| true|if: always\(\)/);
});

test('release evidence accepts only the bounded Qwen model routes',()=>{
 for(const path of ['/models','/v1/chat/completions','/v1/tools/search','https://api.deepseek.com/v1/models']){
  const evidence=fixture();evidence.results.liveModelGate.http[0].path=path;
  assert.throws(()=>verifyReleaseEvidence(evidence),/Invalid bounded Qwen API accounting/);
 }
});

test('public media acceptance separates honest unverified fallback from complete-media success before secrets',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Exercise one public CC0 clip through the packaged worker');
 assert(gate>0&&gate<workflow.indexOf('MAVISO_MODEL_TEST_KEY:'));
 assert(workflow.includes('public-video-smoke.mjs "$APP" "$OUT"'));
 assert(workflow.includes("r.actualPublicTransfer!==true||r.actualDecode!==true"));
 assert(workflow.includes("r.status!=='unverified'||r.sourceCompletenessVerified!==false||r.honestFallback!==true"));
 assert(!workflow.includes('public-video-smoke.mjs "$APP" "$OUT" || true'));
});

test('failure-only candidate retention is short-lived, scanned and cleaned, never eligible for release',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const release=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes("steps.native_acceptance.outcome == 'failure' && steps.evidence_safety.outputs.candidate == 'true'"));
 const candidate=workflow.slice(workflow.indexOf('name: Retain scan-clean unverified candidate only after failed live acceptance'),workflow.indexOf('name: Upload verified runnable app archive'));
 assert(candidate.includes('name: maviso-unverified-candidate'));
 assert(candidate.includes('retention-days: 1'));
 assert(candidate.includes('dist/Maviso-macos26-arm64.zip'));
 assert(!candidate.includes('path: artifacts/'));
 assert(workflow.includes('node scripts/candidate-safety.mjs "$GITHUB_OUTPUT"'));
 const guard=await readFile(new URL('../../scripts/candidate-safety.mjs',import.meta.url),'utf8');
 assert(guard.includes("private-test-session"));assert(guard.includes("keychain-cleanup.txt"));assert(guard.includes("keychain-recovery.txt"));
 assert(release.includes('--name maviso-macos26-arm64-verified'));
 assert(!release.includes('--name maviso-unverified-candidate'));
 const failed=fixture();failed.run.conclusion='failure';failed.results.liveModelGate.status='failed';
 assert.throws(()=>verifyReleaseEvidence(failed),/did not complete successfully/);
});


test('rejects the same successful acceptance commit from every untrusted branch',()=>{
 for(const branch of ['native-proof','delivery/0.1.1','feature/main','refs/heads/main','refs/tags/v0.1.1','MAIN']){
  const evidence=fixture();evidence.run.head_branch=branch;
  assert.throws(()=>verifyReleaseEvidence(evidence),/trusted full application acceptance/,'untrusted branch: '+branch);
 }
});

test('application runtime proof accepts only the exact successful main run',async()=>{
 const {readFile}=await import('node:fs/promises');const {runInNewContext}=await import('node:vm');
 const source=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const script=Array.from(source.matchAll(/node - <<'NODE'\n([^]*?)\n          NODE/g),match=>match[1]).find(script=>script.includes('Pinned runtime run was not a successful trusted validation'));
 assert.ok(script,'real runtime proof step must exist');
 const pinned={runtimeHead:sha};
 const run={status:'completed',conclusion:'success',head_sha:sha,head_branch:'main',path:'.github/workflows/runtime.yml',repository:{id:1435368889,private:true}};
 const execute=(actual:typeof run)=>runInNewContext(script!,{require:(name:string)=>{
  if(name==='./release/acceptance-trigger.json')return pinned;
  if(name==='./dist/runtime-artifact/run.json')return actual;
  throw new Error('unlisted workflow fixture import');
 }});
 assert.doesNotThrow(()=>execute(run));
 for(const branch of ['native-proof','delivery/0.1.1','refs/heads/main'])assert.throws(()=>execute({...run,head_branch:branch}),/trusted validation/);
 for(const changed of [{conclusion:'failure'},{head_sha:'c'.repeat(40)},{path:'.github/workflows/native.yml'}])assert.throws(()=>execute({...run,...changed}),/trusted validation/);
 assert.throws(()=>execute({...run,repository:{id:1435368889,private:false}}),/trusted validation/);
});

test('trusted publication and acceptance push routes follow main and checked-in workflow mirrors agree',async()=>{
 const {readFile}=await import('node:fs/promises');
 for(const name of ['application','release','native-preflight']){
  const actual=await readFile(new URL('../../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
  assert.match(actual,/^  push:\n    branches: \[main\]/m,name+' push must be main-only');
  const mirror=await readFile(new URL('../../docs/'+(name==='native-preflight'?'native-preflight':name)+'-workflow.yml',import.meta.url),'utf8');
  assert.equal(mirror,actual,name+' documentation must match actual workflow');
 }
 const runtime=await readFile(new URL('../../.github/workflows/runtime.yml',import.meta.url),'utf8');
 assert.match(runtime,/^  push:\n    branches: \[main\]/m,'runtime proof push must be main-only');
 assert.match(runtime,/gh release download v0\.1\.3/,'runtime CI must restore the immutable LibreOffice input');
 assert.match(runtime,/c747ac70a83d0e24a641cb9ff2da6b5fd33626b8617c59d1d00217a2fee4beb0/,'runtime CI must verify the LibreOffice carrier archive');
 assert.match(runtime,/require_pinned_libreoffice "\$PWD" "\$OFFICE"/,'runtime CI must verify the extracted LibreOffice signature pin');
 assert.match(runtime,/MAVISO_LIBREOFFICE_APP=\$OFFICE/,'runtime packaging must receive the verified LibreOffice path');
});

test('explicit offline fixture cannot satisfy actual native/live release evidence',()=>{
 const f=fixture();f.results.status='offline_fixture_passed';f.results.liveModelGate.status='not_run';f.results.liveModelGate.maximum=0;f.results.liveModelGate.http=[];assert.throws(()=>verifyReleaseEvidence(f));
});

test('release verification rejects malformed PNG data and non-regular evidence without blocking',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-release-png-'));try{
  const paths=materializeReleaseArtifact(temp),screenshot=join(paths.artifact,'artifacts/native-integration/1.png'),valid=evidencePNG(0);
  assert.equal(verifyMaterializedRelease(paths).status,0);
  writeFileSync(screenshot,indexedPNG(Buffer.from([0,0,0])));const indexedResult=verifyMaterializedRelease(paths);assert.equal(indexedResult.status,0,indexedResult.stderr);writeFileSync(screenshot,valid);
  const badCRC=Buffer.from(valid);badCRC[badCRC.length-1]^=1;
  const badFilter=Buffer.alloc((640*3+1)*480);badFilter[0]=5;
  const malformed:[string,Buffer][]=[
   ['CRC',badCRC],
   ['header',Buffer.concat([valid.subarray(0,33),Buffer.alloc(2048)])],
   ['IEND',valid.subarray(0,valid.length-12)],
   ['length',evidencePNG(0,Buffer.alloc(10))],
   ['filter',evidencePNG(0,badFilter)],
   ['palette',indexedPNG(null)],
   ['palette-length',indexedPNG(Buffer.from([0,0]))],
   ['critical',indexedPNG(Buffer.from([0,0,0]),'ABCD')]
  ];
  for(const [name,bytes] of malformed){writeFileSync(screenshot,bytes);const result=verifyMaterializedRelease(paths);assert.notEqual(result.status,0,name);assert.match(result.stderr,/PNG/,name);}
  writeFileSync(screenshot,valid);rmSync(screenshot);const made=spawnSync('/usr/bin/mkfifo',[screenshot],{encoding:'utf8'});assert.equal(made.status,0,made.stderr);
  const fifo=verifyMaterializedRelease(paths);assert.notEqual(fifo.status,0);assert.match(fifo.stderr,/not a regular file/i);rmSync(screenshot);writeFileSync(screenshot,valid);
 }finally{rmSync(temp,{recursive:true,force:true});}
});

test('release verification reads plain bound screenshots and rejects missing or symlink-substituted evidence',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-release-evidence-'));try{
  const paths=materializeReleaseArtifact(temp);let result=verifyMaterializedRelease(paths);
  assert.equal(result.status,0,result.stderr);const verified=JSON.parse(result.stdout);assert.ok(Object.keys(verified.evidenceSHA256).length>=8);
  const screenshot=join(paths.artifact,'artifacts/native-integration/1.png');rmSync(screenshot);result=verifyMaterializedRelease(paths);assert.notEqual(result.status,0);assert.match(result.stderr,/ENOENT|no such file/i);
  writeEvidenceFile(paths.artifact,'artifacts/native-integration/1.png',evidencePNG(0));const external=join(temp,'external.png'),externalBytes=evidencePNG(99);writeFileSync(external,externalBytes);rmSync(screenshot);symlinkSync(external,screenshot);
  result=verifyMaterializedRelease(paths);assert.notEqual(result.status,0);assert.match(result.stderr,/symbolic link/i);assert.deepEqual(readFileSync(external),externalBytes);
  rmSync(screenshot);writeEvidenceFile(paths.artifact,'artifacts/native-integration/1.png',evidencePNG(0));
  const gateResult=join(paths.artifact,'artifacts/native-final-gates/gates/workspace/results.json'),externalResult=join(temp,'external-result.json'),resultBytes=readFileSync(gateResult);writeFileSync(externalResult,resultBytes);rmSync(gateResult);symlinkSync(externalResult,gateResult);
  result=verifyMaterializedRelease(paths);assert.notEqual(result.status,0);assert.match(result.stderr,/symbolic link/i);assert.deepEqual(readFileSync(externalResult),resultBytes);
 }finally{rmSync(temp,{recursive:true,force:true});}
});

test('release verification accepts byte-identical screenshots within one list but still rejects duplicate paths',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-release-identical-'));try{
  const paths=materializeReleaseArtifact(temp),integration='artifacts/native-integration';
  writeEvidenceFile(paths.artifact,join(integration,'2.png'),readFileSync(join(paths.artifact,integration,'1.png')));
  let result=verifyMaterializedRelease(paths);assert.equal(result.status,0,result.stderr);
  const gaps='artifacts/native-final-gates/gates/acceptance-gaps';
  writeEvidenceFile(paths.artifact,join(gaps,'2.png'),readFileSync(join(paths.artifact,gaps,'1.png')));
  result=verifyMaterializedRelease(paths);assert.equal(result.status,0,result.stderr);
  const results=JSON.parse(readFileSync(join(paths.artifact,integration,'results.json'),'utf8'));
  results.screenshots=['1.png','1.png','3.png','4.png','5.png'];writeEvidenceJSON(paths.artifact,join(integration,'results.json'),results);
  result=verifyMaterializedRelease(paths);assert.notEqual(result.status,0);assert.match(result.stderr,/duplicate screenshot evidence/);
 }finally{rmSync(temp,{recursive:true,force:true});}
});
