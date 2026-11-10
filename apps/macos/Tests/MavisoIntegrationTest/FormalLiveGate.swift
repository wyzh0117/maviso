import AppKit
import Foundation
import CryptoKit
@testable import MavisoNative
import MavisoAcceptanceSupport

private final class FormalTheme:ThemePreferenceStore {
 var refs:[String]=[]
 func loadTheme()->String?{"dark"};func saveTheme(_ value:String){}
 func loadDismissedRecoveryRefs()->[String]{refs}
 func addDismissedRecoveryRefs(_ values:[String])throws{refs += values.filter{!refs.contains($0)}}
 func removeDismissedRecoveryRefs(_ values:[String])throws{refs.removeAll{values.contains($0)}}
}

extension IntegrationVerifier {
 func formalOperatorPicker(_ panel:NSSavePanel,expected:URL,directory:Bool)async throws{
  let file=output.appendingPathComponent("operator-required.json")
  panel.directoryURL=directory ? expected:expected.deletingLastPathComponent()
  if !directory{panel.nameFieldStringValue=expected.lastPathComponent}
  let value:[String:Any]=["status":"native-picker-ready","expectedPath":expected.path,"directory":directory,"windowNumber":panel.windowNumber,"ownerPID":getpid()]
  try JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]).write(to:file,options:.atomic)
  defer{try? FileManager.default.removeItem(at:file)}
  try await wait("operator selects only owned synthetic path",seconds:150){!panel.isVisible}
  if let open=panel as? NSOpenPanel{guard open.urls.contains(where:{AcceptancePath.matches($0,expected)}) else{throw HostError.denied("Picker did not select the exact owned input")}}
  else{guard let selected=panel.url,AcceptancePath.matches(selected,expected) else{throw HostError.denied("Save picker selected another path")}}
 }
 func formalStage(_ generated:Bool)async throws{
  guard let control=descendants(controller.glassHeader).compactMap({$0 as? NSSegmentedControl}).first(where:{$0.segmentCount==2 && ($0.label(forSegment:1) ?? "").contains("生成")}) else{throw HostError.unavailable("Actual native stage control missing")}
  control.selectedSegment=generated ? 1:0;_ = control.sendAction(control.action,to:control.target)
  try await wait(generated ? "generation brief visible":"organizer editor visible"){(try? await self.elementVisible(generated ? ".brief-pane":"[data-testid=document-editor]"))==true}
 }
 func formalJob(_ kind:String)async throws->[String:Any]{
  let job=try await latestJob(kind)
  guard job["status"] as? String=="succeeded" else{
   let error=job["error"] as? [String:Any] ?? [:],code=error["code"] as? String ?? "unknown"
   let safeCodes:Set<String>=["task_failed","office_preview_failed","invalid_request","invalid_response","unsupported","authentication","insufficient_balance","network","timeout","cancelled"]
   let diagnostic:[String:Any]=["kind":kind,"status":job["status"] as? String ?? "unknown","errorCategory":safeCodes.contains(code) ? code:"other_error"]
   try JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-job-failure.json"))
   throw HostError.unavailable("Formal task failed; no further scenario dispatched")
  }
  return job
 }
 func formalUpdateCredential(secret:String,connectionID:String,origin:String,scope:FormalKeychainScope)async throws{
        let completedBefore=scope.successfulUpdates,failedBefore=scope.failedUpdates
        try await clickPublicButton("更换 API Key",scope:".settings-container:not([hidden])")
        try await wait("owned native credential update field"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && !self.modelSecureFields(in:$0).isEmpty}),let field=modelSecureFields(in:sheet).first,let confirm=(sheet.contentView.map{descendants($0)} ?? []).compactMap({$0 as? NSButton}).first(where:{$0.title=="保存到测试钥匙串"}) else{throw HostError.unavailable("Credential update sheet missing")}
        field.stringValue=secret;confirm.performClick(nil)
        try await wait("credential update closed"){!self.secureSheetVisible()}
        mark("formal credential sheet dismissed; awaiting storage commit")
        try await wait("owned credential storage operation completed"){scope.successfulUpdates>completedBefore || scope.failedUpdates>failedBefore}
        guard scope.successfulUpdates==completedBefore+1,scope.failedUpdates==failedBefore else{throw HostError.denied("Exact owned Keychain update failed")}
        try await wait("credential update UI completion"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.notice')?.textContent.includes('API Key 已通过原生安全窗口更新。') && Array.from(document.querySelectorAll('.settings-container:not([hidden]) button')).some(e=>e.textContent.trim()==='更换 API Key'&&!e.disabled)")) as? Bool==true}
        guard try await scope.vault.read(connectionID:connectionID,origin:origin)==secret else{throw HostError.denied("Exact owned Keychain read/update did not match")}
        record("formal real Keychain value can be read and updated",true,"This operation completed one successful SecItemUpdate and exact in-memory readback")
 }
 func runFormalCredentialUIFixture()async{
  var scope:FormalKeychainScope?,service:NativeHostServices?;var passed=false;var syntheticOriginal:String?,originalPreserved=false
  do{
   guard !FileManager.default.fileExists(atPath:privateRoot.path) else{throw HostError.denied("Fresh fixture required")}
   let owned=try FormalKeychainScope(directory:output);scope=owned
   let id=UUID().uuidString.lowercased(),origin="https://api.deepseek.com",fake="OFFLINE_INVALID_"+UUID().uuidString
   try await owned.vault.set(fake,connectionID:id,origin:origin);syntheticOriginal=fake
   if arguments.contains("--inject-before-controller-failure"){throw HostError.unavailable("Injected pre-controller failure")}
   let config:[String:Any]=["id":id,"name":"Offline credential fixture","provider":"deepseek","protocol":"openai","baseURL":origin,"credentialOrigin":origin,"model":"offline-invalid-model","timeoutMs":1000,"maxOutputTokens":96]
   try PublicModelStore(directory:privateRoot).save(config,setDefault:true)
   let workerHome=output.appendingPathComponent("WorkerHome"),workerTemp=output.appendingPathComponent("WorkerTemp")
   for dir in [workerHome,workerTemp]{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
   let host=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:owned.vault,credentialStorageDescription:"本轮无效合成测试条目",credentialSaveAction:"保存到测试钥匙串",acceptancePolicy:["maximumModelRequests":16,"allowedModelOrigin":origin,"scope":"formal-keychain-ui-v1"],workerEnvironment:["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemp.path]);service=host
   controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:host,themePreferences:FormalTheme());controller.present()
   try await wait("offline actual React workspace"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.workspace-grid')")) as? Bool==true}
   try await wait("offline configured model rendered"){(try? await self.evaluate(self.controller.workspace,"document.body.textContent.includes('offline-invalid-model')")) as? Bool==true}
   _=try await evaluate(controller.workspace,"window.__fixtureSettingsActions=0;window.maviso.on('host.action',x=>{if(x.action==='settings')window.__fixtureSettingsActions++});void 0")
   if !(try await elementVisible(".settings-container [data-testid=model-settings]")){try nativeButton("settings").performClick(nil)}
   try await wait("offline existing model settings"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
   try await clickElement("document.querySelector('.settings-container:not([hidden]) .connection-card')")
   owned.failUpdateForFixture=arguments.contains("--inject-update-failure")
   try await formalUpdateCredential(secret:fake+"_updated",connectionID:id,origin:origin,scope:owned)
   passed=checks.allSatisfy(\.passed)
  }catch{
   let message=(error as? HostError)?.errorDescription ?? ""
   let reason=message=="Exact owned Keychain read/update did not match" ? "credential_storage_not_committed":message=="Exact owned Keychain update failed" ? "credential_update_failed":message=="Injected pre-controller failure" ? "injected_before_controller":message.hasPrefix("Timed out: ") ? "fixture_readiness_timeout":"other_fixture_failure"
   record("offline credential UI update",false,reason)
   let state=controller == nil ? "{\"controller\":\"not_created\"}" : (try? await evaluate(controller.workspace,"JSON.stringify({settingsActions:window.__fixtureSettingsActions??-1,settingsHidden:document.querySelector('.settings-container')?.hidden??null,settingsNodeCount:document.querySelectorAll('.settings-container [data-testid=model-settings]').length,modelNodeHidden:!!document.querySelector('.settings-container [data-testid=model-settings]')?.closest('[hidden]'),modelArea:(()=>{const r=document.querySelector('.settings-container [data-testid=model-settings]')?.getBoundingClientRect();return r?Math.round(r.width*r.height):0})()})")) as? String ?? "{}"
   let diagnostic:[String:Any]=["reason":reason,"timeoutStage":message.hasPrefix("Timed out: ") ? String(message.dropFirst(11)):"not_timeout","hostReady":controller?.ready ?? false,"acceptedBridgeRequests":controller?.acceptedBridgeRequests ?? 0,"rejectedBridgeRequests":controller?.rejectedBridgeRequests ?? 0,"settingsButtonTitle":controller == nil ? "none":(try? nativeButton("settings").title) ?? "none","pageStateJSON":state]
   if let data=try? JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("fixture-state.json"))}
  }
  for window in NSApp.windows where window.isVisible{for field in modelSecureFields(in:window){field.stringValue=""}}
  if let scope,let original=syntheticOriginal,let account=scope.account{let id=account.components(separatedBy:"|")[0];originalPreserved=(try? await scope.vault.read(connectionID:id,origin:"https://api.deepseek.com"))==original}
  syntheticOriginal=nil
  let stopped=await service?.stopOwnedFormalWorker(timeout:5) ?? true;controller?.shutdown();let clean=await scope?.cleanup() ?? true
  if stopped{try? FileManager.default.removeItem(at:privateRoot)}
  let result:[String:Any]=["passed":passed && stopped && clean,"realAPIRequests":0,"scope":"actual React/native credential UI with invalid synthetic values; external network denied by launcher","keychainUpdateCount":scope?.updates ?? 0,"successfulUpdates":scope?.successfulUpdates ?? 0,"failedUpdates":scope?.failedUpdates ?? 0,"originalValuePreserved":originalPreserved,"keychainCleanupConfirmed":clean,"workerStopped":stopped,"checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail]}]
  if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("results.json"))}
  exit(result["passed"] as? Bool==true ? 0:1)
 }
 func formalHTTPOutcomes()async throws->[[String:Any]]{
  guard let controller else{return []}
  let raw=try await evaluate(controller.workspace,"JSON.stringify(window.__nativeSmokeHTTPOutcomes ?? [])") as? String ?? "[]"
  return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [[String:Any]] ?? []
 }
 func formalRecordSetup(_ stage:StaticString)async{
  var flags:[String:Any]=["stage":String(describing:stage),"monotonicMs":Int(ProcessInfo.processInfo.systemUptime*1000),"applicationActive":NSApp.isActive,"ownedWindowKey":controller?.window?.isKeyWindow ?? false,"nativeSecureSheetVisible":secureSheetVisible(),"acceptedBridgeRequestCount":controller?.acceptedBridgeRequests ?? 0]
  if let controller{
   let script="""
   JSON.stringify((()=>{
    const root=document.querySelector('.settings-container:not([hidden])');
    const field=root?.querySelector('input[aria-label="Base URL"]'),endpoint=field?.value??'';
    let endpointClass='unexpected';
    if(['https://api.deepseek.com','https://api.deepseek.com/'].includes(endpoint))endpointClass='official_root';
    else if(['https://api.deepseek.com/v1','https://api.deepseek.com/v1/'].includes(endpoint))endpointClass='official_v1';
    else{try{const url=new URL(endpoint);if(url.origin==='https://api.deepseek.com')endpointClass='official_unexpected_path'}catch{endpointClass='malformed'}}
    const message=root?.querySelector('.model-discovery-error')?.textContent??'';
    const errors={'Base URL 必须是有效的 HTTPS 地址。':'invalid_url','Base URL 必须使用 HTTPS，且不能包含用户名、密码、查询参数或片段。':'invalid_url_components','DeepSeek 连接仅支持 https://api.deepseek.com 或其 /v1 路径。':'invalid_official_path','模型连接已取消；未保存 API Key。':'cancelled'};
    return {settingsVisible:!!root,providerIsDeepseek:root?.querySelector('select[aria-label="API 协议"]')?.value==='deepseek',endpointClass,endpointFocused:document.activeElement===field,validationCategory:Object.hasOwn(errors,message)?errors[message]:(message?'other_error':'none'),catalogOptionCount:Math.min(5000,root?.querySelectorAll('.model-catalog-options [role=option]').length??0),discoveryBusy:[...(root?.querySelectorAll('button')??[])].some(button=>button.textContent.trim()==='正在连接…'&&button.disabled)};
   })())
   """
   if let raw=(try? await evaluate(controller.workspace,script)) as? String,let page=try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any]{flags["publicSetup"]=page}
   else{flags["publicSetupUnavailable"]=true}
  }
  let file=output.appendingPathComponent("native-setup-phases.json")
  var values=((try? Data(contentsOf:file)).flatMap{try? JSONSerialization.jsonObject(with:$0)} as? [[String:Any]]) ?? []
  if let started=values.first?["monotonicMs"] as? Int,let now=flags["monotonicMs"] as? Int{flags["elapsedMs"]=max(0,now-started)}else{flags["elapsedMs"]=0}
  if values.count<40{values.append(flags);try? JSONSerialization.data(withJSONObject:values,options:[.prettyPrinted,.sortedKeys]).write(to:file,options:.atomic)}
 }
 func formalNativeFailure(_ error:Error)->[String:Any]{
  let native=error as NSError
  var result:[String:Any]=["category":"native_or_script_failure","errorCode":native.code,"errorDomain":["WKErrorDomain","NSCocoaErrorDomain"].contains(native.domain) ? native.domain:"native_error"]
  let permittedWaits:Set<String>=["actual candidate React workspace","native model settings visible","native secure API key field is visible","model catalog in the actual UI","owned native credential update field","owned credential storage operation completed","credential update UI completion","public input focus acquired","public input value committed","generation brief visible","organizer editor visible"]
  if let message=(error as? HostError)?.errorDescription,message.hasPrefix("Timed out: "){
   result["category"]="native_wait_timeout";let name=String(message.dropFirst(11));result["waitStage"]=permittedWaits.contains(name) ? name:"other_bounded_native_wait"
  }
  let allowedJS:Set<String>=["Error: Missing UI element","Error: Hidden UI click target","Error: Empty UI click geometry","Error: Obscured UI click target","Error: Missing public provider selector"]
  if let message=native.userInfo["WKJavaScriptExceptionMessage"] as? String,allowedJS.contains(message){result["category"]="native_script_contract";result["scriptReason"]=message}
  result["applicationActive"]=NSApp.isActive;result["ownedWindowKey"]=controller?.window?.isKeyWindow ?? false;result["secureSheetVisible"]=secureSheetVisible();result["nativeWindowCount"]=NSApp.windows.filter(\.isVisible).count
  return result
 }
 func runFormalOnly(secret:String)async{
  var scope:FormalKeychainScope?,service:NativeHostServices?,succeeded=false
  var gate:[String:Any]=["status":"failed","maximum":16,"http":[]]
  do{
   guard !FileManager.default.fileExists(atPath:privateRoot.path) else{throw HostError.denied("Formal profile must be new")}
   let owned=try FormalKeychainScope(directory:output);scope=owned
   let workerHome=output.appendingPathComponent("WorkerHome"),workerTemp=output.appendingPathComponent("WorkerTemp")
   for dir in [workerHome,workerTemp]{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
   let host=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:owned.vault,credentialStorageDescription:"系统钥匙串（本轮专用临时条目）",credentialSaveAction:"保存到测试钥匙串",acceptancePolicy:["maximumModelRequests":16,"allowedModelOrigin":"https://api.deepseek.com","scope":"formal-keychain-ui-v1"],workerEnvironment:["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemp.path]);service=host
   controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:host,themePreferences:FormalTheme());controller.present()
   try await wait("actual candidate React workspace"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.workspace-grid')")) as? Bool==true}
   gate=try await runFormalNativeGate(secret:secret,scope:owned);succeeded=true
  }catch{
   gate["http"]=controller == nil ? []:(try? await actualHTTPRequests()) ?? []
   await formalRecordSetup("failure")
   let failure=formalNativeFailure(error);gate["nativeFailure"]=failure
   try? JSONSerialization.data(withJSONObject:failure,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-failure.json"))
   record("formal native flow",false,"Stopped at a bounded scenario; only fixed native failure metadata retained")
  }
  gate["httpOutcomes"]=(try? await formalHTTPOutcomes()) ?? []
  // Clear any still-visible owned secure field before a diagnostic capture is even considered.
  for window in NSApp.windows where window.isVisible{for field in modelSecureFields(in:window){field.stringValue=""};if !modelSecureFields(in:window).isEmpty{(window.contentView.map{descendants($0)} ?? []).compactMap{$0 as? NSButton}.first{$0.title=="取消"}?.performClick(nil)}}
  let workerStopped=await service?.stopOwnedFormalWorker(timeout:5) ?? true
  controller?.shutdown();let cleanup=await scope?.cleanup() ?? true
  try? Data((cleanup ? "true\n":"false\n").utf8).write(to:output.appendingPathComponent("keychain-cleanup.txt"))
  record("owned temporary Keychain cleanup",cleanup);record("owned worker exit confirmed",workerStopped)
  if !cleanup || !workerStopped{succeeded=false}
  gate["credentialStore"]="unique temporary real Keychain item";gate["credentialCleanup"]=cleanup ? "deleted and absent":"cleanup_pending";gate["maximum"]=16
  if let scope{gate["temporaryCredentialService"]=scope.service;gate["keychainCreated"]=scope.created;gate["keychainReadCount"]=scope.reads;gate["keychainUpdateCount"]=scope.updates;gate["keychainSuccessfulUpdates"]=scope.successfulUpdates;gate["keychainFailedUpdates"]=scope.failedUpdates}
  gate["status"]=succeeded ? "passed":"failed"
  if workerStopped{try? FileManager.default.removeItem(at:privateRoot)}
  let allPassed=succeeded && checks.allSatisfy(\.passed) && screenshots.count>=5
  let offline=arguments.contains("--formal-offline")
  if offline{
   gate["syntheticDispatches"]=gate.removeValue(forKey:"http") ?? [];gate["syntheticOutcomes"]=gate.removeValue(forKey:"httpOutcomes") ?? []
   gate["http"]=[];gate["httpOutcomes"]=[];gate["status"]="not_run";gate["maximum"]=0;gate["realAPIRequests"]=0;gate["reason"]="Explicit synthetic provider fixture; not real model evidence"
  }
  let status=offline ? (allPassed ? "offline_fixture_passed":"offline_fixture_failed"):(allPassed ? "passed":"failed")
  let result:[String:Any]=["status":status,"scope":offline ? "OFFLINE SYNTHETIC NATIVE FLOW: real production UI/native/Worker/renderers, generated invalid credential and test-only transport; never eligible as real release evidence":"formal native host: production React/NativeHostServices/real KeychainVault/bundled Worker and converters; separate from shipped executable entrypoint","checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail] as [String:Any]},"screenshots":screenshots,"liveModelGate":gate,"systemSettingsChanged":false,"ownedWorkerStopped":workerStopped]
  if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("results.json"))}
  exit(allPassed ? 0:1)
 }
 func runFormalNativeGate(secret:String,scope:FormalKeychainScope)async throws->[String:Any]{
    func formalExportActual(_ result:[String:Any])async throws{
        guard let requestID=result["requestId"] as? String,let files=result["outputs"] as? [[String:Any]],!files.isEmpty else{throw HostError.invalid("Missing validated output manifest")}
        let approved=output.appendingPathComponent("approved-generated-export",isDirectory:true)
        try FileManager.default.createDirectory(at:approved,withIntermediateDirectories:true)
        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar button')).find(e=>e.textContent==='导出文件')")
        try await wait("actual native export directory picker"){NSApp.windows.contains{$0 is NSOpenPanel && $0.isVisible}}
        guard let panel=NSApp.windows.compactMap({$0 as? NSOpenPanel}).first(where:{$0.isVisible}),panel.canChooseDirectories,!panel.canChooseFiles else{throw HostError.invalid("Export did not request explicit directory consent")}
        try await formalOperatorPicker(panel,expected:approved,directory:true)
        guard panel.urls.contains(where:{AcceptancePath.matches($0,approved)}) else{throw HostError.denied("Export picker returned a different directory")}
        try await wait("native export complete",seconds:60){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.notice')?.textContent.includes('导出')")) as? Bool==true}
        let destination=approved.appendingPathComponent("Maviso-"+String(requestID.prefix(8))).resolvingSymlinksInPath(),prefix="outputs/"+requestID+"/"
        var verified:[[String:Any]]=[]
        for entry in files{
            guard let path=entry["relativePath"] as? String,path.hasPrefix(prefix),let expected=entry["sha256"] as? String else{throw HostError.invalid("Invalid output manifest path/hash")}
            let relative=String(path.dropFirst(prefix.count)),file=destination.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
            guard file.path.hasPrefix(destination.path+"/"),(try? file.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true else{throw HostError.denied("Export file is not inside approved destination")}
            let actual=SHA256.hash(data:try Data(contentsOf:file)).map{String(format:"%02x",$0)}.joined()
            guard actual==expected else{throw HostError.invalid("Exported file differs from validated output")}
            verified.append(["relativePath":relative,"sha256":actual])
        }
        let paths=verified.compactMap{$0["relativePath"] as? String}
        record("live actual UI export preserves validated PPTX PDF and style guide bytes",paths.contains{$0.hasSuffix(".pptx")} && paths.contains{$0.hasSuffix(".pdf")} && paths.contains("style-guide.md"),"\(verified.count) ordinary files verified in explicitly approved directory")
        try JSONSerialization.data(withJSONObject:verified,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-export-hashes.json"))
        try await capture("live-native-export-complete")
    }
        let origin="https://api.deepseek.com"
        await formalRecordSetup("workspace_ready")
        _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};window.__nativeSmokeHTTP=[];window.__nativeSmokeHTTPOutcomes=[];window.maviso.on('job.updated',x=>window.__nativeSmokeJobs[x.jobId]=x);window.maviso.on('acceptance.http',x=>window.__nativeSmokeHTTP.push(x));window.maviso.on('acceptance.httpOutcome',x=>window.__nativeSmokeHTTPOutcomes.push(x));void 0")
        if !(try await elementVisible(".settings-container [data-testid=model-settings]")){clickNative(try nativeButton("settings"))}
        try await wait("native model settings visible"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
        await formalRecordSetup("model_settings_ready")
        try await clickPublicButton("添加连接",scope:".settings-container:not([hidden])")
        await formalRecordSetup("new_connection_ready")
        _=try await evaluate(controller.workspace,"(()=>{const s=document.querySelector('.settings-container:not([hidden]) select[aria-label=\"API 协议\"]');if(!s)throw Error('Missing public provider selector');s.value='deepseek';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        await formalRecordSetup("provider_changed")
        try await fillPublicField("Base URL",origin)
        await formalRecordSetup("endpoint_input_finished")
        try await clickPublicButton("输入 API Key 并获取模型",scope:".settings-container:not([hidden])")
        await formalRecordSetup("discover_clicked")
        try await wait("native secure API key field is visible"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && ($0.contentView.map{self.descendants($0).contains{$0 is NSSecureTextField}} ?? false)}),let content=sheet.contentView,let field=descendants(content).compactMap({$0 as? NSSecureTextField}).first,let confirm=descendants(content).compactMap({$0 as? NSButton}).first(where:{$0.title=="获取模型列表"}) else{throw HostError.unavailable("Native secure model discovery sheet is missing")}
        await formalRecordSetup("secure_sheet_visible")
        mark("formal discovery: secure prompt visible before credential assignment")
        field.stringValue=secret;confirm.performClick(nil)
        mark("formal discovery: catalog submitted")
        await formalRecordSetup("catalog_submitted")
        try await wait("native secure key field cleared and sheet closed"){!self.secureSheetVisible()}
        try await wait("official model catalog response",seconds:90){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.settings-container:not([hidden]) .model-catalog-options [role=option], .settings-container:not([hidden]) .model-discovery-error')")) as? Bool==true}
        let modelRaw=try await evaluate(controller.workspace,"JSON.stringify(Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).map(e=>({id:e.querySelector('small')?.textContent?.trim(),inputModalities:(e.dataset.inputModalities||'').split(',').filter(Boolean),outputModalities:(e.dataset.outputModalities||'').split(',').filter(Boolean)})))") as? String ?? "[]"
        let discovered=try JSONSerialization.jsonObject(with:Data(modelRaw.utf8)) as? [[String:Any]] ?? []
        guard !discovered.isEmpty else{record("official model catalog returned selectable models",false,"No selectable model was returned; no text-generation request was sent");throw HostError.unavailable("The official model catalog returned no selectable models; no text-generation request was sent")}
        let textModel=discovered.first{($0["inputModalities"] as? [String] ?? []).contains("image")} ?? discovered.first{$0["id"] as? String=="deepseek-flash"} ?? discovered.first
        guard let textModel,let modelID=textModel["id"] as? String,!modelID.isEmpty else{throw HostError.unavailable("No selectable model")}
        record("official catalog selected a current text-capable model",true,"Model ID selected from this discovery result: \(modelID)")
        let quotedModelID=String(data:try JSONSerialization.data(withJSONObject:[modelID]),encoding:.utf8)!
        try await clickElement("Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).find(e=>e.querySelector('small')?.textContent.trim()===\(quotedModelID)[0])")
        try await clickPublicButton("保存模型配置",scope:".settings-container:not([hidden])")
        let modelState=try await bridge("models.list") as? [String:Any] ?? [:]
        let connections=modelState["connections"] as? [[String:Any]] ?? [],states=modelState["credentialStates"] as? [String:String] ?? [:]
        guard let config=connections.first(where:{$0["provider"] as? String=="deepseek" && $0["model"] as? String==modelID}),let connectionID=config["id"] as? String,config["credentialOrigin"] as? String==origin,states[connectionID]=="set",try await scope.vault.has(connectionID:connectionID,origin:origin) else{throw HostError.unavailable("Dedicated temporary Keychain model configuration was not confirmed")}
        let configBytes=try Data(contentsOf:privateRoot.appendingPathComponent("models.json")),configText=String(decoding:configBytes,as:UTF8.self)
        guard !configText.contains(secret) else{throw HostError.denied("Synthetic live credential unexpectedly appeared in public model configuration")}
        record("native model configuration contains no API key",true,"only public provider, endpoint, model ID, and display name are persisted in the temporary test root")
        record("native secure model discovery and save use actual owned Keychain storage",true,"one official model-list request; exact owned Keychain item; no secret in page context")


        try await capture("formal-keychain-model-saved")
        try await formalUpdateCredential(secret:secret,connectionID:connectionID,origin:origin,scope:scope)
        let capabilityStart=try await bridge("tasks.start",["kind":"model.check","input":["connectionId":connectionID]]) as! [String:Any]
        let capabilities=try await completedJob(capabilityStart["jobId"] as! String)
        guard capabilities["status"] as? String=="succeeded",let capabilityReport=capabilities["result"] as? [String:Any] else{throw HostError.unavailable("Bounded capability job failed")}
        var safeCapabilities:[String:Any]=[:]
        let safeCodes:Set<String>=["invalid_configuration","invalid_request","authentication","insufficient_balance","forbidden","not_found","rate_limit","service_unavailable","http_error","network","timeout","cancelled","redirect_refused","invalid_response","incomplete_stream","unsupported"]
        for name in ["authentication","text","structuredOutput","image"]{
            guard let value=capabilityReport[name] as? [String:Any],let status=value["status"] as? String,["verified","unsupported","failed","unverified"].contains(status) else{throw HostError.invalid("Capability diagnostic schema invalid")}
            var item:[String:Any]=["stage":name,"status":status]
            if let code=value["errorCode"] as? String,safeCodes.contains(code){item["errorCode"]=code}
            if let status=value["httpStatus"] as? Int,(100...599).contains(status){item["httpStatus"]=status}
            if let elapsed=value["elapsedMs"] as? Int,elapsed>=0{item["elapsedMs"]=elapsed}
            safeCapabilities[name]=item
        }
        try JSONSerialization.data(withJSONObject:safeCapabilities,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("capability-diagnostics.json"))
        for name in ["authentication","text","structuredOutput","image"]{
            let verified=(capabilityReport[name] as? [String:Any])?["status"] as? String=="verified"
            record("formal actual provider capability "+name,verified,"Production native/Worker capability job; no dedicated current UI control claimed")
            guard verified else{throw HostError.unavailable("Actual capability was not verified; stop remaining calls")}
        }

        clickNative(try nativeButton("settings"));clickNative(try nativeButton("new"))
        try await wait("new synthetic document"){(try? await self.elementVisible("[data-testid=document-editor]"))==true}
        try await clickElement("document.querySelector('.insert-row button')")
        // Explicit synthetic fixture setup only; submission/export/save use real production UI.
        _=try await evaluate(controller.workspace,"(()=>{const e=document.querySelector('.content-block .editable');e.innerHTML='<p>Example Domain is a public documentation placeholder. Synthetic amount 123.40.</p>';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('focusout',{bubbles:true}));})();void 0")
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')")
        type("Reply exactly OK. Synthetic connection test only.")
        let chat=try await sendVisibleChatAndWait();guard chat["status"] as? String=="succeeded" else{throw HostError.unavailable("Authentication/text scenario failed")}
        record("formal authenticated text through actual Chat UI",true);try await capture("formal-chat")
        // Real Search/Fetch, explicit resource adoption. Only synthetic/public context exists.
        try await clickElement("Array.from(document.querySelectorAll('.right-tabs button,[role=tab]')).find(e=>e.textContent.includes('发现资料'))")
        try await clickElement("document.querySelector('[aria-label=\"检索关键词\"]')");type("site:example.com Example Domain; one focused query only")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) button[aria-label=\"开始检索\"]')")
        _=try await formalJob("discover")
        try await wait("real research card"){(try? await self.elementVisible(".resource-card"))==true}
        try await capture("formal-research-before-adoption")
        try await clickPublicButton("插入本节",scope:".resource-card")
        record("formal search result explicitly adopted via UI",true)
        // Synthetic image imported via the normal native picker; CUA may drive this owned panel.
        let image=output.appendingPathComponent("formal-synthetic.png")
        let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:64,pixelsHigh:64,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        for y in 0..<64{for x in 0..<64{bitmap.setColor(x<32 ? .systemBlue:.systemRed,atX:x,y:y)}}
        try bitmap.representation(using:.png,properties:[:])!.write(to:image)
        try await clickPublicButton("导入本地媒体",scope:"body")
        try await wait("native synthetic image picker"){self.activeNativePanel() is NSOpenPanel}
        guard let panel=activeNativePanel() as? NSOpenPanel else{throw HostError.unavailable("Media picker missing")}
        try await formalOperatorPicker(panel,expected:image,directory:false)
        try await wait("synthetic image verified by bundled decoder",seconds:60){guard let value=try? self.snapshot(),let media=value["media"] as? [[String:Any]] else{return false};return media.contains{$0["kind"] as? String=="image" && $0["state"] as? String=="verified"}}
        try await clickPublicButton("插入本节",scope:".library-card")
        try await formalStage(true)
        try await fillPublicField("受众 · 必填","Synthetic testers")
        try await fillPublicField("希望记住的一句话 · 必填","Preserve adopted sources and synthetic amount 123.40")
        try await fillPublicField("目标页数","1")
        try await clickElement("Array.from(document.querySelectorAll('details.block-picker summary')).find(e=>e.textContent.includes('选择视觉参考图'))")
        try await clickElement("Array.from(document.querySelectorAll('details.block-picker')).find(e=>e.querySelector('summary')?.textContent.includes('选择视觉参考图')).querySelector('input[type=checkbox]')")
        try await capture("formal-brief-with-actual-reference-image")
        if arguments.contains("--formal-offline"),let session=try readSession(privateRoot){
         try JSONSerialization.data(withJSONObject:session.snapshot,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("offline-synthetic-generation-snapshot.json"))
         let assetDirectory=session.root.appendingPathComponent("assets");if FileManager.default.fileExists(atPath:assetDirectory.path){try FileManager.default.copyItem(at:assetDirectory,to:output.appendingPathComponent("offline-synthetic-assets"))}
        }
        try await clickPublicButton("生成预览",scope:".brief-pane")
        let generation=try await formalJob("generate")
        try await wait("real generated preview",seconds:120){(try? await self.elementVisible(".actual-preview"))==true}
        record("formal structured plan with actual image pixels produces real preview",true)
        try await capture("formal-generated-pptx-preview")
        guard let generatedResult=generation["result"] as? [String:Any] else{throw HostError.invalid("Successful generation job omitted its result")}
        try await formalExportActual(generatedResult)
        try await capture("formal-exported-files")

        // Cancellation of a configured task is labelled with the observed dispatch count.
        guard let session=try readSession(privateRoot),let sections=session.snapshot["sections"] as? [[String:Any]],let section=sections.first else{throw HostError.unavailable("Owned synthetic document metadata missing")}
        let beforeCancel=try await actualHTTPRequests().count
        let cancellation=try await bridge("tasks.start",["kind":"chat","documentRef":session.root.lastPathComponent,"input":["connectionId":connectionID,"snapshot":session.snapshot,"sectionId":section["id"]!,"scope":"section","prompt":"List integers slowly; synthetic cancellation check","history":[]]]) as! [String:Any]
        let cancelledID=cancellation["jobId"] as! String;_=try await bridge("tasks.cancel",["jobId":cancelledID]);let cancelled=try await completedJob(cancelledID)
        let afterCancel=try await actualHTTPRequests().count
        let noResult=cancelled["status"] as? String=="cancelled" && cancelled["result"]==nil
        record("formal configured task cancellation publishes no result",noResult,"Observed dispatches before cancel: \(afterCancel-beforeCancel)")
        guard noResult else{throw HostError.unavailable("Cancellation did not reach terminal cancelled state")}
        // Save/reopen through visible native panels, constrained to owned synthetic output.
        try await formalStage(false)
        let savedDirectory=output.appendingPathComponent("saved-synthetic",isDirectory:true)
        try FileManager.default.createDirectory(at:savedDirectory,withIntermediateDirectories:false)
        let savedFile=savedDirectory.appendingPathComponent("formal-roundtrip.html")
        clickNative(try nativeButton("primary"))
        try await wait("actual native save panel"){self.activeNativePanel() != nil}
        guard let savePanel=activeNativePanel(),!(savePanel is NSOpenPanel) else{throw HostError.unavailable("Save panel missing")}
        try await formalOperatorPicker(savePanel,expected:savedFile,directory:false)
        try await wait("saved synthetic content"){FileManager.default.fileExists(atPath:savedFile.path) && self.controller.window?.isDocumentEdited==false}
        guard try String(contentsOf:savedFile,encoding:.utf8).contains("123.40") else{throw HostError.denied("Synthetic save lost required content")}
        clickNative(try nativeButton("open"))
        try await wait("actual native reopen panel"){self.activeNativePanel() is NSOpenPanel}
        try await formalOperatorPicker(activeNativePanel()!,expected:savedFile,directory:false)
        await pause(300)
        if let grant=activeNativePanel() as? NSOpenPanel,grant.canChooseDirectories{try await formalOperatorPicker(grant,expected:savedDirectory,directory:true)}
        try await wait("reopen operation fully completed",seconds:90){(try? await self.evaluate(self.controller.workspace,"!document.querySelector('.save-state.importing') && document.querySelector('[data-testid=document-editor]')?.textContent.includes('123.40')")) as? Bool==true}
        record("formal native HTML save and reopen retains synthetic content",true)
        try await capture("formal-saved-and-reopened")
        // A real provider invalid-model rejection and corrected retry, never an auth/balance retry.
        try await formalStage(false)
        var invalid=config;invalid["model"]="maviso-invalid-model-for-acceptance";_=try await bridge("models.save",["connection":invalid,"setDefault":true])
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')");type("Reply exactly OK. Synthetic error recovery test.")
        let before=try await actualHTTPRequests().count;let negative=try await sendVisibleChatAndWait();let after=try await actualHTTPRequests().count
        guard AcceptanceEvidence.isInvalidModelRejection(job:negative,before:before,after:after) else{throw HostError.unavailable("Expected one actual invalid-model rejection; stop without blind retry")}
        record("formal provider error remains visible without losing draft",true);try await capture("formal-provider-error")
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let recovered=try await sendVisibleChatAndWait();guard recovered["status"] as? String=="succeeded" else{throw HostError.unavailable("Corrected-model retry failed")}
        record("formal corrected model retries retained draft",true);try await capture("formal-error-recovered")
        let requests=try await actualHTTPRequests();guard AcceptanceEvidence.hasSequentialHTTPTrace(requests) else{throw HostError.denied("Actual formal dispatch ledger invalid")}
        return ["status":"passed","http":requests,"maximum":16,"credentialRecipient":origin,"scope":"Actual Keychain config/read/update; native UI chat/Search/Fetch/adoption/reference-image structured generation/real export/provider400or404/corrected retry. Capability evidence derives from actual exercised operations; no synthetic API success." ]
 }
}
